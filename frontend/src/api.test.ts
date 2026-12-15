import { test, expect, vi, afterEach } from "vitest";
import { api } from "./api";
afterEach(() => vi.unstubAllGlobals());

test("sign-out clears cached CSRF before the next login", async () => {
  vi.resetModules();
  const { api: request } = await import("./api");
  const mock = vi
    .fn()
    .mockResolvedValueOnce(new Response(JSON.stringify({ token: "old" })))
    .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true })))
    .mockResolvedValueOnce(new Response(JSON.stringify({ token: "fresh" })))
    .mockResolvedValueOnce(
      new Response(JSON.stringify({ token: "signed-in" })),
    );
  vi.stubGlobal("fetch", mock);
  await request("/auth/logout-all", {});
  await request("/auth/login", {
    username: "sample",
    password: crypto.randomUUID(),
  });
  expect(mock.mock.calls[2][0]).toBe("/api/v1/auth/csrf");
  expect(mock.mock.calls[3][1].headers["X-CSRF-Token"]).toBe("fresh");
});

test("HTML gateway error has a safe actionable message", async () => {
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockResolvedValue(
        new Response("<html>private proxy detail</html>", { status: 502 }),
      ),
  );
  await expect(api("/tickets")).rejects.toThrow(
    "Request failed (502). Please try again.",
  );
});

test("invalid successful response does not look successful", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(new Response("null", { status: 200 })),
  );
  await expect(api("/tickets")).rejects.toThrow(
    "Invalid server response. Please try again.",
  );
});

test("failed CSRF fetch stops mutation and permits a later retry", async () => {
  vi.resetModules();
  const { api: request } = await import("./api");
  const fetchMock = vi
    .fn()
    .mockResolvedValueOnce(new Response("unavailable", { status: 503 }))
    .mockResolvedValueOnce(
      new Response(JSON.stringify({ token: "retry-token" })),
    )
    .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true })));
  vi.stubGlobal("fetch", fetchMock);
  await expect(request("/tickets", {})).rejects.toThrow("Request failed (503)");
  expect(fetchMock).toHaveBeenCalledTimes(1);
  await expect(request("/tickets", {})).resolves.toEqual({ ok: true });
  expect(fetchMock.mock.calls[2][1].headers["X-CSRF-Token"]).toBe(
    "retry-token",
  );
});
test("surfaces backend error", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({
      ok: false,
      json: async () => ({ error: { message: "沒有操作權限。" } }),
    }),
  );
  await expect(api("/auth/me")).rejects.toThrow("沒有操作權限。");
  vi.unstubAllGlobals();
});
