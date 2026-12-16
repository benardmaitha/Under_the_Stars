import { useCallback, useEffect, useRef, useState } from "react";
import { kes } from "../api";
import { FONTS } from "../tickets";
import { bpsToPct, copy, downloadCsv, fmtTime, pctToBps, useP } from "./shared";

export function useLoad<T>(path: string, deps: unknown[] = []) {
  const { call, toast } = useP();
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(true);
  const reload = useCallback(async () => {
    try { setData(await call<T>(path)); } catch (e: any) { toast(e.message, true); } finally { setLoading(false); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, ...deps]);
  useEffect(() => { reload(); }, [reload]);
  return { data, loading, reload, setData };
}
const Stat = ({ label, value, hint, tone }: { label: string; value: string | number; hint?: string; tone?: string }) => (
  <div className={`pt-stat ${tone || ""}`}><small>{label}</small><b>{value}</b>{hint && <em>{hint}</em>}</div>
);

/* ============================ Overview ============================ */
export function Overview({ go }: { go: (t: string) => void }) {
  const { me } = useP();
  const { data: d, loading } = useLoad<any>("/dashboard");
  if (loading || !d) return <p className="pt-muted">Loading…</p>;
  return (
    <div>
      <h2 className="pt-h">Hello, {me.name.split(" ")[0]} 👋</h2>
      {d.needsReview > 0 && <p className="pt-warn">⚠ {d.needsReview} withdrawal{d.needsReview > 1 ? "s" : ""} need your attention. <button className="pt-link" onClick={() => go("wallet")}>Review</button></p>}
      <div className="pt-stats">
        {me.role === "owner" && <><Stat tone="gold" label="Total collected (all sales)" value={kes(d.totalCollected)} /><Stat tone="gold" label="My balance (commission)" value={kes(d.wallet.balance)} hint={`Earned ${kes(d.wallet.earned)} · withdrawn ${kes(d.wallet.withdrawn)}`} /></>}
        {me.role === "organiser" && <><Stat tone="gold" label="Wallet balance" value={kes(d.wallet.balance)} hint={`Earned ${kes(d.wallet.earned)} · withdrawn ${kes(d.wallet.withdrawn)}`} /></>}
        <Stat label="Tickets sold" value={d.ticketsSold} />
        <Stat label="Scanned in" value={d.scanned} />
        <Stat label="Events" value={d.events} />
      </div>
      {me.role === "owner" && (
        <>
          <h3 className="pt-h3">Organisers · site rate {bpsToPct(d.defaultBps)}%</h3>
          <div className="pt-table-wrap"><table className="pt-table"><thead><tr><th>Organiser</th><th>Rate</th><th>Earned</th><th>Withdrawn</th><th>Wallet</th></tr></thead><tbody>
            {d.organisers.map((o: any) => (<tr key={o.id}><td><b>{o.name}</b><small>@{o.username}</small></td><td>{o.commissionBps === null ? `${bpsToPct(d.defaultBps)}% (site)` : `${bpsToPct(o.commissionBps)}%`}</td><td>{kes(o.earned)}</td><td>{kes(o.withdrawn)}</td><td><b>{kes(o.balance)}</b></td></tr>))}
          </tbody></table></div>
        </>
      )}
      {me.role === "organiser" && (
        <div className="pt-card"><b>Your crew login link</b><p className="pt-muted">Co-organisers and scanners sign in here with the username &amp; password you give them:</p>
          <div className="pt-copy"><code>{location.origin}/portal/team/{me.username}</code><button className="pt-btn small" onClick={() => copy(`${location.origin}/portal/team/${me.username}`)}>Copy</button></div></div>
      )}
    </div>
  );
}

/* ============================ Events ============================ */
type TypeRow = { id?: string; name: string; price: string; capacity: string; maxPerOrder: string; description: string; sold?: number };
const blankType = (): TypeRow => ({ name: "General", price: "1000", capacity: "100", maxPerOrder: "10", description: "" });

/** Shrinks a photo in the browser so uploads are quick on mobile data. */
async function shrink(file: File, max = 1500): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img: HTMLImageElement = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error("Couldn't read that image.")); i.src = url; });
    const k = Math.min(1, max / Math.max(img.width, img.height));
    const c = document.createElement("canvas");
    c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
    c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL("image/jpeg", 0.84).split(",")[1];
  } finally { URL.revokeObjectURL(url); }
}

