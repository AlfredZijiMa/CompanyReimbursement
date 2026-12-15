import { afterEach, expect, test, vi } from "vitest";
const webcrypto = globalThis.crypto;
import { newId } from "./id";
import { newLine } from "./types";
import { api } from "./api";

afterEach(() => vi.unstubAllGlobals());
function httpCrypto() {
  vi.stubGlobal("crypto", {
    getRandomValues: webcrypto.getRandomValues.bind(webcrypto),
  });
}
const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
test("HTTP browser can create distinct UUIDs and expense lines without randomUUID", () => {
  httpCrypto();
  const ids = Array.from({ length: 100 }, () => newId());
  expect(new Set(ids).size).toBe(100);
  ids.forEach((id) => expect(id).toMatch(uuid));
  expect(newLine().id).toMatch(uuid);
});
test("login reaches backend with CSRF and an idempotency key on HTTP", async () => {
  httpCrypto();
  const fetchMock = vi
    .fn()
    .mockResolvedValueOnce({
      ok: true,
      json: async () => ({ token: "csrf-test" }),
    })
    .mockResolvedValueOnce({
      ok: true,
      json: async () => ({ token: "signed-in" }),
    });
  vi.stubGlobal("fetch", fetchMock);
  await expect(
    api("/auth/login", { username: "demo.employee", password: newId() }),
  ).resolves.toEqual({ token: "signed-in" });
  const [path, options] = fetchMock.mock.calls[1];
  expect(path).toBe("/api/v1/auth/login");
  expect(options.method).toBe("POST");
  expect(options.headers["X-CSRF-Token"]).toBe("csrf-test");
  expect(options.headers["Idempotency-Key"]).toMatch(uuid);
});
