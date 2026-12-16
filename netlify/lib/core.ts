import { mutate, type Store } from "./store.ts";
import { HttpError, bad, cleanText, fmtCode, hashPassword, isEmail, normCode, normalizePhone, now, rid, signToken, uid, verifyPassword, siteUrl } from "./util.ts";
import * as mp from "./mpesa.ts";
import { saleEmail, sendMail, ticketEmail, withdrawalEmail, mailConfigured } from "./mail.ts";

/* ============================== types ============================== */
export type Role = "owner" | "organiser" | "coorganiser" | "scanner";
export type User = {
  id: string; username: string; name: string; email?: string; role: Role; parentId?: string;
  passHash: string; mustChange?: boolean; commissionBps?: number | null; crewLimit?: number;
  disabled?: boolean; createdAt: number;
};
export type Settings = {
  defaultBps: number; defaultPassword: string; minWithdraw: number; payoutsEnabled: boolean;
  notifySales: boolean; salesOpen: boolean; defaultCrewLimit: number;
};
export type TicketType = { id: string; name: string; price: number; capacity: number; maxPerOrder: number; description?: string };
export type EventRec = {
  id: string; organiserId: string; title: string; dateText: string; startsAt?: string; venue: string; city: string;
  description: string; image?: string; status: "draft" | "live" | "closed"; types: TicketType[]; createdAt: number;
  endsAt?: string; tagline?: string; fontStyle?: string; gallery?: string[];
};
export const FONT_STYLES = ["classic", "marker", "elegant", "tall", "retro"];

/** "2026-12-31T20:00" (+ optional end) -> display bits. Times are Nairobi local time as typed. */
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const LOCAL = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;
const hh = (s: string) => { const h = +s.slice(11, 13), m = s.slice(14, 16); const h12 = h % 12 || 12; return `${h12}${m !== "00" ? ":" + m : ""}${h < 12 ? "AM" : "PM"}`; };
export function whenInfo(startsAt?: string, endsAt?: string) {
  if (!startsAt || !LOCAL.test(startsAt)) return null;
  const d = new Date(startsAt.slice(0, 10) + "T00:00:00Z");
  const weekday = DOW[d.getUTCDay()], day = d.getUTCDate(), month = MON[d.getUTCMonth()];
  const timeText = endsAt && LOCAL.test(endsAt) ? `${hh(startsAt)} — ${hh(endsAt)}` : hh(startsAt);
  return { weekday, day, month, year: d.getUTCFullYear(), timeText, dateText: `${weekday} ${day} ${month} · ${timeText}` };
}
const eatMs = (local: string) => Date.parse(local + ":00Z") - 3 * 3600_000;
export function hasEnded(ev: EventRec) {
  if (!ev.startsAt || !LOCAL.test(ev.startsAt)) return false;
  const end = ev.endsAt && LOCAL.test(ev.endsAt) ? eatMs(ev.endsAt) : eatMs(ev.startsAt) + 14 * 3600_000;
  return end < Date.now();
}

const HOLD_MS = 6 * 60_000;
const pad = (n: number) => String(n).padStart(13, "0");

/* ============================== settings & seed ============================== */
export async function getSettings(s: Store): Promise<Settings> {
  const r = await s.get<Settings>("settings");
  if (r) return { ...defaultSettings(), ...r.value };
  const d = defaultSettings();
  await s.create("settings", d);
  return (await s.get<Settings>("settings"))!.value;
}
function defaultSettings(): Settings {
  return {
    defaultBps: 1000,
    defaultPassword: process.env.DEFAULT_ORGANISER_PASSWORD || `Stars${rid(5)}`,
    minWithdraw: 50, payoutsEnabled: true, notifySales: true, salesOpen: true, defaultCrewLimit: 5,
  };
}

let seeded = false;
export async function ensureSeed(s: Store) {
  if (seeded) return;
  if (await s.get("meta/seeded")) return void (seeded = true);
  const pw = (process.env.OWNER_PASSWORD || "").trim();
  if (!pw) return; // owner can't be created until OWNER_PASSWORD is set in Netlify
  if (!(await s.create("meta/seeded", { at: now() }))) return void (seeded = true);
  const settings = await getSettings(s);
  await createUserRec(s, {
    id: "owner", username: "owner", name: "Site Owner", email: (process.env.OWNER_EMAIL || "").toLowerCase() || undefined,
    role: "owner", passHash: await hashPassword(pw),
  });
  for (const n of [1, 2]) {
    await createUserRec(s, {
      id: `org${n}`, username: `organiser${n}`, name: `Main Organiser ${n}`, role: "organiser",
      passHash: await hashPassword(settings.defaultPassword), mustChange: true, crewLimit: settings.defaultCrewLimit, commissionBps: null,
    });
  }
  seeded = true;
}
export const __resetSeed = () => { seeded = false; };

/* ============================== users ============================== */
const un = (x: string) => cleanText(x, 40).toLowerCase().replace(/\s+/g, "");
async function createUserRec(s: Store, u: Omit<User, "createdAt"> & { createdAt?: number }) {
  const username = un(u.username);
  if (!/^[a-z0-9._-]{3,30}$/.test(username)) throw bad("Username must be 3–30 letters/numbers (no spaces).");
  if (!(await s.create(`u-name/${username}`, { id: u.id }))) throw new HttpError(409, "That username is taken.");
  if (u.email) {
    if (!isEmail(u.email)) { await s.del(`u-name/${username}`); throw bad("That email address doesn't look right."); }
    if (!(await s.create(`u-email/${u.email.toLowerCase()}`, { id: u.id }))) { await s.del(`u-name/${username}`); throw new HttpError(409, "That email is already used by another account."); }
  }
  const rec: User = { ...u, username, email: u.email?.toLowerCase(), createdAt: u.createdAt || now() };
  await s.put(`users/${u.id}`, rec);
  return rec;
}
export const pub = (u: User) => ({ id: u.id, username: u.username, name: u.name, email: u.email || "", role: u.role, parentId: u.parentId || null, mustChange: !!u.mustChange, disabled: !!u.disabled, crewLimit: u.crewLimit ?? null, commissionBps: u.commissionBps ?? null });
export async function getUser(s: Store, id: string) { return (await s.get<User>(`users/${id}`))?.value || null; }
async function findUser(s: Store, ident: string) {
  const k = ident.trim().toLowerCase();
  const byName = await s.get<{ id: string }>(`u-name/${un(k)}`);
  if (byName) return getUser(s, byName.value.id);
  if (k.includes("@")) { const e = await s.get<{ id: string }>(`u-email/${k}`); if (e) return getUser(s, e.value.id); }
  return null;
}
export const teamOwnerId = (u: User) => (u.role === "organiser" ? u.id : u.parentId || "");