function ImagePicker({ value, onChange, multi = false, label }: { value: string[]; onChange: (v: string[]) => void; multi?: boolean; label: string }) {
  const { call, toast } = useP();
  const [busy, setBusy] = useState(false);
  const add = async (files: FileList | null) => {
    if (!files?.length) return;
    setBusy(true);
    try {
      const urls: string[] = [];
      for (const f of Array.from(files).slice(0, multi ? 6 - value.length : 1)) {
        const r = await call<{ url: string }>("/admin/upload", { body: { data: await shrink(f) } });
        urls.push(r.url);
      }
      onChange(multi ? [...value, ...urls] : urls);
    } catch (e: any) { toast(e.message || "Upload failed", true); } finally { setBusy(false); }
  };
  return (
    <div className="pt-imgs">
      {value.map((u) => (<div className="pt-img" key={u}><img src={u} alt="" /><button type="button" aria-label="Remove image" onClick={() => onChange(value.filter((x) => x !== u))}>×</button></div>))}
      {(multi ? value.length < 6 : !value.length) && (
        <label className="pt-upload">{busy ? "Uploading…" : label}<input type="file" accept="image/*" multiple={multi} onChange={(e) => { add(e.target.files); e.target.value = ""; }} disabled={busy} /></label>
      )}
    </div>
  );
}

function EventEditor({ ev, organisers, done }: { ev: any | null; organisers: any[]; done: () => void }) {
  const { me, call, toast } = useP();
  const [f, setF] = useState({
    title: ev?.title || "", tagline: ev?.tagline || "", startsAt: ev?.startsAt || "", endsAt: ev?.endsAt || "", venue: ev?.venue || "", city: ev?.city || "",
    description: ev?.description || "", status: ev?.status || "draft", organiserId: ev?.organiserId || organisers[0]?.id || "", fontStyle: ev?.fontStyle || "classic",
  });
  const [poster, setPoster] = useState<string[]>(ev?.image ? [ev.image] : []);
  const [gallery, setGallery] = useState<string[]>(ev?.gallery || []);
  const [types, setTypes] = useState<TypeRow[]>(ev ? ev.types.map((t: any) => ({ id: t.id, name: t.name, price: String(t.price), capacity: String(t.capacity), maxPerOrder: String(t.maxPerOrder), description: t.description || "", sold: t.sold })) : [blankType()]);
  const [busy, setBusy] = useState(false);
  const set = (k: string, v: string) => setF((x) => ({ ...x, [k]: v }));
  const setT = (i: number, k: keyof TypeRow, v: string) => setTypes((ts) => ts.map((t, j) => (j === i ? { ...t, [k]: v } : t)));
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true);
    try {
      await call(ev ? `/admin/events/${ev.id}` : "/admin/events", { method: ev ? "PUT" : "POST", body: { ...f, image: poster[0] || "", gallery, types: types.map(({ sold, ...t }) => t) } });
      toast("Event saved ✓"); done();
    } catch (x: any) { toast(x.message, true); } finally { setBusy(false); }
  };
  return (
    <form className="pt-card pt-form" onSubmit={save}>
      <h3 className="pt-h3">{ev ? "Edit event" : "New event"}</h3>
      {ev && !ev.startsAt && <p className="pt-warn">This event has no calendar date yet. Pick the start date below so it sorts and expires correctly.</p>}
      <div className="pt-grid">
        <label>Event name<input value={f.title} onChange={(e) => set("title", e.target.value)} required /></label>
        <label>One-line tagline <small>(optional)</small><input value={f.tagline} onChange={(e) => set("tagline", e.target.value)} maxLength={90} placeholder="Ring in the new year under the stars" /></label>
        <label>Starts<input type="datetime-local" value={f.startsAt} onChange={(e) => set("startsAt", e.target.value)} /></label>
        <label>Ends <small>(optional)</small><input type="datetime-local" value={f.endsAt} min={f.startsAt || undefined} onChange={(e) => set("endsAt", e.target.value)} /></label>
        <label>Venue<input value={f.venue} onChange={(e) => set("venue", e.target.value)} /></label>
        <label>City<input value={f.city} onChange={(e) => set("city", e.target.value)} /></label>
        <label>Status<select value={f.status} onChange={(e) => set("status", e.target.value)}><option value="draft">Draft (hidden)</option><option value="live">Live (on the website, on sale)</option><option value="closed">Closed (sales off)</option></select></label>
        {me.role === "owner" && <label>Organiser<select value={f.organiserId} onChange={(e) => set("organiserId", e.target.value)}>{organisers.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select></label>}
      </div>
      <label>About<textarea rows={4} value={f.description} onChange={(e) => set("description", e.target.value)} /></label>

      <h4 className="pt-h4">Look &amp; feel</h4>
      <div className="pt-font-pick">
        {Object.entries(FONTS).map(([k, fo]) => (
          <button type="button" key={k} className={f.fontStyle === k ? "on" : ""} style={{ fontFamily: fo.family }} onClick={() => set("fontStyle", k)}>Aa<small style={{ fontFamily: "DM Sans" }}>{fo.label}</small></button>
        ))}
      </div>
      <div className="pt-preview" style={{ fontFamily: (FONTS[f.fontStyle] || FONTS.classic).family }}>{f.title || "Your event name"}</div>
      <label>Poster <small>(shown on the website and on every ticket)</small></label>
      <ImagePicker value={poster} onChange={setPoster} label="+ Add poster" />
      <label>More photos <small>(optional, up to 6, shown on the event page)</small></label>
      <ImagePicker value={gallery} onChange={setGallery} multi label="+ Add photo" />

      <h4 className="pt-h4">Ticket types</h4>
      {types.map((t, i) => (
        <div className="pt-type" key={t.id || i}>
          <label>Name<input value={t.name} onChange={(e) => setT(i, "name", e.target.value)} /></label>
          <label>Price (KES)<input type="number" min={0} value={t.price} onChange={(e) => setT(i, "price", e.target.value)} disabled={!!t.sold} title={t.sold ? "Has sales — price locked" : ""} /></label>
          <label>Capacity<input type="number" min={1} value={t.capacity} onChange={(e) => setT(i, "capacity", e.target.value)} /></label>
          <label>Max / order<input type="number" min={1} max={20} value={t.maxPerOrder} onChange={(e) => setT(i, "maxPerOrder", e.target.value)} /></label>
          <label className="wide">Note <small>(optional)</small><input value={t.description} onChange={(e) => setT(i, "description", e.target.value)} placeholder="Early bird, includes a drink…" /></label>
          {!t.sold && types.length > 1 && <button type="button" className="pt-btn ghost small" onClick={() => setTypes(types.filter((_, j) => j !== i))}>Remove</button>}
          {!!t.sold && <small className="pt-muted">{t.sold} sold</small>}
        </div>
      ))}
      <div className="pt-row"><button type="button" className="pt-btn ghost" onClick={() => setTypes([...types, blankType()])}>+ Add ticket type</button></div>
      <div className="pt-row"><button className="pt-btn" disabled={busy}>{busy ? "Saving…" : "Save event"}</button><button type="button" className="pt-btn ghost" onClick={done}>Cancel</button></div>
    </form>
  );
}

