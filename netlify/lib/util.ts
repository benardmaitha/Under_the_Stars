import { createHmac, randomBytes, scrypt as _scrypt, timingSafeEqual } from "node:crypto";

export class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}
export const bad = (m: string) => new HttpError(400, m);

const ALPHA = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export function rid(len = 10): string {
  const b = randomBytes(len);
  let s = "";
  for (let i = 0; i < len; i++) s += ALPHA[b[i] % ALPHA.length];
  return s;
}
export const uid = () => rid(12).toLowerCase();
export const now = () => Date.now();

/* ---- passwords ---- */
function scrypt(pw: string, salt: Buffer): Promise<Buffer> {
  return new Promise((res, rej) => _scrypt(pw, salt, 32, (e, k) => (e ? rej(e) : res(k as Buffer))));
}
export async function hashPassword(pw: string) {
  const salt = randomBytes(16);
  const k = await scrypt(pw, salt);
  return `s1$${salt.toString("hex")}$${k.toString("hex")}`;
}
export async function verifyPassword(pw: string, stored: string) {
  const [v, saltHex, keyHex] = (stored || "").split("$");
  if (v !== "s1" || !saltHex || !keyHex) return false;
  const k = await scrypt(pw, Buffer.from(saltHex, "hex"));
  const want = Buffer.from(keyHex, "hex");
  return k.length === want.length && timingSafeEqual(k, want);
}

/* ---- session tokens (HS256 JWT) ---- */
const b64u = (b: Buffer | string) => Buffer.from(b).toString("base64url");
function secret() {
  const s = process.env.JWT_SECRET || "";
  if (s.length < 16) throw new HttpError(503, "Server not configured: set JWT_SECRET (16+ characters) in Netlify environment variables.");
  return s;
}
export function signToken(payload: Record<string, unknown>, ttlSec = 60 * 60 * 12) {
  const h = b64u(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const p = b64u(JSON.stringify({ ...payload, exp: Math.floor(Date.now() / 1000) + ttlSec }));
  const sig = createHmac("sha256", secret()).update(`${h}.${p}`).digest("base64url");
  return `${h}.${p}.${sig}`;
}
export function verifyToken(token: string): any | null {
  const parts = (token || "").split(".");
  if (parts.length !== 3) return null;
  const sig = createHmac("sha256", secret()).update(`${parts[0]}.${parts[1]}`).digest();
  const given = Buffer.from(parts[2], "base64url");
  if (sig.length !== given.length || !timingSafeEqual(sig, given)) return null;
  try {
    const p = JSON.parse(Buffer.from(parts[1], "base64url").toString());
    return p.exp && p.exp > Date.now() / 1000 ? p : null;
  } catch {
    return null;
  }
}

/* ---- misc ---- */
/** 0712345678 / 0112345678 / +254712345678 / 712345678 -> 254712345678 ; null if not a Kenyan mobile */
export function normalizePhone(input: string): string | null {
  let d = String(input || "").replace(/\D/g, "");
  if (d.startsWith("254")) d = d.slice(3);
  else if (d.startsWith("0")) d = d.slice(1);
  return /^[17]\d{8}$/.test(d) ? `254${d}` : null;
}
export const normCode = (c: string) => String(c || "").toUpperCase().replace(/[^A-Z0-9]/g, "").replace(/^UTS/, "");
export const fmtCode = (c: string) => `UTS-${c.slice(0, 5)}-${c.slice(5)}`;
export const cleanText = (s: unknown, max = 200) => String(s ?? "").replace(/[\u0000-\u001f<>]/g, " ").trim().slice(0, max);
export const isEmail = (s: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);
export const siteUrl = () => (process.env.SITE_URL || "https://underthestars.co.ke").replace(/\/$/, "");
export const kes = (n: number) => `KES ${Math.round(n).toLocaleString("en-KE")}`;
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
