import QRCode from "qrcode";
import * as core from "../lib/core.ts";
import { db } from "../lib/store.ts";
import { callbackSecret, mpesaConfigured } from "../lib/mpesa.ts";
import { HttpError, bad, normCode, verifyToken } from "../lib/util.ts";

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

async function body(req: Request): Promise<any> {
  try { return await req.json(); } catch { return {}; }
}

async function auth(req: Request, s: any, roles?: core.Role[]) {
  const h = req.headers.get("authorization") || "";
  const p = verifyToken(h.replace(/^Bearer\s+/i, ""));
  const u = p ? await core.getUser(s, p.sub) : null;
  if (!u || u.disabled) throw new HttpError(401, "Please log in again.");
  if (roles && !roles.includes(u.role)) throw new HttpError(403, "You don't have access to that.");
  return u;
}

export default async (req: Request) => {
  const url = new URL(req.url);
  const path = url.pathname.replace(/^\/(\.netlify\/functions\/api|api)/, "").replace(/\/+$/, "") || "/";
  const seg = path.split("/").filter(Boolean);
  const m = req.method;
  try {
    const s = await db();

    /* ---------- Safaricom callbacks (always answer 200 so Safaricom stops retrying) ---------- */
    if (m === "POST" && seg[0] === "mpesa") {
      const ok = callbackSecret() && seg[2] === callbackSecret();
      const ack = json({ ResultCode: 0, ResultDesc: "Accepted" });
      if (!ok) return ack;
      const b = await body(req);
      try {
        if (seg[1] === "stk") await core.handleStkCallback(s, seg[3], b);
        else if (seg[1] === "b2c-result") await core.handleB2c(s, seg[3], b, false);
        else if (seg[1] === "b2c-timeout") await core.handleB2c(s, seg[3], b, true);
      } catch (e) { console.error("callback error", e); }
      return ack;
    }

    /* ---------- public ---------- */
    if (m === "GET" && path === "/config") {
      await core.ensureSeed(s);
      const settings = await core.getSettings(s);
      return json({ googleClientId: process.env.GOOGLE_CLIENT_ID || "", payments: core.paymentsMode(), salesOpen: settings.salesOpen });
    }
    if (m === "GET" && path === "/events") return json({ events: await core.publicEvents(s), payments: core.paymentsMode() });
    if (m === "POST" && path === "/orders") return json(await core.createOrder(s, await body(req)));
    if (m === "GET" && seg[0] === "orders" && seg[1] && !seg[2]) return json(await core.orderView(s, seg[1], true));
    if (m === "POST" && seg[0] === "orders" && seg[2] === "simulate") return json(await core.simulateOrder(s, seg[1], (await body(req)).outcome));
    if (m === "GET" && seg[0] === "qr" && seg[1]) {
      const code = normCode(seg[1].replace(/\.png$/i, ""));
      if (code.length !== 10) throw bad("Bad code");
      const png = await QRCode.toBuffer(code, { margin: 1, width: 360, errorCorrectionLevel: "M" });
      return new Response(new Uint8Array(png), { headers: { "content-type": "image/png", "cache-control": "public, max-age=31536000, immutable" } });
    }

    if (m === "GET" && seg[0] === "img" && seg[1]) {
      const img = await core.getImage(s, seg[1]);
      return new Response(new Uint8Array(img.bytes), { headers: { "content-type": img.type, "cache-control": "public, max-age=31536000, immutable" } });
    }

    /* ---------- auth ---------- */
    if (m === "POST" && path === "/auth/login") { const b = await body(req); return json(await core.login(s, String(b.username || ""), String(b.password || ""), b.team ? String(b.team) : undefined)); }
    if (m === "POST" && path === "/auth/google") return json(await core.googleLogin(s, String((await body(req)).credential || "")));
    if (m === "GET" && path === "/me") return json({ user: core.pub(await auth(req, s)) });
    if (m === "POST" && path === "/auth/change-password") { const u = await auth(req, s); const b = await body(req); await core.changePassword(s, u, String(b.current || ""), String(b.next || "")); return json({ ok: true }); }

    /* ---------- staff ---------- */
    if (m === "GET" && path === "/dashboard") return json(await core.dashboard(s, await auth(req, s)));
    if (m === "GET" && path === "/admin/events") return json({ events: await core.staffEvents(s, await auth(req, s)) });
    if (m === "POST" && path === "/admin/events") return json(await core.saveEvent(s, await auth(req, s), await body(req)));
    if (seg[0] === "admin" && seg[1] === "events" && seg[2]) {
      const u = await auth(req, s);
      if (m === "PUT") return json(await core.saveEvent(s, u, await body(req), seg[2]));
      if (m === "DELETE") return json(await core.deleteEvent(s, u, seg[2]));
      if (m === "GET" && seg[3] === "attendees") return json({ rows: await core.attendees(s, u, seg[2], Number(url.searchParams.get("offset") || 0), Math.min(200, Number(url.searchParams.get("limit") || 100))) });
      if (m === "GET" && seg[3] === "orders") return json({ rows: await core.recentOrders(s, u, seg[2]) });
    }
    if (m === "POST" && path === "/admin/upload") return json(await core.saveImage(s, await auth(req, s), String((await body(req)).data || "")));
    if (m === "POST" && path === "/scan") { const u = await auth(req, s); const b = await body(req); return json(await core.scan(s, u, String(b.code || ""), b.eventId ? String(b.eventId) : undefined)); }

    // team / users (owner manages everyone, organisers manage their own crew)
    if (path === "/admin/users" || seg[0] === "admin" && seg[1] === "users") {
      const u = await auth(req, s, ["owner", "organiser"]);
      if (m === "GET" && path === "/admin/users") return json({ users: await core.listUsers(s, u) });
      if (m === "POST" && path === "/admin/users") return json(await core.saveUser(s, u, await body(req)));
      if (m === "PUT" && seg[2] && !seg[3]) return json(await core.saveUser(s, u, await body(req), seg[2]));
      if (m === "POST" && seg[3] === "reset-default") return json(await core.resetToDefault(s, u, seg[2]));
      if (m === "DELETE" && seg[2]) return json(await core.deleteUser(s, u, seg[2]));
    }

    // money
    if (m === "GET" && path === "/wallet") return json(await core.walletView(s, await auth(req, s, ["owner", "organiser"])));
    if (m === "POST" && path === "/wallet/withdraw") return json(await core.withdraw(s, await auth(req, s, ["owner", "organiser"]), await body(req)));

    // owner only
    if (seg[0] === "admin" && ["settings", "withdrawals", "health"].includes(seg[1])) {
      const u = await auth(req, s, ["owner"]);
      if (path === "/admin/settings" && m === "GET") return json(await core.getSettings(s));
      if (path === "/admin/settings" && m === "PUT") return json(await core.saveSettings(s, await body(req)));
      if (path === "/admin/withdrawals" && m === "GET") return json({ rows: await core.allWithdrawals(s, u) });
      if (seg[1] === "withdrawals" && seg[3] === "resolve" && m === "POST") { const b = await body(req); return json(await core.resolveWithdrawal(s, u, seg[2], String(b.outcome), String(b.receipt || ""))); }
      if (path === "/admin/health" && m === "GET") return json(core.health());
    }

    return json({ error: "Not found" }, 404);
  } catch (e: any) {
    if (e instanceof HttpError) return json({ error: e.message }, e.status);
    console.error("api error", m, path, e?.stack || e);
    // Staff-facing detail so a real fault can be diagnosed from the screen (no secrets are ever in these messages)
    return json({ error: `Something went wrong on our side. Technical detail: ${String(e?.message || e).slice(0, 220)}` }, 500);
  }
};