function Attendees({ ev, close }: { ev: any; close: () => void }) {
  const { me } = useP();
  const [tab, setTab] = useState<"att" | "ord">("att");
  const a = useLoad<{ rows: any[] }>(`/admin/events/${ev.id}/attendees?limit=200`);
  const o = useLoad<{ rows: any[] }>(`/admin/events/${ev.id}/orders`);
  const [q, setQ] = useState("");
  const rows = (a.data?.rows || []).filter((r) => `${r.holder} ${r.phone} ${r.code} ${r.email}`.toLowerCase().includes(q.toLowerCase()));
  const canMoney = me.role === "owner" || me.role === "organiser";
  return (
    <div className="pt-card">
      <div className="pt-row between"><h3 className="pt-h3">{ev.title}</h3><button className="pt-btn ghost small" onClick={close}>Close ×</button></div>
      <div className="pt-tabs sub"><button className={tab === "att" ? "on" : ""} onClick={() => setTab("att")}>Attendees</button><button className={tab === "ord" ? "on" : ""} onClick={() => setTab("ord")}>Orders</button></div>
      {tab === "att" ? (
        <>
          <div className="pt-row"><input className="pt-search" placeholder="Search name, phone, code…" value={q} onChange={(e) => setQ(e.target.value)} />{canMoney && <button className="pt-btn ghost small" onClick={() => downloadCsv(`${ev.title}-attendees.csv`, rows)}>Download CSV</button>}</div>
          <div className="pt-table-wrap"><table className="pt-table"><thead><tr><th>Code</th><th>Name</th><th>Type</th><th>Phone</th><th>Status</th></tr></thead><tbody>
            {rows.map((r) => (<tr key={r.code}><td><code>{r.code}</code></td><td>{r.holder}</td><td>{r.type}</td><td>{r.phone}</td><td>{r.status === "used" ? <span className="pt-pill amber">Scanned {r.usedAt ? fmtTime(r.usedAt) : ""}</span> : <span className="pt-pill green">Valid</span>}</td></tr>))}
            {!rows.length && <tr><td colSpan={5} className="pt-muted">No tickets yet.</td></tr>}
          </tbody></table></div>
        </>
      ) : (
        <div className="pt-table-wrap"><table className="pt-table"><thead><tr><th>When</th><th>Order</th><th>Buyer</th><th>Qty</th>{canMoney && <th>{me.role === "owner" ? "Paid / commission" : "Paid / you get"}</th>}<th>Status</th></tr></thead><tbody>
          {(o.data?.rows || []).map((r) => (<tr key={r.code}><td>{fmtTime(r.at)}</td><td><code>{r.code}</code></td><td>{r.buyer}<small>{r.phone}</small></td><td>{r.qty}</td>{canMoney && <td>{kes(r.total)} · {kes(r.commission ?? r.net)}</td>}<td><span className={`pt-pill ${r.status === "paid" ? "green" : r.status === "pending" ? "amber" : "red"}`}>{r.status}</span></td></tr>))}
        </tbody></table></div>
      )}
    </div>
  );
}

