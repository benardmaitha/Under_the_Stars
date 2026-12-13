/**
 * Storage layer. In production this is Netlify Blobs (built into Netlify — nothing to set up).
 * Every write that matters uses create-if-absent or compare-and-swap (etag) so two requests
 * can never overwrite each other (important for wallets, stock and scans).
 * In tests (UTS_STORE=memory) an in-memory twin with identical behaviour is used.
 */
export type Rec<T = any> = { value: T; etag: string };

export interface Store {
  get<T = any>(key: string): Promise<Rec<T> | null>;
  put(key: string, value: unknown): Promise<void>;
  create(key: string, value: unknown): Promise<boolean>;
  cas(key: string, value: unknown, etag: string): Promise<boolean>;
  del(key: string): Promise<void>;
  keys(prefix: string): Promise<string[]>;
}

class BlobStore implements Store {
  private s: any;
  constructor(s: any) {
    this.s = s;
  }
  async get<T>(key: string) {
    const r = await this.s.getWithMetadata(key, { type: "json", consistency: "strong" });
    if (!r) return null;
    return { value: r.data as T, etag: r.etag as string };
  }
  async put(key: string, value: unknown) {
    await this.s.setJSON(key, value);
  }
  async create(key: string, value: unknown) {
    const r = await this.s.setJSON(key, value, { onlyIfNew: true });
    return !!r.modified;
  }
  async cas(key: string, value: unknown, etag: string) {
    const r = await this.s.setJSON(key, value, { onlyIfMatch: etag });
    return !!r.modified;
  }
  async del(key: string) {
    await this.s.delete(key);
  }
  async keys(prefix: string) {
    const out: string[] = [];
    for await (const page of this.s.list({ prefix, paginate: true })) {
      for (const b of page.blobs) out.push(b.key);
    }
    return out.sort();
  }
}

class MemoryStore implements Store {
  m = new Map<string, { v: string; e: number }>();
  n = 1;
  async get<T>(key: string) {
    const r = this.m.get(key);
    return r ? { value: JSON.parse(r.v) as T, etag: String(r.e) } : null;
  }
  async put(key: string, value: unknown) {
    this.m.set(key, { v: JSON.stringify(value), e: this.n++ });
  }
  async create(key: string, value: unknown) {
    if (this.m.has(key)) return false;
    await this.put(key, value);
    return true;
  }
  async cas(key: string, value: unknown, etag: string) {
    const r = this.m.get(key);
    if (!r || String(r.e) !== etag) return false;
    await this.put(key, value);
    return true;
  }
  async del(key: string) {
    this.m.delete(key);
  }
  async keys(prefix: string) {
    return [...this.m.keys()].filter((k) => k.startsWith(prefix)).sort();
  }
}

let instance: Store | null = null;
export async function db(): Promise<Store> {
  if (instance) return instance;
  if (process.env.UTS_STORE === "memory") {
    instance = new MemoryStore();
  } else {
    const { getStore } = await import("@netlify/blobs");
    instance = new BlobStore(getStore({ name: "uts", consistency: "strong" }));
  }
  return instance;
}
export function __resetForTests() {
  instance = null;
}

/** Read-modify-write with automatic retry if someone else changed the record meanwhile. */
export async function mutate<T>(
  s: Store,
  key: string,
  fn: (current: T | null) => T | null | undefined | Promise<T | null | undefined>,
  tries = 10,
): Promise<{ value: T | null; changed: boolean }> {
  for (let i = 0; i < tries; i++) {
    const cur = await s.get<T>(key);
    const next = await fn(cur ? cur.value : null);
    if (next === undefined || next === null) return { value: cur ? cur.value : null, changed: false };
    const ok = cur ? await s.cas(key, next, cur.etag) : await s.create(key, next);
    if (ok) return { value: next, changed: true };
    await new Promise((r) => setTimeout(r, 15 + Math.random() * 60));
  }
  throw new Error("Busy, please try again");
}
