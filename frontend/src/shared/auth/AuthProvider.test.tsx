// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider, useAuth } from "./AuthProvider";
import { authApi, initCsrf, publicApi, refresh, signOut } from "./api";
import { IDLE_MS, WARNING_MS } from "./idle";
import { tokenStore } from "./tokenStore";

vi.mock("./api", () => ({
  authApi: vi.fn(), initCsrf: vi.fn(), publicApi: vi.fn(), refresh: vi.fn(),
  signOut: vi.fn(), go: vi.fn(),
}));

class TestChannel {
  static instances = new Set<TestChannel>();
  onmessage: ((event: { data: { type: string } }) => void) | null = null;
  postMessage = vi.fn();
  constructor() { TestChannel.instances.add(this); }
  close() { TestChannel.instances.delete(this); }
  static receive(type: string) {
    for (const channel of this.instances) channel.onmessage?.({ data: { type } });
  }
}

let root: Root;
let container: HTMLDivElement;
let currentAuth: ReturnType<typeof useAuth>;
function Probe(): ReactNode {
  currentAuth = useAuth();
  return <span>{currentAuth.status}</span>;
}
function session() {
  const payload = btoa(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 7 * 86400 }));
  return { access: `test.${payload}.signature`, user: {
    id: 1, email: "session@example.invalid", full_name: "Session Test", roles: [],
    permissions: [], mfa_enabled: true, must_change_password: false,
  } };
}
async function mount() {
  await act(async () => {
    root.render(<QueryClientProvider client={new QueryClient()}><AuthProvider><Probe /></AuthProvider></QueryClientProvider>);
  });
}
async function receiveLogin() {
  vi.mocked(refresh).mockImplementationOnce(async () => {
    const result = session(); tokenStore.set(result.access, result.user); return result;
  });
  await act(async () => { TestChannel.receive("login"); });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-07T12:00:00Z"));
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("BroadcastChannel", TestChannel);
  vi.mocked(initCsrf).mockResolvedValue(undefined);
  vi.mocked(refresh).mockRejectedValue(new Error("No existing session"));
  vi.mocked(signOut).mockImplementation(async () => { tokenStore.set(null); });
  vi.mocked(authApi).mockReset(); vi.mocked(publicApi).mockReset();
  tokenStore.set(null);
  container = document.createElement("div"); document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove(); tokenStore.set(null);
  vi.clearAllTimers(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.clearAllMocks();
});

describe("session inactivity across tabs", () => {
  it("keeps a fresh sign-in when an anonymous tab has been open for over 30 minutes", async () => {
    await mount();
    expect(currentAuth!.status).toBe("anonymous");
    await act(async () => { vi.advanceTimersByTime(IDLE_MS + 60000); });
    await receiveLogin();
    await act(async () => { vi.advanceTimersByTime(3000); });
    expect(currentAuth!.status).toBe("authenticated");
    expect(signOut).not.toHaveBeenCalled();
  });

  it("dismisses an older tab's idle warning when a new sign-in arrives", async () => {
    await mount();
    await act(async () => currentAuth!.accept(session()));
    await act(async () => { vi.advanceTimersByTime(WARNING_MS); });
    expect(document.querySelector('[role="alertdialog"]')).not.toBeNull();
    await receiveLogin();
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    await act(async () => { vi.advanceTimersByTime(IDLE_MS - WARNING_MS + 1000); });
    expect(signOut).not.toHaveBeenCalled();
    expect(currentAuth!.status).toBe("authenticated");
  });

  it("still signs out after a full 30 minutes of inactivity following the new sign-in", async () => {
    await mount();
    await act(async () => { vi.advanceTimersByTime(IDLE_MS + 60000); });
    await receiveLogin();
    await act(async () => { vi.advanceTimersByTime(IDLE_MS - 1000); });
    expect(signOut).not.toHaveBeenCalled();
    await act(async () => { vi.advanceTimersByTime(1000); });
    expect(signOut).toHaveBeenCalledTimes(1);
    expect(currentAuth!.status).toBe("anonymous");
  });

  it("continues to honor an explicit sign-out from another tab", async () => {
    await mount(); await receiveLogin();
    await act(async () => TestChannel.receive("logout"));
    expect(currentAuth!.status).toBe("anonymous");
    expect(tokenStore.get()).toBeNull();
  });
});


describe("session recovery on opening the application", () => {
  it("restores a valid server session without asking for credentials again", async () => {
    const result = session();
    vi.mocked(refresh).mockImplementationOnce(async () => {
      tokenStore.set(result.access, result.user);
      return result;
    });
    await mount();
    expect(initCsrf).toHaveBeenCalled();
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(currentAuth!.status).toBe("authenticated");
    expect(publicApi).not.toHaveBeenCalled();
    expect(currentAuth!.user?.id).toBe(result.user.id);
  });

  it("stays anonymous when the server has no valid session", async () => {
    await mount();
    expect(currentAuth!.status).toBe("anonymous");
    expect(currentAuth!.user).toBeNull();
    expect(tokenStore.get()).toBeNull();
  });

  it("clears a restored session on explicit logout", async () => {
    const result = session();
    vi.mocked(refresh).mockImplementationOnce(async () => {
      tokenStore.set(result.access, result.user);
      return result;
    });
    await mount();
    await act(async () => currentAuth!.logout());
    expect(signOut).toHaveBeenCalledTimes(1);
    expect(currentAuth!.status).toBe("anonymous");
    expect(tokenStore.get()).toBeNull();
  });
});