export function Events() {
  const { me, call, toast } = useP();
  const { data, reload } = useLoad<{ events: any[] }>("/admin/events");
  const users = useLoad<{ users: any[] }>(me.role === "owner" ? "/admin/users" : "/me", [me.role]);
  const [edit, setEdit] = useState<any | "new" | null>(null);
  const [view, setView] = useState<any | null>(null);
  const organisers = me.role === "owner" ? (users.data?.users || []).filter((u: any) => u.role === "organiser") : [];
  if (edit) return <EventEditor ev={edit === "new" ? null : edit} organisers={organisers} done={() => { setEdit(null); reload(); }} />;
  if (view) return <Attendees ev={view} close={() => setView(null)} />;
  const del = async (ev: any) => {
    if (!confirm(`Delete "${ev.title}"? This can't be undone.`)) return;
    try { await call(`/admin/events/${ev.id}`, { method: "DELETE" }); toast("Deleted"); reload(); } catch (e: any) { toast(e.message, true); }
  };
  return (
    <div>
      <div className="pt-row between"><h2 className="pt-h">Events</h2><button className="pt-btn" onClick={() => setEdit("new")}>+ New event</button></div>
      {!data?.events.length && <p className="pt-muted">No events yet. Create one, set it to <b>Live</b> and tickets go on sale on the site.</p>}
      {data?.events.map((ev) => (
        <div className="pt-card pt-event" key={ev.id}>
          <div><span className={`pt-pill ${ev.status === "live" ? "green" : ev.status === "draft" ? "amber" : "red"}`}>{ev.status}</span><h3>{ev.title}</h3><p className="pt-muted">{ev.dateText} · {ev.venue}, {ev.city}</p></div>
          <div className="pt-mini">
            {ev.types.map((t: any) => <span key={t.id}>{t.name}: <b>{t.sold}</b>/{t.capacity} · {kes(t.price)}</span>)}
            <span>Scanned: <b>{ev.scanned}</b></span>
            {ev.revenue !== undefined && <span>Revenue: <b>{kes(ev.revenue)}</b></span>}
          </div>
          <div className="pt-row"><button className="pt-btn small" onClick={() => setView(ev)}>Attendees &amp; orders</button><button className="pt-btn ghost small" onClick={() => setEdit(ev)}>Edit</button>{me.role !== "coorganiser" && <button className="pt-btn ghost small danger" onClick={() => del(ev)}>Delete</button>}</div>
        </div>
      ))}
    </div>
  );
}