export function issueSession(u: User) { return { token: signToken({ sub: u.id, role: u.role }), user: pub(u) }; }

export async function login(s: Store, ident: string, password: string, team?: string) {
  await ensureSeed(s);
  if ((process.env.JWT_SECRET || "").length < 16) throw new HttpError(503, "Portal isn't set up yet: add JWT_SECRET (16+ characters) in Netlify → Site configuration → Environment variables, then redeploy.");
  if (!(await s.get("meta/seeded"))) throw new HttpError(503, "Portal isn't set up yet: add OWNER_PASSWORD (and OWNER_EMAIL) in Netlify → Site configuration → Environment variables, then redeploy the site.");
  const key = `throttle/${un(ident) || "x"}`;
  const th = await s.get<{ n: number; until: number }>(key);
  if (th && th.value.until > now()) throw new HttpError(429, "Too many wrong attempts. Wait 15 minutes and try again.");
  let u = await findUser(s, ident);
  if (u && u.id === "owner" && process.env.OWNER_RESET_NOW === "true" && process.env.OWNER_PASSWORD && password === process.env.OWNER_PASSWORD.trim()) {
    u.passHash = await hashPassword(process.env.OWNER_PASSWORD.trim()); u.mustChange = false; await s.put(`users/${u.id}`, u);
  }
  const ok = u && !u.disabled && (await verifyPassword(password, u.passHash));
  if (ok && team) {
    const t = await findUser(s, team);
    if (u!.role === "owner" || !t || teamOwnerId(u!) !== t.id) throw new HttpError(403, "This login link is for a different team.");
  }
  if (!ok) {
    await mutate<{ n: number; until: number }>(s, key, (c) => { const n = (c && c.until > now() - 900_000 ? c.n : 0) + 1; return { n, until: n >= 6 ? now() + 900_000 : 0 }; });
    throw new HttpError(401, "Wrong username or password.");
  }
  await s.del(key);
  const envEmail = (process.env.OWNER_EMAIL || "").trim().toLowerCase();
  if (u!.id === "owner" && envEmail && u!.email !== envEmail && (await s.create(`u-email/${envEmail}`, { id: "owner" }))) {
    if (u!.email) await s.del(`u-email/${u!.email}`);
    u!.email = envEmail; await s.put(`users/owner`, u);
  }
  return issueSession(u!);
}

export async function googleLogin(s: Store, credential: string) {
  await ensureSeed(s);
  const cid = process.env.GOOGLE_CLIENT_ID;
  if (!cid) throw new HttpError(503, "Google sign-in is not switched on yet.");
  const r = await fetch(`https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(credential)}`);
  const j: any = await r.json().catch(() => ({}));
  if (!r.ok || j.aud !== cid || String(j.email_verified) !== "true" || !j.email) throw new HttpError(401, "Google sign-in could not be verified.");
  const e = await s.get<{ id: string }>(`u-email/${String(j.email).toLowerCase()}`);
  const u = e ? await getUser(s, e.value.id) : null;
  if (!u || u.disabled) throw new HttpError(403, `${j.email} isn't registered. Ask the site owner to add this email to your account.`);
  return issueSession(u);
}

export async function changePassword(s: Store, u: User, current: string, next: string) {
  if (!(await verifyPassword(current, u.passHash))) throw new HttpError(401, "Current password is wrong.");
  if (String(next).length < 8) throw bad("New password must be at least 8 characters.");
  u.passHash = await hashPassword(next); u.mustChange = false; await s.put(`users/${u.id}`, u);
}

export async function listUsers(s: Store, actor: User) {
  const ids = (await s.keys("users/")).map((k) => k.slice(6));
  const all = (await Promise.all(ids.map((i) => getUser(s, i)))).filter(Boolean) as User[];
  const scope = actor.role === "owner" ? all : all.filter((u) => u.parentId === actor.id);
  const out = [];
  for (const u of scope.sort((a, b) => a.createdAt - b.createdAt)) {
    const row: any = pub(u);
    if (u.role === "organiser") {
      row.balance = await balance(s, u.id);
      row.crewCount = all.filter((c) => c.parentId === u.id).length;
    }
    out.push(row);
  }
  return out;
}

export async function saveUser(s: Store, actor: User, body: any, id?: string) {
  const settings = await getSettings(s);
  const isOwner = actor.role === "owner";
  if (!isOwner && actor.role !== "organiser") throw new HttpError(403, "Not allowed.");
  let target: User | null = null;
  if (id) {
    target = await getUser(s, id);
    if (!target || target.role === "owner" && !isOwner) throw new HttpError(404, "User not found.");
    if (!isOwner && target.parentId !== actor.id) throw new HttpError(403, "That person is not on your team.");
  }
  const name = cleanText(body.name, 60);
  const email = body.email ? cleanText(body.email, 120).toLowerCase() : "";
  if (!target) {
    // ---- create ----
    let role: Role = body.role;
    if (!isOwner && role !== "coorganiser" && role !== "scanner") throw bad("You can add co-organisers or scanners.");
    if (isOwner && !["organiser", "coorganiser", "scanner"].includes(role)) throw bad("Pick a role.");
    let parentId: string | undefined;
    if (role === "organiser") parentId = undefined;
    else {
      parentId = isOwner ? String(body.parentId || "") : actor.id;
      const parent = await getUser(s, parentId);
      if (!parent || parent.role !== "organiser") throw bad("Choose which organiser this person belongs to.");
      const crew = (await listUsers(s, { ...actor, role: "owner" } as User)).filter((x: any) => x.parentId === parentId);
      if (crew.length >= (parent.crewLimit ?? settings.defaultCrewLimit)) throw bad(`Crew limit reached (${parent.crewLimit ?? settings.defaultCrewLimit}). The site owner can raise it.`);
    }
    const pw = String(body.password || "");
    if (pw.length < 6) throw bad("Password must be at least 6 characters.");
    if (!name) throw bad("Add a name.");
    const rec = await createUserRec(s, {
      id: uid(), username: body.username, name, email: email || undefined, role, parentId, passHash: await hashPassword(pw),
      mustChange: true, crewLimit: role === "organiser" ? settings.defaultCrewLimit : undefined, commissionBps: role === "organiser" ? null : undefined,
    });
    return pub(rec);
  }
  // ---- update ----
  if (name) target.name = name;
  if (body.email !== undefined && email !== (target.email || "")) {
    if (email) {
      if (!isEmail(email)) throw bad("That email address doesn't look right.");
      if (!(await s.create(`u-email/${email}`, { id: target.id }))) throw new HttpError(409, "That email is already used.");
    }
    if (target.email) await s.del(`u-email/${target.email}`);
    target.email = email || undefined;
  }
  if (body.username && un(body.username) !== target.username) {
    const nu = un(body.username);
    if (!/^[a-z0-9._-]{3,30}$/.test(nu)) throw bad("Username must be 3–30 letters/numbers (no spaces).");
    if (!(await s.create(`u-name/${nu}`, { id: target.id }))) throw new HttpError(409, "That username is taken.");
    await s.del(`u-name/${target.username}`);
    target.username = nu;
  }
  if (isOwner && target.role === "organiser") {
    if (body.crewLimit !== undefined) target.crewLimit = Math.max(0, Math.min(100, Math.floor(Number(body.crewLimit) || 0)));
    if (body.commissionBps !== undefined) {
      if (body.commissionBps === null || body.commissionBps === "") target.commissionBps = null;
      else { const b = Math.round(Number(body.commissionBps)); if (!(b >= 0 && b <= 10000)) throw bad("Rate must be between 0% and 100%."); target.commissionBps = b; }
    }
  }
  if (body.disabled !== undefined && target.role !== "owner") target.disabled = !!body.disabled;
  if (body.password) {
    if (String(body.password).length < 6) throw bad("Password must be at least 6 characters.");
    target.passHash = await hashPassword(String(body.password)); target.mustChange = true;
  }
  await s.put(`users/${target.id}`, target);
  return pub(target);
}

