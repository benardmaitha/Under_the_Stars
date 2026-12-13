import { useEffect, useMemo, useRef, useState } from "react";
import { api, ApiError, kes } from "./api";
import { closeCheckout, saveOrder, useTickets, type PubEvent } from "./tickets";
import { TicketCards, type TicketRow } from "./TicketCards";

type OrderView = {
  code: string; status: "pending" | "paid" | "failed" | "expired"; failReason: string; total: number; buyerName: string; receipt: string;
  simulate: boolean; event: { title: string; dateText: string; venue: string; city: string; image: string } | null; tickets: TicketRow[];
};

export default function Checkout() {
  const { open, events, eventId, payments } = useTickets();
  const [evId, setEvId] = useState<string>("");
  const [qty, setQty] = useState<Record<string, number>>({});
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [order, setOrder] = useState<OrderView | null>(null);
  const timer = useRef<number | null>(null);

  const ev: PubEvent | undefined = useMemo(() => events.find((e) => e.id === (evId || eventId || events[0]?.id)) || events[0], [events, evId, eventId]);

  useEffect(() => {
    if (open) {
      document.body.style.overflow = "hidden";
      setErr("");
    } else {
      document.body.style.overflow = "";
      setOrder(null);
      setQty({});
      setEvId("");
    }
    return () => {
      document.body.style.overflow = "";
    };
  }, [open]);

  // watch the payment until it is paid / failed
  useEffect(() => {
    if (!order || order.status !== "pending") return;
    let stop = false;
    const tick = async () => {
      try {
        const o = await api<OrderView>(`/orders/${order.code}`);
        if (!stop) setOrder(o);
        if (!stop && o.status === "pending") timer.current = window.setTimeout(tick, 3000);
      } catch {
        if (!stop) timer.current = window.setTimeout(tick, 5000);
      }
    };
    timer.current = window.setTimeout(tick, 3000);
    return () => {
      stop = true;
      if (timer.current) clearTimeout(timer.current);
    };
  }, [order?.code, order?.status]);

  if (!open || !ev) return null;

  const lines = ev.types.map((t) => ({ t, q: qty[t.id] || 0 }));
  const total = lines.reduce((a, l) => a + l.t.price * l.q, 0);
  const count = lines.reduce((a, l) => a + l.q, 0);
  const step = (id: string, d: number, max: number) => setQty((q) => ({ ...q, [id]: Math.max(0, Math.min(max, (q[id] || 0) + d)) }));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr("");
    if (!count) return setErr("Pick at least one ticket.");
    setBusy(true);
    try {
      const o = await api<OrderView>("/orders", {
        body: { eventId: ev.id, items: lines.filter((l) => l.q).map((l) => ({ typeId: l.t.id, qty: l.q })), name, phone, email },
      });
      saveOrder(o.code);
      setOrder(o);
    } catch (x) {
      setErr(x instanceof ApiError ? x.message : "Something went wrong.");
    } finally {
      setBusy(false);
    }
  };

  const simulate = async (outcome: "success" | "fail") => {
    if (!order) return;
    setOrder(await api<OrderView>(`/orders/${order.code}/simulate`, { body: { outcome } }));
  };
  const retry = () => { setOrder(null); setErr(""); };

  return (
    <div className="co-wrap" role="dialog" aria-modal="true" aria-label="Buy tickets">
      <div className="co-panel">
        <button className="co-close" onClick={closeCheckout} aria-label="Close">
          Close ×
        </button>

        {/* ---------- 1. choose + details ---------- */}
        {!order && (
          <form onSubmit={submit}>
            <p className="co-kicker">Tickets · pay with M-Pesa</p>
            {events.length > 1 ? (
              <select className="co-input" value={ev.id} onChange={(e) => { setEvId(e.target.value); setQty({}); }}>
                {events.map((e) => (<option key={e.id} value={e.id}>{e.title}</option>))}
              </select>
            ) : (
              <h2 className="co-title">{ev.title}</h2>
            )}
            <p className="co-sub">{ev.dateText} · {ev.venue}, {ev.city}</p>

            <div className="co-types">
              {lines.map(({ t, q }) => {
                const max = Math.min(t.maxPerOrder, t.remaining);
                return (
                  <div className="co-type" key={t.id}>
                    <div>
                      <b>{t.name}</b>
                      <small>{t.description || (t.remaining <= 10 && t.remaining > 0 ? `Only ${t.remaining} left` : "")}</small>
                      <span>{t.price === 0 ? "Free" : kes(t.price)}</span>
                    </div>
                    {t.remaining > 0 ? (
                      <div className="co-step">
                        <button type="button" onClick={() => step(t.id, -1, max)} disabled={!q} aria-label={`Fewer ${t.name}`}>−</button>
                        <output>{q}</output>
                        <button type="button" onClick={() => step(t.id, 1, max)} disabled={q >= max} aria-label={`More ${t.name}`}>+</button>
                      </div>
                    ) : (
                      <em className="co-soldout">Sold out</em>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="co-fields">
              <label>Your name<input className="co-input" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" required minLength={2} placeholder="e.g. Amina Wanjiru" /></label>
              <label>M-Pesa number<input className="co-input" value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" autoComplete="tel" required placeholder="0712 345 678" /></label>
              <label>Email <small>(we'll send your tickets here)</small><input className="co-input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" placeholder="you@email.com" /></label>
            </div>

            {err && <p className="co-err" role="alert">{err}</p>}
            <button className="co-pay" disabled={busy || !count}>
              {busy ? "Sending M-Pesa prompt…" : total === 0 && count ? "Get free tickets" : `Pay ${kes(total)} with M-Pesa`}
            </button>
            <p className="co-note">You'll get an M-Pesa prompt on your phone — just enter your PIN. Tickets arrive instantly on this screen{email ? " and by email" : ""}.</p>
          </form>
        )}

        {/* ---------- 2. waiting for the PIN ---------- */}
        {order && order.status === "pending" && (
          <div className="co-state">
            <div className="co-spinner" />
            <h2 className="co-title">Check your phone</h2>
            <p className="co-sub">Enter your M-Pesa PIN to pay <b>{kes(order.total)}</b>. This page updates by itself the moment it goes through.</p>
            <p className="co-note">No prompt? Make sure your phone is on and has signal. Don't close this page.</p>
            {order.simulate && payments === "simulate" && (
              <div className="co-sim">
                <b>Test mode</b>
                <button onClick={() => simulate("success")}>Simulate payment ✓</button>
                <button onClick={() => simulate("fail")}>Simulate cancel ✕</button>
              </div>
            )}
          </div>
        )}

        {/* ---------- 3. paid ---------- */}
        {order && order.status === "paid" && (
          <div className="co-done">
            <p className="co-kicker">You're in ✦</p>
            <h2 className="co-title">See you under the stars, {order.buyerName.split(" ")[0]}!</h2>
            <p className="co-sub">
              {order.receipt && order.receipt !== "FREE" ? `M-Pesa ref ${order.receipt}. ` : ""}Show these QR codes at the gate{email ? " — a copy is on its way to your email" : ""}.
            </p>
            <TicketCards tickets={order.tickets} event={order.event} buyer={order.buyerName} />
            <a className="co-pay" href={`/ticket/${order.code}`}>Open ticket page (save / screenshot)</a>
          </div>
        )}

        {/* ---------- 4. not paid ---------- */}
        {order && (order.status === "failed" || order.status === "expired") && (
          <div className="co-state">
            <h2 className="co-title">Payment didn't go through</h2>
            <p className="co-sub">{order.failReason || "The payment wasn't completed."}</p>
            <p className="co-note">You haven't been charged unless you got an M-Pesa confirmation message. If you did, contact us on Instagram with that message and we'll sort it out.</p>
            <button className="co-pay" onClick={retry}>Try again</button>
          </div>
        )}
      </div>
    </div>
  );
}
