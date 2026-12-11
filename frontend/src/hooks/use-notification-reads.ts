import { useCallback, useSyncExternalStore } from "react";
import type { Notification } from "../types";

/**
 * Which dashboard notifications this browser has marked as read. Notifications are derived
 * from live data, and their ids change when the underlying situation changes (for example,
 * a new count), so a changed alert shows as unread again.
 */
const KEY = "ambitions-read-notifications";
const EVENT = "ambitions-notifications-read";

function read(): string {
  try {
    return localStorage.getItem(KEY) ?? "[]";
  } catch {
    return "[]";
  }
}
function subscribe(callback: () => void) {
  window.addEventListener(EVENT, callback);
  window.addEventListener("storage", callback);
  return () => {
    window.removeEventListener(EVENT, callback);
    window.removeEventListener("storage", callback);
  };
}

export function useNotificationReads(notifications: Notification[] | undefined) {
  const raw = useSyncExternalStore(subscribe, read, () => "[]");
  const ids = new Set<string>(JSON.parse(raw) as string[]);
  const isRead = (n: Notification) => ids.has(n.id);
  const unread = (notifications ?? []).filter((n) => !ids.has(n.id)).length;
  const markAllRead = useCallback(() => {
    try {
      // Keep only current ids so the stored list doesn't grow forever.
      localStorage.setItem(KEY, JSON.stringify((notifications ?? []).map((n) => n.id)));
    } catch {
      /* Storage may be disabled. */
    }
    window.dispatchEvent(new Event(EVENT));
  }, [notifications]);
  return { isRead, unread, markAllRead };
}
