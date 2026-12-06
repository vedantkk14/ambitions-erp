import { useMemo, useSyncExternalStore } from "react";

/** Hash routing helpers: "#crm/quotations/q101r0?status=sent&page=2". */
const ROUTE_EVENT = "ambitions:route";

export function readHash(hash = window.location.hash) {
  const [rawPath, rawQuery = ""] = hash.replace(/^#/, "").split("?");
  let path = rawPath;
  try {
    path = decodeURIComponent(rawPath);
  } catch {
    /* Keep the raw path. */
  }
  return { path: path.replace(/^\//, ""), query: new URLSearchParams(rawQuery) };
}

function subscribe(listener: () => void) {
  window.addEventListener("hashchange", listener);
  window.addEventListener(ROUTE_EVENT, listener);
  return () => {
    window.removeEventListener("hashchange", listener);
    window.removeEventListener(ROUTE_EVENT, listener);
  };
}
export function useHashRoute() {
  const hash = useSyncExternalStore(subscribe, () => window.location.hash);
  return useMemo(() => readHash(hash), [hash]);
}

/** Updates the query string without adding history entries or re-routing. */
export function replaceQuery(values: Record<string, string | number | undefined>) {
  const { path, query } = readHash();
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined || value === "") query.delete(key);
    else query.set(key, String(value));
  }
  const search = query.toString();
  const next = `#${path}${search ? `?${search}` : ""}`;
  window.history.replaceState(window.history.state, "", next);
  committedHash = next;
  window.dispatchEvent(new Event(ROUTE_EVENT));
}

let leaveMessage: string | null = null;
let committedHash = window.location.hash;
/** Registers an unsaved-changes warning; pass null to clear it. */
export function setLeaveGuard(message: string | null) {
  leaveMessage = message;
}
export function confirmLeave() {
  if (!leaveMessage) return true;
  const ok = window.confirm(leaveMessage);
  if (ok) leaveMessage = null;
  return ok;
}
/** Call from the hashchange handler; restores the previous hash if the user stays. */
export function guardHashChange() {
  if (confirmLeave()) {
    committedHash = window.location.hash;
    return true;
  }
  window.history.replaceState(window.history.state, "", committedHash || "#");
  return false;
}
export function go(path: string) {
  if (!confirmLeave()) return;
  window.location.hash = path;
  window.scrollTo({ top: 0, behavior: "instant" });
}
