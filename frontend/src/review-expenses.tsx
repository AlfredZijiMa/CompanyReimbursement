import { ExpenseSubtotal } from "./expense-subtotal";
import { spent } from "./fx";
import { Attachment, Line, Ticket, translator } from "./types";
import { TripEvidence, TripResult } from "./trip-expense";

export function ReviewExpenses({
  ticket,
  lang,
}: {
  ticket: Ticket;
  lang: string;
}) {
  const tr = translator(lang),
    zh = lang === "zh";
  const groups = new Map<
    string,
    { files: Attachment[]; lines: Line[]; cents: number }
  >();
  for (const line of ticket.lines) {
    const files = ticket.attachments.filter(
      (a) =>
        a.active && (a.line_ids.includes(line.id) || a.id === line.receipt_id),
    );
    const key = files.map((a) => a.id).join(",");
    const group = groups.get(key) ?? { files, lines: [], cents: 0 };
    group.lines.push(line);
    // Each stored HKD line amount has already been rounded to two decimals.
    group.cents += Math.round(Number(line.amount) * 100);
    groups.set(key, group);
  }
  return (
    <section className="review-expenses">
      <h2>
        {tr("Expenses")} ({ticket.lines.length})
      </h2>
      {!groups.size && <p>{zh ? "暫無開支。" : "No expenses yet."}</p>}
      {Array.from(groups, ([key, group]) => (
        <div className="receipt-breakdown" key={key}>
          <div className="receipt-heading">
            {zh ? "收據" : "Receipt"}
            {group.files.length ? (
              group.files.map((file) => (
                <a
                  key={file.id}
                  target="_blank"
                  rel="noopener noreferrer"
                  href={`/api/v1/tickets/${ticket.id}/files/${file.id}?view=1&lang=${lang}`}
                >
                  {file.filename} <span aria-hidden="true">↗</span>
                </a>
              ))
            ) : (
              <span>{zh ? "未連結收據" : "No linked receipt"}</span>
            )}
          </div>
          <table
            aria-label={
              group.files.map((f) => f.filename).join(", ") || tr("Expenses")
            }
          >
            <thead>
              <tr>
                <th>{tr("Date")}</th>
                <th>{tr("Description")}</th>
                <th>{tr("Merchant / payee")}</th>
                <th>{tr("HKD amount")}</th>
              </tr>
            </thead>
            <tbody>
              {group.lines.map((line) => (
                <tr key={line.id}>
                  <td>{line.date || "—"}</td>
                  <td>
                    <strong>{line.description || "—"}</strong>
                    {line.assessment && (
                      <>
                        <TripResult line={line} zh={zh} />
                        <TripEvidence line={line} zh={zh} />
                      </>
                    )}
                    {line.currency && line.currency !== "HKD" && (
                      <small>
                        {tr("Original amount")} · {line.currency}{" "}
                        {line.original_amount}
                        {" · "}
                        {tr("Rate (HKD per unit)")} · {line.rate}
                        {" · "}
                        {zh ? "收款" : "Payout"}{" "}
                        {line.payout_currency && line.payout_currency !== "HKD"
                          ? spent(line, line.amount)
                          : "HKD " + line.amount}
                        {line.rate_file_id && (
                          <>
                            {" "}
                            · {zh ? "匯率證明" : "Rate proof"}{" "}
                            {
                              ticket.attachments.find(
                                (a) => a.id === line.rate_file_id,
                              )?.filename
                            }
                          </>
                        )}
                        {line.rate_reference && (
                          <>
                            {" "}
                            · {tr("Rate evidence / reference")} ·{" "}
                            {line.rate_reference}
                          </>
                        )}
                      </small>
                    )}
                  </td>
                  <td>{line.merchant || "—"}</td>
                  <td>{line.amount}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th scope="row" colSpan={3}>
                  {zh ? "收據小計" : "Receipt subtotal"}
                </th>
                <td>HKD {(group.cents / 100).toFixed(2)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      ))}
      <ExpenseSubtotal
        lines={ticket.lines}
        total={ticket.claimed_amount}
        zh={zh}
        saved
      />
    </section>
  );
}
