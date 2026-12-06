import { useCallback, useSyncExternalStore } from "react";

/**
 * Hash routing for procurement: `#procurement/<slug>[/<id>[/edit]]?<filters>`.
 * Matches the app's existing hash router; the query part carries URL-synced list filters.
 */
const QUERY_EVENT = "proc:query";

function snapshot() {
  return window.location.hash;
}
function subscribe(cb: () => void) {
  window.addEventListener("hashchange", cb);
  window.addEventListener(QUERY_EVENT, cb);
  return () => {
    window.removeEventListener("hashchange", cb);
    window.removeEventListener(QUERY_EVENT, cb);
  };
}

export function parseHash(hash = window.location.hash) {
  const raw = hash.replace(/^#\/?/, "");
  const [pathPart, query = ""] = raw.split("?");
  let path = pathPart;
  try { path = decodeURIComponent(pathPart); } catch { /* keep raw */ }
  return { path, segments: path.split("/").filter(Boolean), params: new URLSearchParams(query) };
}

/* ---------- Unsaved-changes guard ---------- */
type Guard = { dirty: () => boolean };
let guard: Guard | null = null;
let pending: (() => void) | null = null;
const guardListeners = new Set<() => void>();
const emitGuard = () => guardListeners.forEach((l) => l());

export function registerLeaveGuard(g: Guard) {
  guard = g;
  return () => { if (guard === g) guard = null; };
}
/** Runs `go` now, or after the user confirms leaving a dirty form. */
export function requestNavigation(go: () => void) {
  if (guard?.dirty()) {
    pending = go;
    emitGuard();
  } else go();
}
export function useLeavePrompt() {
  const open = useSyncExternalStore((cb) => { guardListeners.add(cb); return () => guardListeners.delete(cb); }, () => pending !== null);
  return {
    open,
    confirm: () => { const go = pending; pending = null; guard = null; emitGuard(); go?.(); },
    cancel: () => { pending = null; emitGuard(); },
  };
}

/** Intercepts in-app hash links (nav, breadcrumbs) while a form is dirty. Install once. */
export function installLinkGuard() {
  const onClick = (e: MouseEvent) => {
    if (!guard?.dirty() || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey) return;
    const a = (e.target as HTMLElement).closest?.("a[href^='#']") as HTMLAnchorElement | null;
    if (!a || a.getAttribute("href") === "#main-content") return;
    e.preventDefault();
    e.stopPropagation();
    const href = a.getAttribute("href")!;
    requestNavigation(() => { window.location.hash = href.slice(1); });
  };
  const onUnload = (e: BeforeUnloadEvent) => {
    if (guard?.dirty()) { e.preventDefault(); e.returnValue = ""; }
  };
  document.addEventListener("click", onClick, true);
  window.addEventListener("beforeunload", onUnload);
  return () => {
    document.removeEventListener("click", onClick, true);
    window.removeEventListener("beforeunload", onUnload);
  };
}

export function hrefFor(path: string, params?: Record<string, string | undefined>) {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params ?? {})) if (v) q.set(k, v);
  const qs = q.toString();
  return `#${path}${qs ? `?${qs}` : ""}`;
}

export function navigate(path: string, params?: Record<string, string | undefined>) {
  requestNavigation(() => {
    window.location.hash = hrefFor(path, params).slice(1);
    window.scrollTo({ top: 0, behavior: "instant" });
  });
}

export function useHashRoute() {
  const hash = useSyncExternalStore(subscribe, snapshot);
  return parseHash(hash);
}

/** URL-synced query params (replaceState, so filters don't flood history or re-scroll). */
export function useSearchParams(): [URLSearchParams, (patch: Record<string, string | null | undefined>) => void] {
  const { path, params } = useHashRoute();
  const set = useCallback(
    (patch: Record<string, string | null | undefined>) => {
      const next = new URLSearchParams(parseHash().params);
      for (const [k, v] of Object.entries(patch)) if (v == null || v === "") next.delete(k); else next.set(k, v);
      const qs = next.toString();
      history.replaceState(history.state, "", `#${path}${qs ? `?${qs}` : ""}`);
      window.dispatchEvent(new Event(QUERY_EVENT));
    },
    [path],
  );
  return [params, set];
}
