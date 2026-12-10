import { useSyncExternalStore } from "react";
import { tokenStore } from "../../shared/auth/tokenStore";

export function useProductionPermissions() {
  const user = useSyncExternalStore(tokenStore.subscribe, tokenStore.user);
  return { can: (code: string) => !!user?.permissions.includes(code) };
}
