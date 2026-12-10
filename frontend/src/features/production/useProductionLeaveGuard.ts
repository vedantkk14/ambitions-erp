import { useEffect, useRef } from "react";
import { setLeaveGuard } from "../../lib/route";

const dirtyEditors = new Set<symbol>();
const sync = () =>
  setLeaveGuard(
    dirtyEditors.size ? "Discard unsaved production changes?" : null,
  );

/** Nested BOM/routing drawers must retain the parent form's navigation guard. */
export function useProductionLeaveGuard(dirty: boolean) {
  const id = useRef(Symbol("production-editor"));
  useEffect(() => {
    const key = id.current;
    if (dirty) dirtyEditors.add(key);
    else dirtyEditors.delete(key);
    sync();
    const unload = (event: BeforeUnloadEvent) => {
      if (dirty) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", unload);
    return () => {
      dirtyEditors.delete(key);
      sync();
      window.removeEventListener("beforeunload", unload);
    };
  }, [dirty]);
}
