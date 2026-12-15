import { useEffect, useState } from "react";
import { api } from "./api";
import { Line } from "./types";
import { TripResult } from "./trip-expense";

export function TripPreview({
  id,
  lines,
  dirty,
  zh,
}: {
  id: number;
  lines: Line[];
  dirty: boolean;
  zh: boolean;
}) {
  const [preview, setPreview] = useState<{
    input: Line[];
    lines?: Line[];
    error?: string;
  }>();
  useEffect(() => {
    if (!dirty || !lines.length) return;
    let active = true;
    const timer = setTimeout(() => {
      api<{ lines: Line[] }>(`/tickets/${id}/trip-preview`, { lines })
        .then((result) => {
          if (active) setPreview({ input: lines, lines: result.lines });
        })
        .catch((e: Error) => {
          if (active) setPreview({ input: lines, error: e.message });
        });
    }, 350);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [id, lines, dirty]);
  if (!lines.length) return null;
  const calculated = dirty
    ? preview?.input === lines
      ? preview.lines
      : undefined
    : lines;
  if (!calculated)
    return (
      <p role="status">
        {(preview?.input === lines && preview.error) ||
          (zh ? "正在計算上限內金額…" : "Calculating caps…")}
      </p>
    );
  if (!calculated.some((l) => l.assessment)) return null;
  const cents = (amount: string) => Math.round(Number(amount) * 100);
  const claimed = calculated.reduce((sum, line) => sum + cents(line.amount), 0);
  const eligible = calculated.reduce(
    (sum, line) => sum + cents(line.assessment?.eligible ?? "0"),
    0,
  );
  return (
    <section className="trip-breakdown">
      <table>
        <caption>{zh ? "開支小計" : "Expense subtotals"}</caption>
        <thead>
          <tr>
            <th scope="col">{zh ? "開支" : "Expense"}</th>
            <th scope="col">{zh ? "申報金額" : "Claimed"}</th>
            <th scope="col">
              {zh ? "會計覆核前評估" : "Assessment before review"}
            </th>
          </tr>
        </thead>
        <tbody>
          {calculated.map((line, index) => (
            <tr key={line.id}>
              <th scope="row">
                {index + 1}. {line.description}
              </th>
              <td>HKD {Number(line.amount).toFixed(2)}</td>
              <td>
                <TripResult line={line} zh={zh} />
              </td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <th colSpan={2} scope="row">
              {zh ? "申報小計" : "Claimed subtotal"}
            </th>
            <td>HKD {(claimed / 100).toFixed(2)}</td>
          </tr>
          <tr>
            <th colSpan={2} scope="row">
              {zh ? "會計覆核前合資格小計" : "Eligible subtotal before review"}
            </th>
            <td>HKD {(eligible / 100).toFixed(2)}</td>
          </tr>
        </tfoot>
      </table>
      <p>
        {zh
          ? "會計將核對收據並確認報銷資格。"
          : "Accounting reviews the receipts and confirms eligibility."}
      </p>
    </section>
  );
}
