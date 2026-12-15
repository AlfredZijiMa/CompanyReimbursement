import { describe, expect, it } from "vitest";
import { createIntent, completeIntent } from "./create-intent";

function storage() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
    removeItem: (key: string) => {
      values.delete(key);
    },
  };
}
describe("pending create recovery", () => {
  it("survives component recreation but isolates actors and completed intents", () => {
    const s = storage();
    const first = createIntent(s, 1);
    expect(createIntent(s, 1)).toBe(first);
    expect(createIntent(s, 2)).not.toBe(first);
    completeIntent(s, 1, "stale-key");
    expect(createIntent(s, 1)).toBe(first);
    completeIntent(s, 1, first);
    expect(createIntent(s, 1)).not.toBe(first);
  });
  it("fails before mutation when durable tab storage is unavailable", () => {
    const s = storage();
    s.setItem = () => {
      throw new Error("blocked");
    };
    expect(() => createIntent(s, 1)).toThrow();
  });
});
