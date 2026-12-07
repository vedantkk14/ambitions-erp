import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apiRequest, authApi, refresh, safeNext } from "./api";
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


describe("business API transport", () => {
  it("uses the session token and cookie, refreshes once and retries a versioned master write", async () => {
    tokenStore.set("expired", user);
    const fetcher = vi.fn().mockResolvedValueOnce(ok({}, 401))
      .mockResolvedValueOnce(ok({ access: "renewed", user }))
      .mockResolvedValueOnce(ok({ id: 7, version: 2 }));
    vi.stubGlobal("fetch", fetcher);
    const path = "/api/v1/catalog/masters/item-types/7/";
    await expect(apiRequest(path, { name: "Updated", version: 1 }, "PATCH")).resolves.toEqual({ id: 7, version: 2 });
    expect(fetcher.mock.calls.map((call) => call[0])).toEqual([path, "/api/v1/auth/refresh/", path]);
    const request = fetcher.mock.calls[2][1];
    expect(request.headers.Authorization).toBe("Bearer renewed");
    expect(request.headers["X-CSRFToken"]).toBe("test-csrf");
    expect(request.headers["X-Dev-Role"]).toBeUndefined();
    expect(request.headers["X-Dev-User"]).toBeUndefined();
    expect(request.credentials).toBe("include");
    expect(JSON.parse(request.body)).toEqual({ name: "Updated", version: 1 });
  });
  it("does not forward credentials to an arbitrary URL", () => {
    expect(() => apiRequest("https://other.example/api/v1/catalog/items/")).toThrow("Expected an API v1 path.");
  });
});


describe("service failure messages", () => {
  it("reports unreachable servers without exposing a browser fetch error", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
    await expect(apiRequest("/api/v1/catalog/items/")).rejects.toMatchObject({ status: 0, code: "network_error" });
  });
  it("reports a missing API route when the server returns an HTML 404", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("<html>Not found</html>", { status: 404 })));
    await expect(apiRequest("/api/v1/catalog/items/")).rejects.toMatchObject({ status: 404, message: "The requested resource could not be found." });
  });
  it("rejects malformed success responses before pages consume them", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("<html>Unexpected page</html>")));
    await expect(apiRequest("/api/v1/catalog/items/")).rejects.toMatchObject({ status: 502, code: "invalid_response" });
  });
  it("preserves cancellation rather than reporting a connection failure", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new DOMException("Aborted", "AbortError")));
    await expect(apiRequest("/api/v1/catalog/items/")).rejects.toMatchObject({ name: "AbortError" });
  });
});
