export class ApiError extends Error {
  status: number;
  constructor(message: string, status = 0) {
    super(message);
    this.status = status;
  }
}

export async function api<T = any>(
  path: string,
  opts: { method?: string; body?: unknown; token?: string | null } = {},
): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method: opts.method || (opts.body ? "POST" : "GET"),
      headers: {
        ...(opts.body ? { "Content-Type": "application/json" } : {}),
        ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}),
      },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    });
  } catch {
    throw new ApiError("No internet connection. Please check your network and try again.");
  }
  let data: any = null;
  try {
    data = await res.json();
  } catch {
    throw new ApiError("The ticket service isn't reachable right now. Please try again shortly.", res.status);
  }
  if (!res.ok) throw new ApiError(data?.error || "Something went wrong.", res.status);
  return data as T;
}

export const kes = (n: number) => `KES ${Math.round(n).toLocaleString("en-KE")}`;
