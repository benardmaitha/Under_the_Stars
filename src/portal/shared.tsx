import { createContext, useContext } from "react";
import { api } from "../api";

export type Role = "owner" | "organiser" | "coorganiser" | "scanner";
export type Me = { id: string; username: string; name: string; email: string; role: Role; parentId: string | null; mustChange: boolean };
export type Call = <T = any>(path: string, opts?: { method?: string; body?: unknown }) => Promise<T>;
export const Ctx = createContext<{ me: Me; call: Call; toast: (m: string, bad?: boolean) => void; logout: () => void }>(null as any);
export const useP = () => useContext(Ctx);

export const TOKEN_KEY = "uts_portal_token";
export const makeCall = (token: string | null, onAuthFail: () => void): Call => async (path, opts = {}) => {
  try {
    return await api(path, { ...opts, token });
  } catch (e: any) {
    if (e?.status === 401 && token) onAuthFail();
    throw e;
  }
};
export const bpsToPct = (b: number | null | undefined) => (b === null || b === undefined ? "" : String(+(b / 100).toFixed(2)));
export const pctToBps = (p: string) => Math.round(Number(p) * 100);
export const fmtTime = (ms: number) => new Date(ms).toLocaleString("en-KE", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
export function copy(text: string) {
  try { navigator.clipboard.writeText(text); } catch { /* ignore */ }
}
export function downloadCsv(name: string, rows: Record<string, any>[]) {
  if (!rows.length) return;
  const keys = Object.keys(rows[0]);
  const esc = (v: any) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const csv = [keys.join(","), ...rows.map((r) => keys.map((k) => esc(r[k])).join(","))].join("\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
  a.download = name;
  a.click();
}