/* ============================ Team ============================ */
export function Team() {
  const { me, call, toast } = useP();
  const { data, reload } = useLoad<{ users: any[] }>("/admin/users");
  const [form, setForm] = useState<any>(null);
  const [edit, setEdit] = useState<any>(null);
  const users = data?.users || [];
  const organisers = users.filter((u) => u.role === "organiser");
  const act = async (fn: () => Promise<any>, ok: string) => { try { await fn(); toast(ok); reload(); } catch (e: any) { toast(e.message, true); } };
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const body = { ...form }; if (body.crewLimit !== undefined) body.crewLimit = Number(body.crewLimit);
    await act(() => call(edit ? `/admin/users/${edit.id}` : "/admin/users", { method: edit ? "PUT" : "POST", body }), "Saved ✓");
    setForm(null); setEdit(null);
  };
  const start = (u?: any) => {
    setEdit(u || null);
    setForm(u ? { name: u.name, username: u.username, email: u.email, password: "", crewLimit: u.crewLimit ?? "", rate: bpsToPct(u.commissionBps) } : { role: me.role === "owner" ? "organiser" : "scanner", name: "", username: "", email: "", password: "", parentId: organisers[0]?.id });
  };
  const roleLabel: Record<string, string> = { organiser: "Main organiser", coorganiser: "Co-organiser", scanner: "Scanner" };
  return (
    <div>
      <div className="pt-row between"><h2 className="pt-h">{me.role === "owner" ? "Team & organisers" : "My crew"}</h2><button className="pt-btn" onClick={() => start()}>+ Add {me.role === "owner" ? "person" : "crew member"}</button></div>
      {form && (
        <form className="pt-card pt-form" onSubmit={(e) => { if (form.rate !== undefined) form.commissionBps = form.rate === "" ? null : pctToBps(form.rate); submit(e); }}>
          <h3 className="pt-h3">{edit ? `Edit ${edit.name}` : "Add someone"}</h3>
          <div className="pt-grid">
            {!edit && <label>Role<select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>{me.role === "owner" && <option value="organiser">Main organiser (has a wallet)</option>}<option value="coorganiser">Co-organiser (manage events, no wallet)</option><option value="scanner">Scanner (scan tickets only)</option></select></label>}
            {!edit && me.role === "owner" && form.role !== "organiser" && <label>Belongs to<select value={form.parentId} onChange={(e) => setForm({ ...form, parentId: e.target.value })}>{organisers.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select></label>}
            <label>Full name<input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required /></label>
            <label>Username<input value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} required autoCapitalize="none" /></label>
            <label>Email <small>(for Google login &amp; alerts)</small><input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></label>
            <label>{edit ? "New password (leave empty to keep)" : "Starting password"}<input value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} required={!edit} minLength={form.password ? 6 : undefined} /></label>
            {me.role === "owner" && edit?.role === "organiser" && <><label>Crew limit<input type="number" min={0} value={form.crewLimit} onChange={(e) => setForm({ ...form, crewLimit: e.target.value })} /></label><label>My commission % <small>(empty = site rate)</small><input type="number" step="0.01" min={0} max={100} value={form.rate} onChange={(e) => setForm({ ...form, rate: e.target.value })} /></label></>}
          </div>
          <div className="pt-row"><button className="pt-btn">Save</button><button type="button" className="pt-btn ghost" onClick={() => { setForm(null); setEdit(null); }}>Cancel</button></div>
        </form>
      )}
      <div className="pt-table-wrap"><table className="pt-table"><thead><tr><th>Person</th><th>Role</th>{me.role === "owner" && <th>Wallet / crew</th>}<th /></tr></thead><tbody>
        {users.filter((u) => u.role !== "owner").map((u) => (
          <tr key={u.id} className={u.disabled ? "off" : ""}>
            <td><b>{u.name}</b><small>@{u.username}{u.email ? ` · ${u.email}` : ""}</small>{u.mustChange && <span className="pt-pill amber">default password</span>}{u.disabled && <span className="pt-pill red">disabled</span>}</td>
            <td>{roleLabel[u.role]}{u.parentId && me.role === "owner" && <small>of {users.find((x) => x.id === u.parentId)?.name}</small>}</td>
            {me.role === "owner" && <td>{u.role === "organiser" ? <>{kes(u.balance)}<small>{u.crewCount}/{u.crewLimit} crew · {u.commissionBps === null ? "site rate" : `${bpsToPct(u.commissionBps)}%`}</small></> : "—"}</td>}
            <td className="pt-actions">
              <button className="pt-btn ghost small" onClick={() => start(u)}>Edit</button>
              {me.role === "owner" && <button className="pt-btn ghost small" onClick={() => confirm(`Reset ${u.name}'s password to the default?`) && act(async () => { const r = await call<any>(`/admin/users/${u.id}/reset-default`, { method: "POST", body: {} }); alert(`Done. ${u.name} can now log in with:\n\nUsername: ${r.username}\nPassword: ${r.password}`); }, "Password reset")}>Reset password</button>}
              <button className="pt-btn ghost small" onClick={() => act(() => call(`/admin/users/${u.id}`, { method: "PUT", body: { disabled: !u.disabled } }), u.disabled ? "Enabled" : "Disabled")}>{u.disabled ? "Enable" : "Disable"}</button>
              <button className="pt-btn ghost small danger" onClick={() => confirm(`Delete ${u.name}? This can't be undone.`) && act(() => call(`/admin/users/${u.id}`, { method: "DELETE" }), "Deleted")}>Delete</button>
            </td>
          </tr>
        ))}
        {!users.filter((u) => u.role !== "owner").length && <tr><td colSpan={4} className="pt-muted">No one here yet.</td></tr>}
      </tbody></table></div>
      {me.role === "organiser" && <p className="pt-muted">Crew link to share: <code>{location.origin}/portal/team/{me.username}</code></p>}
    </div>
  );
}