export async function resetToDefault(s: Store, actor: User, id: string) {
  if (actor.role !== "owner") throw new HttpError(403, "Only the site owner can reset to the default password.");
  const t = await getUser(s, id);
  if (!t || t.role === "owner") throw new HttpError(404, "User not found.");
  const st = await getSettings(s);
  t.passHash = await hashPassword(st.defaultPassword); t.mustChange = true;
  await s.put(`users/${t.id}`, t);
  return { ok: true, username: t.username, password: st.defaultPassword };
}

export async function deleteUser(s: Store, actor: User, id: string) {
  const t = await getUser(s, id);
  if (!t || t.role === "owner") throw new HttpError(404, "User not found.");
  if (actor.role !== "owner" && t.parentId !== actor.id) throw new HttpError(403, "That person is not on your team.");
  if (actor.role !== "owner" && actor.role !== "organiser") throw new HttpError(403, "Not allowed.");
  if (t.role === "organiser") {
    if ((await balance(s, t.id)) > 0) throw bad("This organiser still has money in their wallet. Pay it out first, then delete.");
    const crew = (await listUsers(s, actor)).filter((x: any) => x.parentId === t.id);
    for (const c of crew) await deleteUser(s, actor, c.id);
    for (const ev of await eventsOf(s, t.id)) { ev.status = "closed"; await s.put(`events/${ev.id}`, ev); }
  }
  await s.del(`u-name/${t.username}`);
  if (t.email) await s.del(`u-email/${t.email}`);
  await s.del(`users/${t.id}`);
  return { ok: true };
}

/* ============================== events ============================== */
const intIn = (v: unknown, lo: number, hi: number, label: string) => {
  const n = Math.floor(Number(v));
  if (!Number.isFinite(n) || n < lo || n > hi) throw bad(`${label} must be between ${lo} and ${hi}.`);
  return n;
};
async function stockOf(s: Store, typeId: string) {
  const st = (await s.get<any>(`stock/${typeId}`))?.value || { sold: 0, holds: {}, applied: [] };
  const held = Object.values(st.holds as Record<string, { q: number; exp: number }>).filter((h) => h.exp > now()).reduce((a, h) => a + h.q, 0);
  return { sold: st.sold as number, held };
}
async function allEvents(s: Store) {
  const ids = (await s.keys("events/")).map((k) => k.slice(7));
  return (await Promise.all(ids.map(async (i) => (await s.get<EventRec>(`events/${i}`))?.value))).filter(Boolean) as EventRec[];
}
const eventsOf = async (s: Store, organiserId: string) => (await allEvents(s)).filter((e) => e.organiserId === organiserId);
export const canAccessEvent = (u: User, ev: EventRec) => u.role === "owner" || teamOwnerId(u) === ev.organiserId;

export async function publicEvents(s: Store) {
  const out = [];
  const live = (await allEvents(s)).filter((e) => e.status === "live" && !hasEnded(e));
  live.sort((a, b) => (a.startsAt && b.startsAt ? a.startsAt.localeCompare(b.startsAt) : a.startsAt ? -1 : b.startsAt ? 1 : a.createdAt - b.createdAt));
  for (const ev of live) {
    const types = [];
    for (const t of ev.types) { const st = await stockOf(s, t.id); types.push({ id: t.id, name: t.name, price: t.price, description: t.description || "", maxPerOrder: t.maxPerOrder, remaining: Math.max(0, t.capacity - st.sold - st.held) }); }
    const w = whenInfo(ev.startsAt, ev.endsAt);
    out.push({
      id: ev.id, title: ev.title, tagline: ev.tagline || "", dateText: w?.dateText || ev.dateText, startsAt: ev.startsAt || "", endsAt: ev.endsAt || "",
      day: w?.day ?? null, month: w?.month || "", weekday: w?.weekday || "", timeText: w?.timeText || "", venue: ev.venue, city: ev.city, description: ev.description,
      image: ev.image || "", gallery: ev.gallery || [], fontStyle: ev.fontStyle || "classic", types,
    });
  }
  return out;
}

export async function staffEvents(s: Store, u: User) {
  const out = [];
  for (const ev of (await allEvents(s)).filter((e) => canAccessEvent(u, e)).sort((a, b) => b.createdAt - a.createdAt)) {
    const types = []; let revenue = 0, sold = 0;
    for (const t of ev.types) { const st = await stockOf(s, t.id); sold += st.sold; revenue += st.sold * t.price; types.push({ ...t, sold: st.sold, held: st.held }); }
    const stats = (await s.get<{ scanned: number }>(`evstats/${ev.id}`))?.value || { scanned: 0 };
    const row: any = { ...ev, types, sold, scanned: stats.scanned };
    if (u.role === "owner" || u.role === "organiser") row.revenue = revenue;
    out.push(row);
  }
  return out;
}

