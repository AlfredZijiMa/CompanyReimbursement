/// <reference types="vite/client" />
import { test, expect, vi, afterEach } from "vitest";
import { localizeError } from "./errors";
import { translator } from "./types";
afterEach(() => vi.unstubAllGlobals());
test("Traditional Chinese validation preserves the specific reason", () => {
  vi.stubGlobal("localStorage", { getItem: () => "zh" });
  expect(localizeError("At least one Ready attachment is required.")).toBe(
    "至少需要一個已完成檢查的附件。",
  );
  expect(
    localizeError("Missing or inactive reviewer configuration: Executive"),
  ).toContain("Executive");
});
test("UI translates internal statuses without introducing new workflow values", () => {
  const tr = translator("zh");
  expect(tr("Returned")).toBe("退回修改");
  expect(tr("Payment in progress")).toBe("付款處理中");
  expect(tr("Custom entered content")).toBe("Custom entered content");
});

test("all literal tr() labels have a Traditional Chinese translation", () => {
  const components = import.meta.glob<string>("./**/*.tsx", {
    query: "?raw",
    import: "default",
    eager: true,
  });
  const tr = translator("zh");
  const missing = new Set<string>();
  for (const [file, source] of Object.entries(components)) {
    for (const [, key] of source.matchAll(/\btr\(\s*"([^"\n]+)"\s*,?\s*\)/g)) {
      if (!tr(key) || tr(key) === key) missing.add(file + " / " + key);
    }
  }
  expect(Object.keys(components).length).toBeGreaterThan(0);
  expect([...missing]).toEqual([]);
});