/* ============================ Wallet ============================ */
export function Wallet() {
  const { me, call, toast } = useP();
  const w = useLoad<any>("/wallet");
  const all = useLoad<{ rows: any[] }>(me.role === "owner" ? "/admin/withdrawals" : "/me");
  const [amount, setAmount] = useState(""); const [phone, setPhone] = useState(""); const [busy, setBusy] = useState(false);
  const d = w.data;
  if (!d) return <p className="pt-muted">Loading…</p>;
  const send = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true);
    try { const r = await call<any>("/wallet/withdraw", { body: { amount: Number(amount), phone } }); toast(r.status === "completed" ? "Sent to M-Pesa ✓" : "Sending… you'll get an M-Pesa message shortly"); setAmount(""); w.reload(); all.reload(); }
    catch (x: any) { toast(x.message, true); w.reload(); } finally { setBusy(false); }
  };
  const resolve = async (id: string, outcome: "paid" | "failed") => {
    const receipt = outcome === "paid" ? prompt("M-Pesa receipt for this payout (optional):") || "" : "";
    try { await call(`/admin/withdrawals/${id}/resolve`, { body: { outcome, receipt } }); toast("Settled"); w.reload(); all.reload(); } catch (x: any) { toast(x.message, true); }
  };
  const st: Record<string, string> = { completed: "green", processing: "amber", review: "red", failed: "red" };
  const rows = me.role === "owner" ? all.data?.rows || [] : d.withdrawals;
  return (
    <div>
      <h2 className="pt-h">{me.role === "owner" ? "My wallet (commission)" : "My wallet"}</h2>
      <div className="pt-stats"><Stat tone="gold" label="Available now" value={kes(d.balance)} /><Stat label="Total earned" value={kes(d.earned)} /><Stat label="Withdrawn" value={kes(d.withdrawn)} /></div>
      <form className="pt-card pt-form" onSubmit={send}>
        <h3 className="pt-h3">Withdraw to M-Pesa</h3>
        {!d.payoutLive && <p className="pt-warn">M-Pesa payouts aren't switched on yet (see Setup).</p>}
        <div className="pt-grid"><label>Amount (KES)<input type="number" min={d.minWithdraw} value={amount} onChange={(e) => setAmount(e.target.value)} required placeholder={`min ${d.minWithdraw}`} /></label><label>Send to phone number<input value={phone} onChange={(e) => setPhone(e.target.value)} required inputMode="tel" placeholder="0712 345 678" /></label></div>
        <div className="pt-row"><button className="pt-btn" disabled={busy || (!d.payoutsEnabled && me.role !== "owner")}>{busy ? "Sending…" : "Withdraw"}</button><button type="button" className="pt-btn ghost" onClick={() => setAmount(String(d.balance))}>Max</button></div>
      </form>
      <h3 className="pt-h3">Withdrawals</h3>
      <div className="pt-table-wrap"><table className="pt-table"><thead><tr><th>When</th>{me.role === "owner" && <th>Who</th>}<th>Amount</th><th>To</th><th>Status</th></tr></thead><tbody>
        {rows.map((r: any) => (<tr key={r.id}><td>{fmtTime(r.createdAt)}</td>{me.role === "owner" && <td>{r.name}</td>}<td>{kes(r.amount)}</td><td>{r.phone}{r.receipt && <small>{r.receipt}</small>}</td><td><span className={`pt-pill ${st[r.status]}`}>{r.status}</span>{r.status === "failed" && r.note && <small>{r.note}</small>}{me.role === "owner" && (r.status === "review" || r.status === "processing") && <div className="pt-row"><button className="pt-btn small" onClick={() => resolve(r.id, "paid")}>Money was sent</button><button className="pt-btn ghost small" onClick={() => resolve(r.id, "failed")}>Not sent — refund</button></div>}</td></tr>))}
        {!rows.length && <tr><td colSpan={5} className="pt-muted">No withdrawals yet.</td></tr>}
      </tbody></table></div>
      <h3 className="pt-h3">Recent activity</h3>
      <div className="pt-table-wrap"><table className="pt-table"><tbody>{d.entries.map((e: any) => (<tr key={e.ref + e.ts}><td>{fmtTime(e.ts)}</td><td>{e.note}</td><td className={e.delta < 0 ? "neg" : "pos"}>{e.delta > 0 ? "+" : ""}{kes(e.delta)}</td></tr>))}{!d.entries.length && <tr><td className="pt-muted">Nothing yet.</td></tr>}</tbody></table></div>
    </div>
  );
}