export async function saveEvent(s: Store, u: User, body: any, id?: string) {
  if (u.role === "scanner") throw new HttpError(403, "Not allowed.");
  let ev: EventRec | null = id ? (await s.get<EventRec>(`events/${id}`))?.value || null : null;
  if (id && (!ev || !canAccessEvent(u, ev))) throw new HttpError(404, "Event not found.");
  const organiserId = u.role === "owner" ? String(body.organiserId || ev?.organiserId || "") : teamOwnerId(u);
  const org = await getUser(s, organiserId);
  if (!org || org.role !== "organiser") throw bad("Choose which organiser owns this event.");
  const title = cleanText(body.title, 80);
  if (title.length < 2) throw bad("Give the event a name.");
  const prev = new Map((ev?.types || []).map((t) => [t.id, t]));
  const types: TicketType[] = [];
  for (const raw of Array.isArray(body.types) ? body.types : []) {
    const old = raw.id ? prev.get(raw.id) : undefined;
    const sold = old ? (await stockOf(s, old.id)).sold : 0;
    const price = intIn(raw.price, 0, 1_000_000, "Ticket price");
    const capacity = intIn(raw.capacity, 1, 100_000, "Ticket capacity");
    if (old && sold > 0 && price !== old.price) throw bad(`"${old.name}" already has sales, so its price can't change. Add a new ticket type instead.`);
    if (capacity < sold) throw bad(`"${old?.name}" already sold ${sold}, so capacity can't go below that.`);
    types.push({ id: old?.id || uid(), name: cleanText(raw.name, 40) || "General", price, capacity, maxPerOrder: intIn(raw.maxPerOrder ?? 10, 1, 20, "Max per order"), description: cleanText(raw.description, 120) });
    prev.delete(old?.id || "");
  }
  for (const gone of prev.values()) if ((await stockOf(s, gone.id)).sold > 0) throw bad(`"${gone.name}" has sales and can't be removed.`);
  if (!types.length) throw bad("Add at least one ticket type.");
  const status = ["draft", "live", "closed"].includes(body.status) ? body.status : ev?.status || "draft";
  const startsAt = cleanText(body.startsAt, 20), endsAt = cleanText(body.endsAt, 20);
  if (startsAt && !LOCAL.test(startsAt)) throw bad("Pick the start date and time from the calendar.");
  if (endsAt && !LOCAL.test(endsAt)) throw bad("Pick the end date and time from the calendar.");
  if (startsAt && endsAt && endsAt <= startsAt) throw bad("The end time must be after the start time.");
  if (status === "live" && !startsAt && !ev?.dateText) throw bad("Set the event date before putting it live.");
  const w = whenInfo(startsAt, endsAt);
  const imgOk = (v: unknown) => (/^(https?:\/\/|\/)/.test(String(v || "")) ? String(v).slice(0, 400) : "");
  const rec: EventRec = {
    id: ev?.id || uid(), organiserId, title, dateText: w?.dateText || cleanText(ev?.dateText, 60), startsAt, endsAt, tagline: cleanText(body.tagline, 90),
    fontStyle: FONT_STYLES.includes(body.fontStyle) ? body.fontStyle : "classic",
    gallery: (Array.isArray(body.gallery) ? body.gallery : []).map(imgOk).filter(Boolean).slice(0, 6),
    venue: cleanText(body.venue, 80), city: cleanText(body.city, 60), description: cleanText(body.description, 800),
    image: imgOk(body.image), status, types, createdAt: ev?.createdAt || now(),
  };
  await s.put(`events/${rec.id}`, rec);
  return rec;
}

export async function deleteEvent(s: Store, u: User, id: string) {
  const ev = (await s.get<EventRec>(`events/${id}`))?.value;
  if (!ev || !canAccessEvent(u, ev) || u.role === "scanner" || u.role === "coorganiser") throw new HttpError(404, "Event not found.");
  for (const t of ev.types) if ((await stockOf(s, t.id)).sold > 0) throw bad("This event has ticket sales, so it can't be deleted. Close it instead.");
  await s.del(`events/${id}`);
  return { ok: true };
}

