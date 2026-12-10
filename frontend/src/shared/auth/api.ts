import { tokenStore, type AuthUser } from "./tokenStore";

export interface AuthResult {
  access?: string;
  user?: AuthUser;
  status?: "mfa_required" | "mfa_setup_required";
  mfa_token?: string;
  backup_codes?: string[];
}
export class ApiError extends Error {
  constructor(public status: number, message: string, public code = "error", public details?: unknown) {
    super(message);
  }
}
const API = "/api/v1/auth/";
let refreshFlight: Promise<AuthResult> | null = null;
let csrfFlight: Promise<void> | null = null;
export function safeNext(value: string | null): string {
  if (!value || !value.startsWith("/") || value.startsWith("//") || value.includes("\\") || [...value].some((char) => char.charCodeAt(0) <= 32)) return "/#Dashboard";
  try {
    const url = new URL(value, window.location.origin);
    return url.origin === window.location.origin && !/^\/(login|forgot-password|reset-password|accept-invite)(\/|\?|$)/.test(value)
      ? value : "/#Dashboard";
  } catch { return "/#Dashboard"; }
}
export function go(path: string) {
  window.history.pushState(null, "", path);
  window.dispatchEvent(new PopStateEvent("popstate"));
}
export function loginRedirect() {
  if (window.location.pathname === "/login") return;
  const next = safeNext(window.location.pathname + window.location.search + window.location.hash);
  go(`/login?next=${encodeURIComponent(next)}`);
}
export async function initCsrf() {
  if (!csrfFlight) csrfFlight = fetch(`${API}csrf/`, { credentials: "include", cache: "no-store" })
    .then((response) => { if (!response.ok) throw new ApiError(response.status, "Unable to connect. Please try again."); })
    .finally(() => { csrfFlight = null; });
  return csrfFlight;
}
function csrf() {
  return document.cookie.split("; ").find((part) => part.startsWith("csrftoken="))?.slice(10) ?? "";
}
async function decode<T>(response: Response): Promise<T> {
  if (response.status === 204) return undefined as T;
  const data = await response.json().catch(() => undefined);
  if (!response.ok) {
    const fallback = response.status === 404 ? "The requested resource could not be found."
      : response.status >= 500 ? "The service is temporarily unavailable. Please try again."
      : "Unable to complete this request.";
    throw new ApiError(response.status, data?.error?.message ?? fallback, data?.error?.code, data?.error?.details);
  }
  if (data === undefined) throw new ApiError(502, "Received an invalid response from the server. Please try again.", "invalid_response");
  return data as T;
}
async function raw<T>(path: string, body?: unknown, method = body === undefined ? "GET" : "POST", authenticated = true, signal?: AbortSignal, requestHeaders?: Record<string, string>) {
  const headers: Record<string, string> = { ...requestHeaders, "Content-Type": "application/json" };
  if (method !== "GET") headers["X-CSRFToken"] = csrf();
  if (authenticated && tokenStore.get()) headers.Authorization = `Bearer ${tokenStore.get()}`;
  let response: Response;
  try {
    response = await fetch(`${path.startsWith("/api/v1/") ? "" : API}${path}`, {
      method, credentials: "include", cache: "no-store", headers, signal,
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
  } catch (error) {
    if (signal?.aborted || (error instanceof Error && error.name === "AbortError")) throw error;
    throw new ApiError(0, "Can't reach the server. Check your connection and try again.", "network_error");
  }
  return decode<T>(response);
}
export async function refresh(): Promise<AuthResult> {
  if (!refreshFlight) {
    const perform = () => raw<AuthResult>("refresh/", {}, "POST", false).then((result) => {
      if (!result.access || !result.user) throw new ApiError(401, "Please sign in again.");
      tokenStore.set(result.access, result.user);
      return result;
    });
    // Serialize rotating cookie use across tabs as well as concurrent requests.
    refreshFlight = (navigator.locks ? navigator.locks.request("ambitions-refresh", perform) : perform())
      .catch((error: unknown) => { tokenStore.set(null); throw error; })
      .finally(() => { refreshFlight = null; });
  }
  return refreshFlight;
}
export async function authApi<T>(path: string, body?: unknown, method?: string, retry = true, signal?: AbortSignal, requestHeaders?: Record<string, string>): Promise<T> {
  try { return await raw<T>(path, body, method, true, signal, requestHeaders); }
  catch (error) {
    if (error instanceof ApiError && error.status === 401 && !retry) {
      tokenStore.set(null); loginRedirect(); throw error;
    }
    if (error instanceof ApiError && error.status === 401 && retry) {
      try { await refresh(); }
      catch { tokenStore.set(null); loginRedirect(); throw error; }
      return authApi<T>(path, body, method, false, signal, requestHeaders);
    }
    throw error;
  }
}
export const publicApi = <T,>(path: string, body: unknown) => raw<T>(path, body, "POST", false);
export async function signOut() {
  // A failed request must not pretend the server-side cookie/session was revoked.
  await raw<void>("logout/", {}, "POST", false);
  tokenStore.set(null);
}


export function apiRequest<T>(path: string, body?: unknown, method?: string, signal?: AbortSignal, headers?: Record<string, string>): Promise<T> {
  if (!path.startsWith("/api/v1/")) throw new Error("Expected an API v1 path.");
  return authApi<T>(path, body, method, true, signal, headers);
}
