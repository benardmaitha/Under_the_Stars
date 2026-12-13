/** Safaricom Daraja: STK Push (buyers pay), STK Query (reconcile), B2C (payouts to phones). */
import { constants, publicEncrypt } from "node:crypto";
import { HttpError, siteUrl } from "./util.ts";

const env = (k: string) => (process.env[k] || "").trim();
export const simulate = () => env("MPESA_SIMULATE") === "true";
export const mpesaConfigured = () =>
  !!(env("MPESA_CONSUMER_KEY") && env("MPESA_CONSUMER_SECRET") && env("MPESA_SHORTCODE") && env("MPESA_PASSKEY") && env("MPESA_CALLBACK_SECRET"));
export const b2cConfigured = () =>
  !!(env("MPESA_CONSUMER_KEY") && env("MPESA_SHORTCODE") && env("MPESA_INITIATOR_NAME") && (env("MPESA_SECURITY_CREDENTIAL") || (env("MPESA_INITIATOR_PASSWORD") && env("MPESA_CERT"))));
export const callbackSecret = () => env("MPESA_CALLBACK_SECRET");
const base = () => (env("MPESA_ENV") === "sandbox" ? "https://sandbox.safaricom.co.ke" : "https://api.safaricom.co.ke");

let tokenCache: { t: string; exp: number } | null = null;
async function token() {
  if (tokenCache && tokenCache.exp > Date.now() + 30_000) return tokenCache.t;
  const auth = Buffer.from(`${env("MPESA_CONSUMER_KEY")}:${env("MPESA_CONSUMER_SECRET")}`).toString("base64");
  const r = await fetch(`${base()}/oauth/v1/generate?grant_type=client_credentials`, { headers: { Authorization: `Basic ${auth}` } });
  if (!r.ok) throw new HttpError(502, "M-Pesa login failed — check MPESA_CONSUMER_KEY / MPESA_CONSUMER_SECRET and MPESA_ENV.");
  const j: any = await r.json();
  tokenCache = { t: j.access_token, exp: Date.now() + (Number(j.expires_in) || 3000) * 1000 };
  return tokenCache.t;
}
async function call(path: string, body: unknown) {
  const r = await fetch(`${base()}${path}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${await token()}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  let j: any = {};
  try {
    j = await r.json();
  } catch {}
  return { ok: r.ok, j };
}

function stamp() {
  // Daraja wants Nairobi-agnostic digits; any consistent clock works.
  const d = new Date(Date.now() + 3 * 3600_000);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}`;
}
const stkPassword = (ts: string) => Buffer.from(`${env("MPESA_SHORTCODE")}${env("MPESA_PASSKEY")}${ts}`).toString("base64");

export async function stkPush(o: { phone: string; amount: number; orderId: string; ref: string }) {
  const ts = stamp();
  const { j } = await call("/mpesa/stkpush/v1/processrequest", {
    BusinessShortCode: env("MPESA_SHORTCODE"),
    Password: stkPassword(ts),
    Timestamp: ts,
    TransactionType: env("MPESA_TXN_TYPE") || "CustomerPayBillOnline",
    Amount: Math.round(o.amount),
    PartyA: o.phone,
    PartyB: env("MPESA_PARTY_B") || env("MPESA_SHORTCODE"),
    PhoneNumber: o.phone,
    CallBackURL: `${siteUrl()}/api/mpesa/stk/${callbackSecret()}/${o.orderId}`,
    AccountReference: o.ref.slice(0, 12),
    TransactionDesc: "UTS tickets",
  });
  if (String(j.ResponseCode) !== "0") {
    throw new HttpError(502, j.errorMessage || j.ResponseDescription || "M-Pesa could not start the payment. Please try again.");
  }
  return { checkoutRequestId: String(j.CheckoutRequestID), merchantRequestId: String(j.MerchantRequestID) };
}

/** returns null while still processing; otherwise {success, code, desc} */
export async function stkQuery(checkoutRequestId: string) {
  const ts = stamp();
  const { j } = await call("/mpesa/stkpushquery/v1/query", {
    BusinessShortCode: env("MPESA_SHORTCODE"),
    Password: stkPassword(ts),
    Timestamp: ts,
    CheckoutRequestID: checkoutRequestId,
  });
  if (j.ResultCode === undefined || j.ResultCode === null || j.ResultCode === "") return null; // "being processed"
  const code = Number(j.ResultCode);
  return { success: code === 0, code, desc: String(j.ResultDesc || "") };
}

function securityCredential() {
  if (env("MPESA_SECURITY_CREDENTIAL")) return env("MPESA_SECURITY_CREDENTIAL");
  const cert = env("MPESA_CERT").replace(/\\n/g, "\n");
  return publicEncrypt({ key: cert, padding: constants.RSA_PKCS1_PADDING }, Buffer.from(env("MPESA_INITIATOR_PASSWORD"))).toString("base64");
}

export async function b2cPay(o: { phone: string; amount: number; withdrawalId: string; remarks: string }) {
  const { j } = await call("/mpesa/b2c/v1/paymentrequest", {
    InitiatorName: env("MPESA_INITIATOR_NAME"),
    SecurityCredential: securityCredential(),
    CommandID: "BusinessPayment",
    Amount: Math.round(o.amount),
    PartyA: env("MPESA_SHORTCODE"),
    PartyB: o.phone,
    Remarks: o.remarks.slice(0, 100),
    QueueTimeOutURL: `${siteUrl()}/api/mpesa/b2c-timeout/${callbackSecret()}/${o.withdrawalId}`,
    ResultURL: `${siteUrl()}/api/mpesa/b2c-result/${callbackSecret()}/${o.withdrawalId}`,
    Occasion: "UTS payout",
  });
  if (String(j.ResponseCode) !== "0") {
    throw new HttpError(502, j.errorMessage || j.ResponseDescription || "M-Pesa rejected the payout request.");
  }
  return { conversationId: String(j.ConversationID || ""), originatorId: String(j.OriginatorConversationID || "") };
}
