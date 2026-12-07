/** Module HTTP calls share the authenticated bearer/CSRF/refresh client. */
import { apiRequest } from "../shared/auth/api";
export { ApiError } from "../shared/auth/api";

type Query = Record<string, string | number | boolean | undefined | null>;

export async function http<T>(
  path: string,
  options: { method?: string; body?: unknown; query?: Query; signal?: AbortSignal } = {},
): Promise<T> {
  options.signal?.throwIfAborted();
  const url = new URL(path, window.location.origin);
  for (const [key, value] of Object.entries(options.query ?? {})) {
    if (value !== undefined && value !== null && value !== "") url.searchParams.set(key, String(value));
  }
  return apiRequest<T>(url.pathname + url.search, options.body, options.method ?? "GET", options.signal);
}

export interface Paginated<T> {
  count: number;
  next: string | null;
  previous: string | null;
  results: T[];
}
