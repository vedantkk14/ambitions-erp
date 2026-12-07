import { useEffect, type ReactNode } from "react";
import { loginRedirect } from "./api";
import { useAuth } from "./AuthProvider";

export function BrandedLoader() {
  return <div className="grid min-h-dvh place-content-center gap-6 text-center" role="status" aria-live="polite">
    <img src={new URL("../../../logos/ambitions-logo.png", import.meta.url).href} alt="Ambitions Metal Products LLC" width="220" />
    <p className="text-sm text-muted-foreground">Connecting to your workspace…</p>
  </div>;
}
export function ProtectedRoute({ children }: { children: ReactNode }) {
  const auth = useAuth();
  useEffect(() => { if (auth.status === "anonymous") loginRedirect(); }, [auth.status]);
  return auth.status === "authenticated" ? children : <BrandedLoader />;
}
export function RequirePermission({ perm, children }: { perm: string; children: ReactNode }) {
  const { user } = useAuth();
  return user?.permissions.includes(perm) ? children : <div className="p-8" role="alert"><h1>403 — Access denied</h1><p>You don't have permission to open this page.</p></div>;
}
