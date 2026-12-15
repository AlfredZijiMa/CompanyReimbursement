import type { Line } from "./types";

// Round once per line, using decimal digits so a half cent never falls below the tie.
export function equivalent(
  line: Line,
  value = line.currency === "HKD" ? line.amount : line.original_amount,
) {
  const inputs = [value, line.currency === "HKD" ? "1" : line.rate];
  if (
    inputs.some((s) => !s || s.length > 100 || !/^(?:\d+\.?\d*|\.\d+)$/.test(s))
  )
    return null;
  const scale = inputs.reduce((n, s) => n + (s.split(".")[1]?.length ?? 0), 0);
  const divisor = 10n ** BigInt(scale);
  const product = inputs.reduce((n, s) => n * BigInt(s.replace(".", "")), 1n);
  return (product * 100n + divisor / 2n) / divisor;
}
export function hkd(cents: bigint | null) {
  return cents === null
    ? "—"
    : String(cents / 100n) + "." + String(cents % 100n).padStart(2, "0");
}

export function spent(line: Line, converted: string) {
  if (line.currency === "HKD") return "HKD " + converted;
  const value = line.original_amount;
  if (!value || !/^(?:\d+\.?\d*|\.\d+)$/.test(value))
    return line.currency + " —";
  const [whole, part = ""] = value.split(".");
  return line.currency + " " + (whole || "0") + "." + part.padEnd(2, "0");
}

export function payoutGroups(lines: Line[], useSaved = false) {
  const groups = new Map<string, string[]>();
  for (const line of lines) {
    const code = line.payout_currency || "HKD";
    const amount =
      code === "HKD"
        ? useSaved
          ? line.amount
          : hkd(equivalent(line))
        : line.original_amount;
    const values = groups.get(code) ?? [];
    values.push(amount);
    groups.set(code, values);
  }
  return Array.from(groups, ([code, values]) => {
    if (
      values.some(
        (v) => !v || v.length > 100 || !/^(?:\d+\.?\d*|\.\d+)$/.test(v),
      )
    )
      return code + " —";
    const decimals = Math.max(
      2,
      ...values.map((v) => v.split(".")[1]?.length ?? 0),
    );
    const sum = values.reduce((n, v) => {
      const [whole, part = ""] = v.split(".");
      return n + BigInt(whole + part.padEnd(decimals, "0"));
    }, 0n);
    const digits = String(sum).padStart(decimals + 1, "0");
    return (
      code + " " + digits.slice(0, -decimals) + "." + digits.slice(-decimals)
    );
  });
}

export function requestedPayouts(lines: Line[], useSaved = false) {
  return payoutGroups(lines, useSaved).join(" · ");
}

export function approvedTotal(lines: Line[], amounts: string[]) {
  let total = 0n;
  for (const [index, line] of lines.entries()) {
    const cents = equivalent(
      line.payout_currency && line.payout_currency !== "HKD"
        ? line
        : { ...line, currency: "HKD" },
      amounts[index],
    );
    if (cents === null) return "—";
    total += cents;
  }
  return hkd(total);
}
