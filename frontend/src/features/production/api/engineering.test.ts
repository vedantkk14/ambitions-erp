import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { tokenStore } from "../../../shared/auth/tokenStore";
import { apiRequest } from "../../../shared/auth/api";

const user = {
  id: 1,
  email: "production@example.test",
  full_name: "Production",
  roles: [],
  permissions: ["production.view"],
  mfa_enabled: true,
  must_change_password: false,
};
const ok = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
beforeEach(() => {
  vi.stubGlobal("document", { cookie: "csrftoken=production-csrf" });
  vi.stubGlobal("navigator", {});
  tokenStore.set("expired", user);
});
afterEach(() => {
  vi.unstubAllGlobals();
  tokenStore.set(null);
});

describe("production submit transport", () => {
  it("retains the same idempotency key, payload and CSRF protection across token refresh", async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(ok({}, 401))
      .mockResolvedValueOnce(ok({ access: "renewed", user }))
      .mockResolvedValueOnce(ok({ id: 1, version: 1 }));
    vi.stubGlobal("fetch", fetcher);
    const body = { code: "WD", name: "Drawing" };
    await apiRequest(
      "/api/v1/production/masters/work-centres/",
      body,
      "POST",
      undefined,
      { "Idempotency-Key": "one-submit" },
    );
    expect(fetcher).toHaveBeenCalledTimes(3);
    for (const index of [0, 2]) {
      expect(fetcher.mock.calls[index][1].headers["Idempotency-Key"]).toBe(
        "one-submit",
      );
      expect(fetcher.mock.calls[index][1].headers["X-CSRFToken"]).toBe(
        "production-csrf",
      );
      expect(JSON.parse(fetcher.mock.calls[index][1].body)).toEqual(body);
    }
    expect(fetcher.mock.calls[2][1].headers.Authorization).toBe(
      "Bearer renewed",
    );
  });
});
