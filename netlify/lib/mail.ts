/** Email through Resend (https://resend.com). If RESEND_API_KEY is missing, emails are skipped quietly. */
import { siteUrl, kes } from "./util.ts";

export const mailConfigured = () => !!process.env.RESEND_API_KEY;

export async function sendMail(to: string, subject: string, html: string) {
  if (!process.env.RESEND_API_KEY || !to) return false;
  try {
    const r = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: process.env.EMAIL_FROM || "Under The Stars <tickets@underthestars.co.ke>",
        to: [to],
        subject,
        html,
        reply_to: process.env.EMAIL_REPLY_TO || "hello@underthestars.co.ke",
      }),
    });
    return r.ok;
  } catch {
    return false;
  }
}

const esc = (s: string) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));
const shell = (inner: string) => `<div style="background:#0f1a26;padding:24px 12px;font-family:Arial,Helvetica,sans-serif"><div style="max-width:560px;margin:auto;background:#fffaf0;border-radius:16px;overflow:hidden;border:2px solid #f0b13c"><div style="background:#15202b;color:#f0b13c;padding:18px 22px;font-weight:800;letter-spacing:2px">✦ UNDER THE STARS</div><div style="padding:22px;color:#15202b;line-height:1.5">${inner}</div><div style="padding:14px 22px;background:#efe3cc;color:#555;font-size:12px">Under The Stars · Nairobi · Kilifi · Kenya</div></div></div>`;

export function ticketEmail(o: { name: string; eventTitle: string; when: string; venue: string; orderCode: string; total: number; codes: { code: string; label: string; typeName: string }[]; receipt?: string }) {
  const rows = o.codes
    .map(
      (t) => `<div style="border:1.5px dashed #15202b;border-radius:12px;padding:12px;margin:12px 0;text-align:center"><div style="font-weight:700">${esc(t.typeName)}</div><img src="${siteUrl()}/api/qr/${t.code}.png" width="190" height="190" alt="QR ${esc(t.label)}" style="display:block;margin:8px auto"/><div style="font-family:monospace;font-size:16px;letter-spacing:1px">${esc(t.label)}</div></div>`,
    )
    .join("");
  return shell(`<h2 style="margin:0 0 6px">You're in, ${esc(o.name.split(" ")[0] || "friend")}! 🎟️</h2><p style="margin:0 0 12px"><b>${esc(o.eventTitle)}</b><br/>${esc(o.when)} · ${esc(o.venue)}</p>${rows}<p>Show the QR code at the gate (screenshot it or open it online):</p><p><a href="${siteUrl()}/ticket/${o.orderCode}" style="background:#c4441a;color:#fff;padding:12px 18px;border-radius:999px;text-decoration:none;font-weight:700;display:inline-block">Open my tickets</a></p><p style="font-size:13px;color:#555">Paid ${kes(o.total)}${o.receipt ? ` · M-Pesa ${esc(o.receipt)}` : ""}. Each code works once.</p>`);
}
export const saleEmail = (o: { event: string; qty: number; total: number; net: number; buyer: string }) =>
  shell(`<h3 style="margin:0 0 8px">New ticket sale 🎉</h3><p><b>${esc(o.event)}</b><br/>${o.qty} ticket(s) · ${kes(o.total)} paid by ${esc(o.buyer)}<br/>Added to your wallet: <b>${kes(o.net)}</b></p>`);
export const withdrawalEmail = (o: { name: string; amount: number; phone: string; status: string; receipt?: string; note?: string }) =>
  shell(`<h3 style="margin:0 0 8px">Withdrawal ${esc(o.status)}</h3><p>Hi ${esc(o.name)},<br/>${kes(o.amount)} to ${esc(o.phone)} — <b>${esc(o.status)}</b>${o.receipt ? `<br/>M-Pesa ref: ${esc(o.receipt)}` : ""}${o.note ? `<br/>${esc(o.note)}` : ""}</p>`);
