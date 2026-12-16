import { useSyncExternalStore } from "react";
import { api } from "./api";

export type PubType = { id: string; name: string; price: number; description: string; maxPerOrder: number; remaining: number };
export type PubEvent = {
  id: string; title: string; tagline: string; dateText: string; startsAt: string; endsAt: string; day: number | null; month: string; weekday: string;
  timeText: string; venue: string; city: string; description: string; image: string; gallery: string[]; fontStyle: string; types: PubType[];
};
export const FONTS: Record<string, { label: string; family: string; spacing: string; lh: string }> = {
  classic: { label: "Classic bold", family: '"Archivo Black", sans-serif', spacing: "-0.06em", lh: "0.86" },
  marker: { label: "Hand-marker", family: '"Permanent Marker", cursive', spacing: "0", lh: "1" },
  elegant: { label: "Elegant serif", family: '"Playfair Display", serif', spacing: "-0.02em", lh: "0.95" },
  tall: { label: "Tall & sharp", family: '"Bebas Neue", sans-serif', spacing: "0.01em", lh: "0.88" },
  retro: { label: "Retro round", family: '"Righteous", sans-serif', spacing: "-0.01em", lh: "0.95" },
};
type State = { loaded: boolean; events: PubEvent[]; payments: "off" | "mpesa" | "simulate"; open: boolean; eventId: string | null };

let state: State = { loaded: false, events: [], payments: "off", open: false, eventId: null };
const subs = new Set<() => void>();
const set = (p: Partial<State>) => {
  state = { ...state, ...p };
  subs.forEach((f) => f());
};

export async function loadTickets() {
  try {
    const r = await api<{ events: PubEvent[]; payments: State["payments"] }>("/events");
    set({ loaded: true, events: r.events, payments: r.payments });
  } catch {
    set({ loaded: true, events: [], payments: "off" }); // site keeps working with the old external ticket link
  }
}
export const openCheckout = (eventId?: string) => set({ open: true, eventId: eventId || null });
export const closeCheckout = () => {
  set({ open: false });
  loadTickets();
};
export function useTickets() {
  const s = useSyncExternalStore(
    (f) => (subs.add(f), () => subs.delete(f)),
    () => state,
  );
  return { ...s, live: s.loaded && s.events.length > 0 && s.payments !== "off" };
}

/* remember this device's orders so buyers can find their tickets again */
const KEY = "uts_orders";
export const savedOrders = (): string[] => {
  try { return JSON.parse(localStorage.getItem(KEY) || "[]"); } catch { return []; }
};
export const saveOrder = (code: string) => {
  try { localStorage.setItem(KEY, JSON.stringify([code, ...savedOrders().filter((c) => c !== code)].slice(0, 10))); } catch { /* private mode */ }
};
