// Runs every 5 minutes: asks Safaricom about payments whose callback never arrived and finishes any half-completed orders.
import * as core from "../lib/core.ts";
import { db } from "../lib/store.ts";

export default async () => {
  const s = await db();
  const keys = (await s.keys("ord-ev/")).slice(-300);
  for (const k of keys) {
    const id = k.split("-").pop()!;
    const o = (await s.get<any>(`orders/${id}`))?.value;
    if (o && ((o.status === "pending" && Date.now() - o.createdAt < 30 * 60_000) || (o.status === "paid" && !o.fulfilled))) {
      try { await core.reconcile(s, o); } catch (e) { console.error("reconcile", id, e); }
    }
  }
};
export const config = { schedule: "*/5 * * * *" };