/* ============================== ledger / wallets ============================== */
// Each money movement is its own key: ledger/<account>/<time>.<ref>~<amount>. The balance is the sum of the
// amounts in the keys, so two simultaneous sales can never overwrite each other's balance.
async function ledgerAdd(s: Store, acct: string, ts: number, ref: string, delta: number, note: string) {
  if (!delta) return;
  await s.create(`ledger/${acct}/${pad(ts)}.${ref}~${delta}`, { note, ts });
}
const parseKey = (k: string) => { const t = k.slice(k.lastIndexOf("/") + 1); const [left, d] = t.split("~"); const dot = left.indexOf("."); return { ts: Number(left.slice(0, dot)), ref: left.slice(dot + 1), delta: Number(d) }; };
export async function balance(s: Store, acct: string) { return (await s.keys(`ledger/${acct}/`)).reduce((a, k) => a + parseKey(k).delta, 0); }
async function wallet(s: Store, acct: string) {
  const rows = (await s.keys(`ledger/${acct}/`)).map(parseKey);
  const sum = (f: (r: any) => boolean) => rows.filter(f).reduce((a, r) => a + r.delta, 0);
  return { balance: sum(() => true), earned: sum((r) => r.ref.startsWith("sale-")), withdrawn: -sum((r) => r.ref.startsWith("wd-") || r.ref.startsWith("rf-")) };
}
async function withLock<T>(s: Store, acct: string, fn: () => Promise<T>): Promise<T> {
  const key = `lock/${acct}`;
  for (let i = 0; i < 12; i++) {
    if (await s.create(key, { exp: now() + 20_000 })) { try { return await fn(); } finally { await s.del(key); } }
    const l = await s.get<{ exp: number }>(key);
    if (l && l.value.exp < now()) await s.del(key);
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new HttpError(409, "Another payout is in progress. Try again in a moment.");
}

/* ============================== orders & payments ============================== */
async function reserve(s: Store, t: TicketType, orderId: string, qty: number) {
  await mutate<any>(s, `stock/${t.id}`, (cur) => {
    const st = cur || { sold: 0, holds: {}, applied: [] };
    for (const [k, h] of Object.entries<any>(st.holds)) if (h.exp < now()) delete st.holds[k];
    const held = Object.values<any>(st.holds).reduce((a, h) => a + h.q, 0);
    const left = t.capacity - st.sold - held;
    if (qty > left) throw new HttpError(409, left <= 0 ? `${t.name} is sold out.` : `Only ${left} ${t.name} ticket${left === 1 ? "" : "s"} left.`);
    st.holds[orderId] = { q: qty, exp: now() + HOLD_MS };
    return st;
  });
}
async function release(s: Store, typeId: string, orderId: string) {
  await mutate<any>(s, `stock/${typeId}`, (cur) => { if (!cur || !cur.holds[orderId]) return null; delete cur.holds[orderId]; return cur; });
}

export function paymentsMode() { return mp.simulate() ? "simulate" : mp.mpesaConfigured() ? "mpesa" : "off"; }

export async function createOrder(s: Store, body: any) {
  await ensureSeed(s);
  const settings = await getSettings(s);
  const mode = paymentsMode();
  const ev = (await s.get<EventRec>(`events/${String(body.eventId)}`))?.value;
  if (!ev || ev.status !== "live") throw new HttpError(404, "This event isn't on sale.");
  if (hasEnded(ev)) throw new HttpError(410, "This event has already taken place.");
  if (!settings.salesOpen) throw new HttpError(503, "Ticket sales are paused right now. Please check back soon.");
  const name = cleanText(body.name, 60);
  const phone = normalizePhone(body.phone);
  const email = body.email ? cleanText(body.email, 120).toLowerCase() : "";
  if (name.length < 2) throw bad("Please enter your name.");
  if (!phone) throw bad("Enter a valid Safaricom number, e.g. 0712 345 678.");
  if (email && !isEmail(email)) throw bad("That email address doesn't look right.");
  const items: any[] = [];
  let total = 0;
  for (const line of Array.isArray(body.items) ? body.items : []) {
    const qty = Math.floor(Number(line.qty));
    if (!qty) continue;
    const t = ev.types.find((x) => x.id === line.typeId);
    if (!t) throw bad("One of the ticket types is no longer available.");
    if (qty < 0 || qty > t.maxPerOrder) throw bad(`You can buy up to ${t.maxPerOrder} ${t.name} tickets at once.`);
    items.push({ typeId: t.id, name: t.name, price: t.price, qty });
    total += t.price * qty;
  }
  if (!items.length) throw bad("Pick at least one ticket.");
  if (items.reduce((a, i) => a + i.qty, 0) > 20) throw bad("Up to 20 tickets per order.");
  if (total > 0 && mode === "off") throw new HttpError(503, "Ticket payments aren't switched on yet. Please check back soon.");
  // light abuse guard: max 4 new orders per phone per 10 minutes
  await mutate<{ n: number; t0: number }>(s, `rl/${phone}`, (c) => {
    const fresh = c && c.t0 > now() - 600_000;
    const n = (fresh ? c!.n : 0) + 1;
    if (n > 4) throw new HttpError(429, "Too many attempts from this number. Please wait a few minutes.");
    return { n, t0: fresh ? c!.t0 : now() };
  });
  const org = await getUser(s, ev.organiserId);
  const bps = org?.commissionBps ?? settings.defaultBps;
  const commission = Math.round((total * bps) / 10000);
  const order: any = {
    id: uid(), code: rid(10), eventId: ev.id, organiserId: ev.organiserId, items, total, commissionBps: bps, commission, net: total - commission,
    buyer: { name, phone, email }, status: "pending", createdAt: now(), fulfilled: false,
  };
  const held: any[] = [];
  try {
    for (const it of items) { await reserve(s, ev.types.find((t) => t.id === it.typeId)!, order.id, it.qty); held.push(it); }
  } catch (e) { for (const it of held) await release(s, it.typeId, order.id); throw e; }
  await s.put(`orders/${order.id}`, order);
  await s.put(`o-code/${order.code}`, { id: order.id });
  await s.put(`ord-ev/${ev.id}/${pad(order.createdAt)}-${order.id}`, { id: order.id });
  try {
    if (total === 0) await confirmPaid(s, order.id, "FREE");
    else if (mode === "simulate") await mutate<any>(s, `orders/${order.id}`, (o) => ({ ...o, checkoutRequestId: `SIM-${rid(8)}` }));
    else {
      const r = await mp.stkPush({ phone, amount: total, orderId: order.id, ref: `UTS${order.code.slice(0, 6)}` });
      await mutate<any>(s, `orders/${order.id}`, (o) => ({ ...o, ...r }));
      await s.put(`o-co/${r.checkoutRequestId}`, { id: order.id });
    }
  } catch (e) {
    await failOrder(s, order.id, (e as Error).message || "Payment could not start.");
    throw e;
  }
  return orderView(s, order.code);
}

export async function failOrder(s: Store, orderId: string, reason: string) {
  const { value, changed } = await mutate<any>(s, `orders/${orderId}`, (o) => (!o || o.status !== "pending" ? null : { ...o, status: "failed", failReason: reason }));
  if (changed && value) for (const it of value.items) await release(s, it.typeId, orderId);
}

export async function confirmPaid(s: Store, orderId: string, receipt: string) {
  const { value: order } = await mutate<any>(s, `orders/${orderId}`, (o) => {
    if (!o) throw new HttpError(404, "Order not found.");
    if (o.status === "paid") {
      if (receipt && receipt !== "FREE" && (!o.mpesaReceipt || String(o.mpesaReceipt).startsWith("CONFIRMED"))) return { ...o, mpesaReceipt: receipt };
      return null;
    }
    const codes: any[] = [];
    for (const it of o.items) for (let i = 0; i < it.qty; i++) codes.push({ code: rid(10), typeId: it.typeId, typeName: it.name });
    return { ...o, status: "paid", paidAt: now(), mpesaReceipt: receipt, codes, failReason: undefined };
  });
  if (order && order.status === "paid" && !order.fulfilled) await fulfil(s, order.id);
}

async function fulfil(s: Store, orderId: string) {
  const o = (await s.get<any>(`orders/${orderId}`))!.value;
  // 1. stock (idempotent via the `applied` list)
  for (const it of o.items) {
    await mutate<any>(s, `stock/${it.typeId}`, (cur) => {
      const st = cur || { sold: 0, holds: {}, applied: [] };
      if (st.applied.includes(o.id)) return null;
      st.sold += it.qty; delete st.holds[o.id]; st.applied = [...st.applied, o.id].slice(-400);
      return st;
    });
  }
  // 2. tickets
  let seq = 0;
  for (const c of o.codes) {
    await s.create(`tickets/${c.code}`, { code: c.code, orderId: o.id, eventId: o.eventId, organiserId: o.organiserId, typeId: c.typeId, typeName: c.typeName, holder: o.buyer.name, status: "valid", seq: ++seq, createdAt: o.paidAt });
    await s.create(`tix-ev/${o.eventId}/${c.code}`, { code: c.code });
  }
  // 3. money split — platform commission to the owner wallet, the rest to the organiser wallet
  if (o.total > 0) {
    await ledgerAdd(s, "gross", o.paidAt, `sale-${o.id}`, o.total, `Ticket sale ${o.code}`);
    await ledgerAdd(s, "platform", o.paidAt, `sale-${o.id}`, o.commission, `Commission ${(o.commissionBps / 100).toFixed(2)}% · ${o.code}`);
    await ledgerAdd(s, o.organiserId, o.paidAt, `sale-${o.id}`, o.net, `Ticket sale ${o.code}`);
  }
  const done = await mutate<any>(s, `orders/${o.id}`, (x) => (x.fulfilled ? null : { ...x, fulfilled: true }));
  if (!done.changed) return;
  // 4. emails (only the request that flipped `fulfilled` sends them)
  const ev = (await s.get<EventRec>(`events/${o.eventId}`))?.value;
  if (o.buyer.email && ev)
    await sendMail(o.buyer.email, `Your tickets — ${ev.title}`, ticketEmail({ name: o.buyer.name, eventTitle: ev.title, when: ev.dateText, venue: `${ev.venue}, ${ev.city}`, orderCode: o.code, total: o.total, receipt: o.mpesaReceipt, codes: o.codes.map((c: any) => ({ code: c.code, label: fmtCode(c.code), typeName: c.typeName })) }));
  const st = await getSettings(s);
  const org = await getUser(s, o.organiserId);
  if (st.notifySales && org?.email && ev && o.total > 0)
    await sendMail(org.email, `New sale — ${ev.title}`, saleEmail({ event: ev.title, qty: o.codes.length, total: o.total, net: o.net, buyer: o.buyer.name }));
}

export async function orderView(s: Store, code: string, poll = false) {
  const idRec = await s.get<{ id: string }>(`o-code/${normCodeOrder(code)}`);
  if (!idRec) throw new HttpError(404, "We couldn't find that order.");
  let o = (await s.get<any>(`orders/${idRec.value.id}`))!.value;
  if (poll) o = await reconcile(s, o);
  const ev = (await s.get<EventRec>(`events/${o.eventId}`))?.value;
  const tickets = o.status === "paid"
    ? await Promise.all((o.codes || []).map(async (c: any) => { const t = (await s.get<any>(`tickets/${c.code}`))?.value; return { code: c.code, label: fmtCode(c.code), typeName: c.typeName, used: t?.status === "used" }; }))
    : [];
  return {
    code: o.code, status: o.status, failReason: o.failReason || "", total: o.total, buyerName: o.buyer.name, receipt: o.mpesaReceipt || "",
    simulate: o.status === "pending" && String(o.checkoutRequestId || "").startsWith("SIM-"),
    event: ev ? { title: ev.title, dateText: ev.dateText, venue: ev.venue, city: ev.city, image: ev.image || "" } : null, tickets,
  };
}
const normCodeOrder = (c: string) => String(c || "").toUpperCase().replace(/[^A-Z0-9]/g, "");

/** If a payment callback never arrived, ask Safaricom directly. */
export async function reconcile(s: Store, o: any) {
  if (o.status === "paid" && !o.fulfilled) { await fulfil(s, o.id); return (await s.get<any>(`orders/${o.id}`))!.value; }
  if (o.status !== "pending") return o;
  const age = now() - o.createdAt;
  const real = o.checkoutRequestId && !String(o.checkoutRequestId).startsWith("SIM-") && mp.mpesaConfigured();
  if (real && age > 15_000 && now() - (o.lastQuery || 0) > 7_000) {
    await mutate<any>(s, `orders/${o.id}`, (x) => ({ ...x, lastQuery: now() }));
    try {
      const r = await mp.stkQuery(o.checkoutRequestId);
      if (r?.success) await confirmPaid(s, o.id, "CONFIRMED-PENDING-REF");
      else if (r) await failOrder(s, o.id, friendlyFail(r.code, r.desc));
    } catch { /* still processing */ }
  } else if (age > 5 * 60_000) await failOrder(s, o.id, "The payment window timed out. If money left your phone, contact us with your M-Pesa message.");
  return (await s.get<any>(`orders/${o.id}`))!.value;
}
function friendlyFail(code: number, desc: string) {
  return ({ 1032: "You cancelled the M-Pesa prompt.", 1: "Not enough M-Pesa balance.", 2001: "Wrong M-Pesa PIN entered.", 1037: "The M-Pesa prompt timed out — please try again." } as Record<number, string>)[code] || desc || "The payment didn't go through.";
}

export async function handleStkCallback(s: Store, orderId: string, body: any) {
  const cb = body?.Body?.stkCallback;
  const o = (await s.get<any>(`orders/${orderId}`))?.value;
  if (!cb || !o) return;
  if (o.checkoutRequestId && cb.CheckoutRequestID && o.checkoutRequestId !== cb.CheckoutRequestID) return;
  if (Number(cb.ResultCode) === 0) {
    const meta: Record<string, any> = {};
    for (const i of cb.CallbackMetadata?.Item || []) meta[i.Name] = i.Value;
    if (Number(meta.Amount) < o.total) { await mutate<any>(s, `orders/${o.id}`, (x) => ({ ...x, review: `Callback amount ${meta.Amount} is below ${o.total}` })); return; }
    await confirmPaid(s, o.id, String(meta.MpesaReceiptNumber || "MPESA"));
  } else await failOrder(s, o.id, friendlyFail(Number(cb.ResultCode), cb.ResultDesc));
}

export async function simulateOrder(s: Store, code: string, outcome: string) {
  if (!mp.simulate()) throw new HttpError(404, "Not found.");
  const id = (await s.get<{ id: string }>(`o-code/${normCodeOrder(code)}`))?.value.id;
  if (!id) throw new HttpError(404, "Order not found.");
  if (outcome === "success") await confirmPaid(s, id, `SIM${rid(7)}`);
  else await failOrder(s, id, "Simulated: payment cancelled.");
  return orderView(s, code);
}

/* ============================== scanning ============================== */
export async function scan(s: Store, u: User, raw: string, eventId?: string) {
  const code = normCode(raw);
  const t = code.length === 10 ? (await s.get<any>(`tickets/${code}`))?.value : null;
  if (!t) return { result: "invalid", message: "Not a valid Under The Stars ticket." };
  const ev = (await s.get<EventRec>(`events/${t.eventId}`))?.value;
  if (!ev || !canAccessEvent(u, ev)) return { result: "wrong_event", message: "This ticket is for another organiser's event." };
  const info = { code: fmtCode(t.code), typeName: t.typeName, holder: t.holder, event: ev.title };
  if (eventId && eventId !== t.eventId) return { result: "wrong_event", message: `This ticket is for "${ev.title}".`, ...info };
  const r = await mutate<any>(s, `tickets/${code}`, (cur) => (!cur || cur.status === "used" ? null : { ...cur, status: "used", usedAt: now(), usedBy: u.id, usedByName: u.name }));
  if (!r.changed) return { result: "used", message: `Already scanned${r.value?.usedAt ? " at " + new Date(r.value.usedAt + 3 * 3600_000).toISOString().slice(11, 16) : ""}${r.value?.usedByName ? " by " + r.value.usedByName : ""}.`, usedAt: r.value?.usedAt, ...info };
  await mutate<any>(s, `evstats/${ev.id}`, (c) => ({ scanned: (c?.scanned || 0) + 1 }));
  return { result: "ok", message: "Valid — let them in!", ...info };
}

export async function attendees(s: Store, u: User, eventId: string, offset = 0, limit = 100) {
  const ev = (await s.get<EventRec>(`events/${eventId}`))?.value;
  if (!ev || !canAccessEvent(u, ev)) throw new HttpError(404, "Event not found.");
  const keys = (await s.keys(`tix-ev/${eventId}/`)).slice(offset, offset + limit);
  const rows = await Promise.all(keys.map(async (k) => (await s.get<any>(`tickets/${k.split("/").pop()}`))?.value));
  const orders = new Map<string, any>();
  for (const t of rows) if (t && !orders.has(t.orderId)) orders.set(t.orderId, (await s.get<any>(`orders/${t.orderId}`))?.value);
  return rows.filter(Boolean).map((t) => ({ code: fmtCode(t.code), type: t.typeName, holder: t.holder, phone: orders.get(t.orderId)?.buyer?.phone || "", email: orders.get(t.orderId)?.buyer?.email || "", status: t.status, usedAt: t.usedAt || null }));
}

export async function recentOrders(s: Store, u: User, eventId: string) {
  const ev = (await s.get<EventRec>(`events/${eventId}`))?.value;
  if (!ev || !canAccessEvent(u, ev)) throw new HttpError(404, "Event not found.");
  const keys = (await s.keys(`ord-ev/${eventId}/`)).slice(-60).reverse();
  const rows = await Promise.all(keys.map(async (k) => (await s.get<any>(`orders/${k.split("-").pop()}`))?.value));
  const showMoney = u.role === "owner" || u.role === "organiser";
  return rows.filter(Boolean).map((o) => ({ code: o.code, status: o.status, buyer: o.buyer.name, phone: o.buyer.phone, qty: o.items.reduce((a: number, i: any) => a + i.qty, 0), at: o.createdAt, receipt: o.mpesaReceipt || "", ...(showMoney ? { total: o.total, ...(u.role === "owner" ? { commission: o.commission } : { net: o.net }) } : {}) }));
}

/* ============================== wallets & withdrawals ============================== */
const acctOf = (u: User) => (u.role === "owner" ? "platform" : u.id);
export async function walletView(s: Store, u: User) {
  if (u.role !== "owner" && u.role !== "organiser") throw new HttpError(403, "You don't have a wallet.");
  const acct = acctOf(u);
  const w = await wallet(s, acct);
  const keys = (await s.keys(`ledger/${acct}/`)).slice(-30).reverse();
  const entries = await Promise.all(keys.map(async (k) => ({ ...parseKey(k), note: (await s.get<any>(k))?.value?.note || "" })));
  const wds = await withdrawalsFor(s, u);
  const st = await getSettings(s);
  return { ...w, entries, withdrawals: wds, minWithdraw: st.minWithdraw, payoutsEnabled: st.payoutsEnabled, payoutLive: mp.simulate() || mp.b2cConfigured() };
}
async function withdrawalsFor(s: Store, u: User | null) {
  const keys = u && u.role !== "owner" ? await s.keys(`wdu/${u.id}/`) : u ? await s.keys("withdrawals/") : [];
  const ids = keys.map((k) => k.split("/").pop()!);
  const rows = (await Promise.all(ids.map(async (i) => (await s.get<any>(`withdrawals/${i}`))?.value))).filter(Boolean);
  return rows.sort((a: any, b: any) => b.createdAt - a.createdAt).slice(0, 60);
}
export async function allWithdrawals(s: Store, u: User) { if (u.role !== "owner") throw new HttpError(403, "Not allowed."); return withdrawalsFor(s, u); }

export async function withdraw(s: Store, u: User, body: any) {
  if (u.role !== "owner" && u.role !== "organiser") throw new HttpError(403, "You don't have a wallet.");
  const st = await getSettings(s);
  if (!st.payoutsEnabled && u.role !== "owner") throw new HttpError(503, "Withdrawals are paused. Please contact the site owner.");
  const phone = normalizePhone(body.phone);
  if (!phone) throw bad("Enter the M-Pesa number to send the money to, e.g. 0712 345 678.");
  const amount = Math.floor(Number(body.amount));
  if (!(amount >= Math.max(10, st.minWithdraw))) throw bad(`The minimum withdrawal is KES ${Math.max(10, st.minWithdraw)}.`);
  if (!mp.simulate() && !mp.b2cConfigured()) throw new HttpError(503, "M-Pesa payouts aren't switched on yet.");
  const acct = acctOf(u);
  const wd: any = { id: uid(), acct, userId: u.id, username: u.username, name: u.name, amount, phone, status: "processing", createdAt: now() };
  await withLock(s, acct, async () => {
    if ((await balance(s, acct)) < amount) throw bad("That's more than your wallet balance.");
    await s.put(`withdrawals/${wd.id}`, wd);
    await s.put(`wdu/${u.id}/${wd.id}`, { id: wd.id });
    await ledgerAdd(s, acct, now(), `wd-${wd.id}`, -amount, `Withdrawal to ${phone}`);
  });
  try {
    if (mp.simulate()) return await finishWithdrawal(s, wd.id, true, `SIM${rid(7)}`, "Simulated payout");
    const r = await mp.b2cPay({ phone, amount, withdrawalId: wd.id, remarks: `UTS payout ${u.username}` });
    await mutate<any>(s, `withdrawals/${wd.id}`, (w) => ({ ...w, ...r }));
  } catch (e) {
    await finishWithdrawal(s, wd.id, false, "", (e as Error).message);
    throw e;
  }
  return (await s.get<any>(`withdrawals/${wd.id}`))!.value;
}

export async function finishWithdrawal(s: Store, id: string, success: boolean, receipt: string, note: string) {
  const { value, changed } = await mutate<any>(s, `withdrawals/${id}`, (w) => (!w || w.status === "completed" || w.status === "failed" ? null : { ...w, status: success ? "completed" : "failed", receipt, note, doneAt: now() }));
  if (!changed || !value) return value;
  if (!success) await ledgerAdd(s, value.acct, now(), `rf-${id}`, value.amount, "Withdrawal failed — money returned");
  const usr = await getUser(s, value.userId);
  if (usr?.email) await sendMail(usr.email, `Withdrawal ${success ? "sent" : "failed"}`, withdrawalEmail({ name: usr.name, amount: value.amount, phone: value.phone, status: success ? "sent" : "failed", receipt, note: success ? "" : note }));
  return value;
}
export async function handleB2c(s: Store, id: string, body: any, timedOut: boolean) {
  const w = (await s.get<any>(`withdrawals/${id}`))?.value;
  if (!w) return;
  if (timedOut) { await mutate<any>(s, `withdrawals/${id}`, (x) => (x.status === "processing" ? { ...x, status: "review", note: "Safaricom timed out — check M-Pesa statement, then resolve." } : null)); return; }
  const r = body?.Result;
  if (!r) return;
  if (Number(r.ResultCode) === 0) {
    const params: Record<string, any> = {};
    for (const p of r.ResultParameters?.ResultParameter || []) params[p.Key] = p.Value;
    await finishWithdrawal(s, id, true, String(params.TransactionReceipt || r.TransactionID || ""), "");
  } else await finishWithdrawal(s, id, false, "", String(r.ResultDesc || "M-Pesa could not send the money."));
}
/** Owner settles a withdrawal that Safaricom never answered. */
export async function resolveWithdrawal(s: Store, u: User, id: string, outcome: string, receipt: string) {
  if (u.role !== "owner") throw new HttpError(403, "Only the site owner can do this.");
  const w = (await s.get<any>(`withdrawals/${id}`))?.value;
  if (!w || !["review", "processing"].includes(w.status)) throw bad("This withdrawal is already settled.");
  return finishWithdrawal(s, id, outcome === "paid", cleanText(receipt, 30), "Settled manually by the owner");
}

/* ============================== dashboards ============================== */
export async function dashboard(s: Store, u: User) {
  const events = await staffEvents(s, u);
  const base: any = { role: u.role, events: events.length, ticketsSold: events.reduce((a, e) => a + e.sold, 0), scanned: events.reduce((a, e) => a + e.scanned, 0) };
  if (u.role === "organiser") base.wallet = await wallet(s, u.id);
  if (u.role === "owner") {
    const gross = await wallet(s, "gross");
    base.totalCollected = gross.balance;
    base.wallet = await wallet(s, "platform");
    const settings = await getSettings(s);
    base.defaultBps = settings.defaultBps;
    base.organisers = [];
    for (const o of (await listUsers(s, u)).filter((x: any) => x.role === "organiser")) {
      const w = await wallet(s, o.id);
      base.organisers.push({ id: o.id, name: o.name, username: o.username, commissionBps: o.commissionBps ?? null, ...w });
    }
    const wds = await withdrawalsFor(s, u);
    base.needsReview = wds.filter((w: any) => w.status === "review").length;
  }
  return base;
}

export async function saveSettings(s: Store, body: any) {
  const cur = await getSettings(s);
  const next = { ...cur };
  if (body.defaultBps !== undefined) { const b = Math.round(Number(body.defaultBps)); if (!(b >= 0 && b <= 10000)) throw bad("Rate must be between 0% and 100%."); next.defaultBps = b; }
  if (body.defaultPassword !== undefined) { if (String(body.defaultPassword).length < 6) throw bad("Default password must be at least 6 characters."); next.defaultPassword = String(body.defaultPassword); }
  if (body.minWithdraw !== undefined) next.minWithdraw = Math.max(10, Math.floor(Number(body.minWithdraw) || 10));
  if (body.defaultCrewLimit !== undefined) next.defaultCrewLimit = Math.max(0, Math.min(100, Math.floor(Number(body.defaultCrewLimit) || 0)));
  for (const k of ["payoutsEnabled", "notifySales", "salesOpen"] as const) if (body[k] !== undefined) next[k] = !!body[k];
  await s.put("settings", next);
  return next;
}

export function health() {
  const has = (k: string) => !!process.env[k];
  return {
    siteUrl: siteUrl(),
    paymentsMode: paymentsMode(),
    shortcode: process.env.MPESA_SHORTCODE || "",
    checks: [
      { key: "JWT_SECRET", ok: (process.env.JWT_SECRET || "").length >= 16, why: "Keeps logins secure" },
      { key: "OWNER_PASSWORD", ok: has("OWNER_PASSWORD"), why: "Your owner password (used the first time only)" },
      { key: "OWNER_EMAIL", ok: has("OWNER_EMAIL"), why: "Lets you sign in with your email / Google" },
      { key: "MPESA (buying tickets)", ok: mp.mpesaConfigured(), why: "MPESA_CONSUMER_KEY, MPESA_CONSUMER_SECRET, MPESA_SHORTCODE, MPESA_PASSKEY, MPESA_CALLBACK_SECRET" },
      { key: "MPESA (payouts)", ok: mp.b2cConfigured(), why: "MPESA_INITIATOR_NAME + MPESA_INITIATOR_PASSWORD + MPESA_CERT (or MPESA_SECURITY_CREDENTIAL)" },
      { key: "Email (Resend)", ok: mailConfigured(), why: "RESEND_API_KEY (and EMAIL_FROM)" },
      { key: "Google login", ok: has("GOOGLE_CLIENT_ID"), why: "GOOGLE_CLIENT_ID" },
    ],
    simulate: mp.simulate(),
    callbacks: mp.callbackSecret() ? { stk: `${siteUrl()}/api/mpesa/stk/<secret>/<order>`, b2cResult: `${siteUrl()}/api/mpesa/b2c-result/<secret>/<id>`, note: "These are generated per payment automatically — nothing to paste into Daraja." } : null,
  };
}


/* ============================== images ============================== */
export async function saveImage(s: Store, u: User, b64: string) {
  if (u.role === "scanner") throw new HttpError(403, "Not allowed.");
  const data = String(b64 || "").replace(/^data:[^,]+,/, "");
  if (data.length < 100 || data.length > 1_500_000) throw bad("Image is too big. Please choose a smaller one.");
  const head = Buffer.from(data.slice(0, 24), "base64");
  const type = head[0] === 0xff && head[1] === 0xd8 ? "image/jpeg" : head[0] === 0x89 && head[1] === 0x50 ? "image/png" : head.slice(0, 4).toString() === "RIFF" ? "image/webp" : "";
  if (!type) throw bad("Please upload a JPG, PNG or WebP image.");
  const id = uid() + uid();
  await s.put(`img/${id}`, { type, b64: data, by: u.id, at: now() });
  return { url: `/api/img/${id}` };
}
export async function getImage(s: Store, id: string) {
  const r = (await s.get<{ type: string; b64: string }>(`img/${String(id).replace(/[^a-z0-9]/g, "")}`))?.value;
  if (!r) throw new HttpError(404, "Not found.");
  return { type: r.type, bytes: Buffer.from(r.b64, "base64") };
}
