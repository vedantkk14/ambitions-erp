import { createContext, useCallback, useContext, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { flushSync } from "react-dom";
import * as AlertDialog from "@radix-ui/react-alert-dialog";
import { Button } from "../../components/ui/button";
import { authApi, go, initCsrf, publicApi, refresh, signOut, type AuthResult } from "./api";
import { tokenStore } from "./tokenStore";
import { idleState } from "./idle";

interface Context {
  status: "loading" | "authenticated" | "anonymous";
  user: ReturnType<typeof tokenStore.user>;
  mfaToken: string | null;
  login(email: string, password: string): Promise<void>;
  accept(result: AuthResult): void;
  logout(all?: boolean): Promise<void>;
}
const AuthContext = createContext<Context | null>(null);
export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error("AuthProvider is missing.");
  return context;
}
export function AuthProvider({ children }: { children: ReactNode }) {
  const user = useSyncExternalStore(tokenStore.subscribe, tokenStore.user);
  const [loading, setLoading] = useState(true);
  const [mfaToken, setMfaToken] = useState<string | null>(null);
  const [remaining, setRemaining] = useState<number | null>(null);
  const [idleError, setIdleError] = useState("");
  const lastActivity = useRef(Date.now());
  const channel = useRef<BroadcastChannel | null>(null);
  const client = useQueryClient();
  const resetActivity = useCallback(() => {
    lastActivity.current = Date.now();
    setRemaining(null);
    setIdleError("");
  }, []);
  const accept = useCallback((result: AuthResult) => {
    if (result.mfa_token) {
      // A popstate event can render the destination before batched state updates commit.
      flushSync(() => setMfaToken(result.mfa_token!));
      const next = new URLSearchParams(window.location.search).get("next");
      go(`/login/${result.status === "mfa_setup_required" ? "mfa-setup" : "mfa"}${next ? `?next=${encodeURIComponent(next)}` : ""}`);
    } else if (result.access && result.user) {
      resetActivity();
      tokenStore.set(result.access, result.user);
      setMfaToken(null);
      channel.current?.postMessage({ type: "login" });
    }
  }, [resetActivity]);
  const logout = useCallback(async (all = false) => {
    if (all) { await authApi<void>("logout-all/", {}); tokenStore.set(null); }
    else await signOut();
    setMfaToken(null);
    client.clear();
    channel.current?.postMessage({ type: "logout" });
    go("/login");
  }, [client]);
  useEffect(() => {
    let active = true;
    void initCsrf().then(refresh).catch(() => { /* An absent session is normal on first visit. */ })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);
  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return;
    const bc = new BroadcastChannel("ambitions-auth");
    channel.current = bc;
    bc.onmessage = (event: MessageEvent<{ type: string }>) => {
      if (event.data.type === "logout") {
        tokenStore.set(null); client.clear(); setMfaToken(null); go("/login");
      } else if (event.data.type === "activity") lastActivity.current = Date.now();
      else if (event.data.type === "login") {
        // This is a new sign-in, even if this tab has been open and idle for hours.
        // Reset before refresh publishes the identity and starts the idle interval.
        resetActivity();
        void refresh().catch(() => tokenStore.set(null));
      }
    };
    return () => { bc.close(); channel.current = null; };
  }, [client, resetActivity]);
  useEffect(() => {
    if (!user) { setRemaining(null); return; }
    let lastBroadcast = 0;
    const activity = () => {
      // Activity does not dismiss the final warning; Stay signed in must refresh the server session.
      if (idleState(lastActivity.current, Date.now()).warning) return;
      lastActivity.current = Date.now();
      if (Date.now() - lastBroadcast > 10000) { channel.current?.postMessage({ type: "activity" }); lastBroadcast = Date.now(); }
    };
    const events = ["pointerdown", "pointermove", "keydown", "touchstart"];
    events.forEach((event) => window.addEventListener(event, activity, { passive: true }));
    const interval = window.setInterval(() => {
      const state = idleState(lastActivity.current, Date.now());
      setRemaining(state.warning ? state.remaining : null);
      if (state.expired) {
        void logout().catch(() => {
          tokenStore.set(null); client.clear(); channel.current?.postMessage({ type: "logout" }); go("/login");
        });
      }
    }, 1000);
    return () => { window.clearInterval(interval); events.forEach((event) => window.removeEventListener(event, activity)); };
  }, [user?.id, logout, client]);
  useEffect(() => {
    const token = tokenStore.get();
    if (!token || !user) return;
    try {
      const payload = JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))) as { exp: number };
      const timer = window.setTimeout(() => {
        if (!idleState(lastActivity.current, Date.now()).warning) void refresh().catch(() => { client.clear(); go("/login"); });
      }, Math.max(1000, payload.exp * 1000 - Date.now() - 60000));
      return () => window.clearTimeout(timer);
    } catch { tokenStore.set(null); }
  }, [user, client]);
  return <AuthContext.Provider value={{ status: loading ? "loading" : user ? "authenticated" : "anonymous", user, mfaToken,
    login: async (email, password) => { await initCsrf(); accept(await publicApi<AuthResult>("login/", { email, password })); }, accept, logout }}>
    {children}
    {remaining !== null && user && <AlertDialog.Root open><AlertDialog.Portal><AlertDialog.Overlay className="dialog-overlay" /><AlertDialog.Content className="dialog-content">
      <AlertDialog.Title className="text-xl font-semibold">Stay signed in?</AlertDialog.Title>
      <AlertDialog.Description className="my-4 text-sm text-muted-foreground">Your session is about to expire.</AlertDialog.Description>
      <p role="timer">You'll be signed out in {Math.floor(remaining / 60)}:{String(remaining % 60).padStart(2, "0")}</p>
      {idleError && <p role="alert">{idleError}</p>}
      <Button onClick={() => { void refresh().then(() => { lastActivity.current = Date.now(); setRemaining(null); setIdleError(""); channel.current?.postMessage({ type: "activity" }); }).catch(() => setIdleError("Your session has ended. Please sign in again.")); }}>Stay signed in</Button>
    </AlertDialog.Content></AlertDialog.Portal></AlertDialog.Root>}
  </AuthContext.Provider>;
}
