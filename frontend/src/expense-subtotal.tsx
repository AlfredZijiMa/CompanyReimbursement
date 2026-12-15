import { payoutGroups, spent } from "./fx";
import type { Line } from "./types";

export function ExpenseAmounts({
  line,
  converted,
  zh,
}: {
  line: Line;
  converted: string;
  zh: boolean;
}) {
  const original = spent(line, converted);
  const hkd = "HKD " + converted;
  const payout =
    line.payout_currency && line.payout_currency !== "HKD" ? original : hkd;
  return (
    <span className="expense-amounts">
      <span>
        <small>{zh ? "消費金額" : "Amount spent"}</small>
        {original}
      </span>
      <span>
        <small>{zh ? "申請收取" : "Reimburse in"}</small>
        <strong>{payout}</strong>
      </span>
      <span>
        <small>{zh ? "折合港幣" : "HKD equivalent"}</small>
        {hkd}
      </span>
    </span>
  );
}

export function ExpenseSubtotal({
  lines,
  total,
  zh,
  saved,
}: {
  lines: Line[];
  total: string;
  zh: boolean;
  saved: boolean;
}) {
  if (!lines.length) return null;
  return (
    <div className="expense-subtotal" aria-live="polite" aria-atomic="true">
      <div>
        <span>{zh ? "按收款貨幣小計" : "Reimbursement subtotal"}</span>
        <strong>
          {payoutGroups(lines, saved).map((value) => (
            <span key={value}>{value}</span>
          ))}
        </strong>
      </div>
      <div className="review-claim-total">
        <span>{zh ? "折合港幣總額" : "Total HKD equivalent"}</span>
        <strong>HKD {total}</strong>
      </div>
    </div>
  );
}