/* ============================ Settings (owner) ============================ */
export function Settings() {
  const { call, toast } = useP();
  const { data, reload } = useLoad<any>("/admin/settings");
  const [f, setF] = useState<any>(null);
  useEffect(() => { if (data) setF({ ...data, rate: bpsToPct(data.defaultBps) }); }, [data]);
  if (!f) return <p className="pt-muted">Loading…</p>;
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    try { await call("/admin/settings", { method: "PUT", body: { defaultBps: pctToBps(f.rate), defaultPassword: f.defaultPassword, minWithdraw: Number(f.minWithdraw), defaultCrewLimit: Number(f.defaultCrewLimit), payoutsEnabled: f.payoutsEnabled, notifySales: f.notifySales, salesOpen: f.salesOpen } }); toast("Settings saved ✓"); reload(); } catch (x: any) { toast(x.message, true); }
  };
  const chk = (k: string, label: string) => <label className="pt-check"><input type="checkbox" checked={!!f[k]} onChange={(e) => setF({ ...f, [k]: e.target.checked })} />{label}</label>;
  return (
    <form className="pt-card pt-form" onSubmit={save}>
      <h2 className="pt-h">Money &amp; defaults</h2>
      <p className="pt-muted">Only you can see and change these.</p>
      <div className="pt-grid">
        <label>Site commission % <small>(your cut of every ticket)</small><input type="number" step="0.01" min={0} max={100} value={f.rate} onChange={(e) => setF({ ...f, rate: e.target.value })} /></label>
        <label>Default password <small>(used by “Reset password”)</small><input value={f.defaultPassword} onChange={(e) => setF({ ...f, defaultPassword: e.target.value })} /></label>
        <label>Minimum withdrawal (KES)<input type="number" min={10} value={f.minWithdraw} onChange={(e) => setF({ ...f, minWithdraw: e.target.value })} /></label>
        <label>Default crew limit per organiser<input type="number" min={0} value={f.defaultCrewLimit} onChange={(e) => setF({ ...f, defaultCrewLimit: e.target.value })} /></label>
      </div>
      {chk("salesOpen", "Ticket sales open on the website")}
      {chk("payoutsEnabled", "Organisers can withdraw")}
      {chk("notifySales", "Email organisers when they make a sale")}
      <p className="pt-muted">A rate change applies to <b>new</b> sales only — past sales keep the rate they were sold at. To give one organiser a different rate, use Team → Edit.</p>
      <div className="pt-row"><button className="pt-btn">Save settings</button></div>
    </form>
  );
}

/* ============================ Setup / health (owner) ============================ */
export function Setup() {
  const { data } = useLoad<any>("/admin/health");
  if (!data) return <p className="pt-muted">Loading…</p>;
  return (
    <div>
      <h2 className="pt-h">Setup checklist</h2>
      <p className="pt-muted">Payments mode: <b>{data.paymentsMode === "off" ? "OFF — buyers can't pay yet" : data.paymentsMode === "simulate" ? "TEST (simulated, no real money)" : "LIVE M-Pesa"}</b> · Paybill/Till: <b>{data.shortcode || "not set"}</b></p>
      <div className="pt-card">{data.checks.map((c: any) => (<div className="pt-check-row" key={c.key}><span className={`pt-dot ${c.ok ? "ok" : ""}`} /><div><b>{c.key}</b><small>{c.ok ? "Ready" : `Missing → ${c.why}`}</small></div></div>))}</div>
      <p className="pt-muted">Add these in <b>Netlify → Site configuration → Environment variables</b>, then trigger a new deploy. Nothing needs to go in your code or GitHub.</p>
    </div>
  );
}

