import { useSyncExternalStore } from "react";

const QUERY = "(max-width: 767px)";

/** Matches the app's mobile breakpoint (<768px). */
export function useIsMobile() {
  return useSyncExternalStore(
    (cb) => {
      const mql = window.matchMedia(QUERY);
      mql.addEventListener("change", cb);
      return () => mql.removeEventListener("change", cb);
    },
    () => window.matchMedia(QUERY).matches,
  );
}
