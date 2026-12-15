import { expect, it } from "vitest";
import {
  equivalent,
  hkd,
  requestedPayouts,
  payoutGroups,
  spent,
  approvedTotal,
} from "./fx";
import { newLine } from "./types";

it("rounds the HKD equivalent per expense before adding", () => {
  const line = {
    ...newLine(),
    currency: "USD",
    original_amount: "1.005",
    rate: "1",
  };
  expect(hkd(equivalent(line)! * 2n)).toBe("2.02");
  expect(
    hkd(equivalent({ ...line, original_amount: "10.005", rate: "7.8" })),
  ).toBe("78.04");
  expect(hkd(equivalent({ ...line, rate: "" }))).toBe("—");
});

it("groups payouts and keeps adjusted HKD entries separate from foreign conversions", () => {
  const usd = {
    ...newLine(),
    currency: "USD",
    payout_currency: "USD",
    original_amount: "10.005",
    rate: "7.8",
  };
  const lines = [usd, usd, { ...usd, payout_currency: "HKD" }];
  expect(requestedPayouts(lines)).toBe("USD 20.010 · HKD 78.04");
  expect(approvedTotal(lines, ["9.95", "0", "71.10"])).toBe("148.71");
});

it("shows separate CNY and HKD reimbursements with one HKD equivalent", () => {
  const cny = {
    ...newLine(),
    currency: "CNY",
    original_amount: "100",
    rate: "1.18",
    payout_currency: "CNY",
    amount: "118.00",
  };
  const eur = {
    ...newLine(),
    currency: "EUR",
    original_amount: "1",
    rate: "7.8",
    payout_currency: "HKD",
    amount: "7.80",
  };
  expect(spent(cny, cny.amount)).toBe("CNY 100.00");
  expect(spent(eur, eur.amount)).toBe("EUR 1.00");
  expect(payoutGroups([cny, eur])).toEqual(["CNY 100.00", "HKD 7.80"]);
  expect(hkd(equivalent(cny)! + equivalent(eur)!)).toBe("125.80");
  expect(payoutGroups([cny, { ...eur, rate: "" }])).toEqual([
    "CNY 100.00",
    "HKD —",
  ]);
  expect(payoutGroups([{ ...eur, rate: "" }], true)).toEqual(["HKD 7.80"]);
});
