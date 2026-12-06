import type { Paginated } from "../types";

/** Mirrors a DRF error response. `fields` maps field names to i18n keys/messages. */
export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public fields?: Record<string, string>,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export const isConflict = (e: unknown): e is ApiError => e instanceof ApiError && e.status === 409;

export interface ListParams {
  page?: number;
  page_size?: number;
  search?: string;
  ordering?: string;
  [filter: string]: string | number | boolean | undefined;
}

const LATENCY_MS = 300;

/** Dev toggles (set from the role switcher) — let QA exercise error and conflict states. */
export const devFlags = {
  get failLists() {
    try { return localStorage.getItem("proc-dev-fail") === "1"; } catch { return false; }
  },
  set failLists(on: boolean) {
    try { if (on) localStorage.setItem("proc-dev-fail", "1"); else localStorage.removeItem("proc-dev-fail"); } catch { /* storage disabled */ }
  },
  conflictNextSave: false,
};

/** Simulates a network round-trip; returns a deep copy so callers can't mutate the store. */
export async function respond<T>(fn: () => T): Promise<T> {
  await new Promise((r) => setTimeout(r, LATENCY_MS));
  return structuredClone(fn());
}

export function paginate<T>(rows: T[], params: ListParams, endpoint: string): Paginated<T> {
  const pageSize = Math.min(Math.max(Number(params.page_size) || 10, 1), 1000);
  const pages = Math.max(1, Math.ceil(rows.length / pageSize));
  const page = Math.min(Math.max(Number(params.page) || 1, 1), pages);
  const url = (p: number) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== "" && k !== "page") q.set(k, String(v));
    q.set("page", String(p));
    return `/api/procurement/${endpoint}/?${q}`;
  };
  return {
    count: rows.length,
    next: page < pages ? url(page + 1) : null,
    previous: page > 1 ? url(page - 1) : null,
    results: rows.slice((page - 1) * pageSize, page * pageSize),
  };
}

/** DRF-style `ordering=-field`. */
export function order<T>(rows: T[], ordering?: string): T[] {
  if (!ordering) return rows;
  const desc = ordering.startsWith("-");
  const key = (desc ? ordering.slice(1) : ordering) as keyof T;
  return [...rows].sort((a, b) => {
    const x = a[key], y = b[key];
    const cmp = typeof x === "number" && typeof y === "number" ? x - y : String(x ?? "").localeCompare(String(y ?? ""), undefined, { numeric: true });
    return desc ? -cmp : cmp;
  });
}

export function matches(search: string | undefined, ...fields: (string | undefined | null)[]): boolean {
  if (!search) return true;
  const q = search.trim().toLowerCase();
  return fields.some((f) => f?.toLowerCase().includes(q));
}

let seq = 1000;
export const uid = (prefix: string) => `${prefix}_${(++seq).toString(36)}`;
export const nowIso = () => new Date().toISOString();