/* ============================ Account ============================ */
export function Account() {
  const { me, call, toast } = useP();
  const [cur, setCur] = useState(""); const [next, setNext] = useState("");
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    try { await call("/auth/change-password", { body: { current: cur, next } }); toast("Password changed ✓"); setCur(""); setNext(""); } catch (x: any) { toast(x.message, true); }
  };
  return (
    <form className="pt-card pt-form" onSubmit={save}>
      <h2 className="pt-h">My account</h2>
      <p className="pt-muted">{me.name} · @{me.username}{me.email ? ` · ${me.email}` : ""}</p>
      <div className="pt-grid"><label>Current password<input type="password" value={cur} onChange={(e) => setCur(e.target.value)} required autoComplete="current-password" /></label><label>New password <small>(8+ characters)</small><input type="password" value={next} onChange={(e) => setNext(e.target.value)} required minLength={8} autoComplete="new-password" /></label></div>
      <div className="pt-row"><button className="pt-btn">Change password</button></div>
    </form>
  );
}

/* ============================ Scan ============================ */
export function Scan() {
  const { call } = useP();
  const { data } = useLoad<{ events: any[] }>("/admin/events");
  const [eventId, setEventId] = useState("");
  const [res, setRes] = useState<any>(null);
  const [manual, setManual] = useState("");
  const [camOn, setCamOn] = useState(false);
  const [camErr, setCamErr] = useState("");
  const last = useRef({ c: "", t: 0 });
  const scanner = useRef<any>(null);
  const evRef = useRef("");
  evRef.current = eventId;

  const beep = (ok: boolean) => {
    try { const a = new (window.AudioContext || (window as any).webkitAudioContext)(); const o = a.createOscillator(); o.frequency.value = ok ? 880 : 220; o.connect(a.destination); o.start(); setTimeout(() => { o.stop(); a.close(); }, ok ? 140 : 380); } catch { /* silent */ }
    try { navigator.vibrate?.(ok ? 60 : [120, 60, 120]); } catch { /* ignore */ }
  };
  const submit = useCallback(async (code: string) => {
    if (last.current.c === code && Date.now() - last.current.t < 3500) return;
    last.current = { c: code, t: Date.now() };
    try { const r = await call<any>("/scan", { body: { code, eventId: evRef.current || undefined } }); setRes(r); beep(r.result === "ok"); }
    catch (e: any) { setRes({ result: "invalid", message: e.message }); beep(false); }
  }, [call]);

  useEffect(() => {
    if (!camOn) return;
    let dead = false;
    (async () => {
      try {
        const { Html5Qrcode } = await import("html5-qrcode");
        const sc = new Html5Qrcode("uts-reader");
        scanner.current = sc;
        await sc.start({ facingMode: "environment" }, { fps: 10, qrbox: { width: 240, height: 240 } }, (t: string) => submit(t), () => {});
        if (dead) sc.stop().catch(() => {});
      } catch { setCamErr("Couldn't open the camera. Allow camera access in your browser, or type the code below."); setCamOn(false); }
    })();
    return () => { dead = true; const sc = scanner.current; scanner.current = null; sc?.stop().then(() => sc.clear()).catch(() => {}); };
  }, [camOn, submit]);

  return (
    <div>
      <h2 className="pt-h">Scan tickets</h2>
      <div className="pt-row"><select className="pt-search" value={eventId} onChange={(e) => setEventId(e.target.value)}><option value="">All my events</option>{data?.events.map((e) => <option key={e.id} value={e.id}>{e.title}</option>)}</select><button className="pt-btn" onClick={() => { setCamErr(""); setCamOn(!camOn); }}>{camOn ? "Stop camera" : "📷 Start camera"}</button></div>
      {camErr && <p className="pt-warn">{camErr}</p>}
      <div id="uts-reader" className={`pt-reader ${camOn ? "on" : ""}`} />
      <form className="pt-row" onSubmit={(e) => { e.preventDefault(); if (manual.trim()) { submit(manual.trim()); setManual(""); } }}>
        <input className="pt-search" value={manual} onChange={(e) => setManual(e.target.value)} placeholder="Or type the ticket code (UTS-XXXXX-XXXXX)" autoCapitalize="characters" />
        <button className="pt-btn ghost">Check</button>
      </form>
      {res && (
        <div className={`pt-result ${res.result}`} onClick={() => setRes(null)}>
          <div className="pt-big">{res.result === "ok" ? "✓ VALID" : res.result === "used" ? "! ALREADY USED" : "✕ NOT VALID"}</div>
          <p>{res.message}</p>
          {res.holder && <p><b>{res.holder}</b> · {res.typeName}<br /><small>{res.event} · {res.code}</small></p>}
          <small>tap to dismiss</small>
        </div>
      )}
    </div>
  );
}
