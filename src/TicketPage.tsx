import { useEffect, useState } from "react";
import { api, ApiError } from "./api";
import { TicketCards, type TicketRow } from "./TicketCards";

type OrderView = { code: string; status: string; failReason: string; total: number; buyerName: string; event: any; tickets: TicketRow[] };

export default function TicketPage() {
  const code = decodeURIComponent(location.pathname.split("/")[2] || "");
  const [o, setO] = useState<OrderView | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    let stop = false;
    const load = async () => {
      try {
        const r = await api<OrderView>(`/orders/${code}`);
        if (stop) return;
        setO(r);
        if (r.status === "pending") setTimeout(load, 3000);
      } catch (e) {
        if (!stop) setErr(e instanceof ApiError ? e.message : "Couldn't load your tickets.");
      }
    };
    load();
    return () => { stop = true; };
  }, [code]);

  return (
    <div className="tp-page">
      <a className="tp-home" href="/">← underthestars.co.ke</a>
      <div className="tp-wrap">
        {err && <p className="co-err">{err}</p>}
        {!o && !err && <div className="co-spinner" />}
        {o?.status === "pending" && (<div className="co-state"><div className="co-spinner" /><h2 className="co-title">Waiting for payment…</h2><p className="co-sub">Enter your M-Pesa PIN on your phone. This page updates itself.</p></div>)}
        {o?.status === "failed" && (<div className="co-state"><h2 className="co-title">Payment didn't go through</h2><p className="co-sub">{o.failReason}</p><a className="co-pay" href="/">Back to the site</a></div>)}
        {o?.status === "paid" && (
          <>
            <p className="co-kicker">Your tickets ✦</p>
            <h1 className="co-title">{o.buyerName}</h1>
            <p className="co-sub">Screenshot this page or keep the link — each QR code works once at the gate.</p>
            <TicketCards tickets={o.tickets} event={o.event} buyer={o.buyerName} />
          </>
        )}
      </div>
    </div>
  );
}
