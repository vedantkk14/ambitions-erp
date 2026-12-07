import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { authApi, refresh, safeNext } from "./api";
import { tokenStore } from "./tokenStore";
import { IDLE_MS, WARNING_MS, idleState } from "./idle";

const user = { id: 1, email: "admin@example.com", full_name: "Administrator", roles: ["super_admin"], permissions: ["users.invite"], mfa_enabled: true, must_change_password: false };
const ok = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
beforeEach(() => {
  vi.stubGlobal("window", { location: { origin: "https://erp.example.com", pathname: "/", search: "", hash: "#Dashboard" }, history: { pushState: vi.fn() }, dispatchEvent: vi.fn() });
  vi.stubGlobal("PopStateEvent", class {});
  vi.stubGlobal("document", { cookie: "csrftoken=test-csrf" });
  vi.stubGlobal("navigator", {});
  tokenStore.set(null);
});
afterEach(() => { vi.unstubAllGlobals(); tokenStore.set(null); });
describe("authentication transport", () => {
  it("shares one refresh between concurrent requests", async () => {
    let resolve!: (response: Response) => void;
    const fetcher = vi.fn(() => new Promise<Response>((done) => { resolve = done; }));
    vi.stubGlobal("fetch", fetcher);
    const first = refresh(); const second = refresh();
    expect(fetcher).toHaveBeenCalledTimes(1);
    resolve(ok({ access: "access-token", user }));
    await Promise.all([first, second]);
    expect(tokenStore.get()).toBe("access-token");
    expect(fetcher.mock.calls[0]).toBeDefined();
  });
  it("refreshes a 401 once and retries with the new bearer token", async () => {
    tokenStore.set("expired", user);
    const fetcher = vi.fn().mockResolvedValueOnce(ok({ error: { message: "Expired" } }, 401))
      .mockResolvedValueOnce(ok({ access: "renewed", user })).mockResolvedValueOnce(ok(user));
    vi.stubGlobal("fetch", fetcher);
    expect(await authApi("me/")).toEqual(user);
    expect(fetcher).toHaveBeenCalledTimes(3);
    expect(fetcher.mock.calls[1][1].headers["X-CSRFToken"]).toBe("test-csrf");
    expect(fetcher.mock.calls[2][1].headers.Authorization).toBe("Bearer renewed");
    expect(fetcher.mock.calls[1][1].credentials).toBe("include");
  });
  it("does not repeatedly refresh when the retry is also unauthorized", async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(ok({}, 401)).mockResolvedValueOnce(ok({ access: "renewed", user })).mockResolvedValueOnce(ok({}, 401));
    vi.stubGlobal("fetch", fetcher);
    await expect(authApi("me/")).rejects.toMatchObject({ status: 401 });
    expect(fetcher).toHaveBeenCalledTimes(3);
  });
  it("clears identity when refresh fails", async () => {
    tokenStore.set("expired", user);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(ok({}, 401)));
    await expect(refresh()).rejects.toMatchObject({ status: 401 });
    expect(tokenStore.get()).toBeNull(); expect(tokenStore.user()).toBeNull();
  });
});
describe("safe navigation", () => {
  it.each(["https://evil.example", "//evil.example", "/\\evil.example", "javascript:alert(1)", "/login?next=//evil.example", "/\nevil.example", null])("rejects unsafe next %s", (next) => expect(safeNext(next)).toBe("/#Dashboard"));
  it("retains same-origin workspace destinations", () => expect(safeNext("/#crm/orders")).toBe("/#crm/orders"));
});
describe("idle deadline", () => {
  it("warns at 28 minutes and expires at 30 minutes", () => {
    expect(idleState(0, WARNING_MS - 1).warning).toBe(false);
    expect(idleState(0, WARNING_MS)).toEqual({ expired: false, warning: true, remaining: 120 });
    expect(idleState(0, IDLE_MS)).toEqual({ expired: true, warning: true, remaining: 0 });
  });
});
