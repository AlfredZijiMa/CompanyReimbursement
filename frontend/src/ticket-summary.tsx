import { requestedPayouts } from "./fx";
import React, { useState } from "react";
import { createPortal, flushSync } from "react-dom";
import { api } from "./api";
import { Modal } from "./modal";
import {
  Ticket,
  approvalStatus,
  displayNumber,
  time,
  translator,
} from "./types";
import { TripResult, TripEvidence } from "./trip-expense";

export function PrintTicketSummary({ id, lang }: { id: number; lang: string }) {
  const zh = lang === "zh",
    label = zh ? "列印報銷摘要" : "Print ticket summary";
  const [open, setOpen] = useState(false),
    [loading, setLoading] = useState(false),
    [error, setError] = useState("");
  const [sheet, setSheet] = useState<Ticket | null>(null);
  async function print() {
    setLoading(true);
    setError("");
    try {
      const latest = await api<Ticket>("/tickets/" + id + "/summary");
      flushSync(() => {
        setSheet(latest);
        setOpen(false);
      });
      window.addEventListener("afterprint", () => setSheet(null), {
        once: true,
      });
      window.print();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }
  return (
    <>
      <button
        className="primary print-summary-action"
        onClick={() => {
          setError("");
          setOpen(true);
        }}
      >
        {label}
      </button>
      {open && (
        <Modal
          label={label}
          cancel={() => {
            if (!loading) setOpen(false);
          }}
        >
          <h2>{label}</h2>
          <p className="summary-warning">
            <strong>
              {zh
                ? "請將列印的報銷摘要連同紙本憑證一併交予會計部。"
                : "Hand the printed summary and your paper evidence to the Accounting department."}
            </strong>
          </p>
          <p className="summary-warning">
            <strong>
              {zh
                ? "如報銷單被退回，請於重新提交後列印最新版本。"
                : "If the ticket is returned, print the latest version after you resubmit it."}
            </strong>
          </p>
          {error && <p role="alert">{error}</p>}
          <div className="toolbar">
            <button
              className="primary"
              disabled={loading}
              onClick={() => void print()}
            >
              {zh ? "列印" : "Print"}
            </button>
            <button disabled={loading} onClick={() => setOpen(false)}>
              {zh ? "取消" : "Cancel"}
            </button>
          </div>
        </Modal>
      )}
      {sheet &&
        createPortal(<TicketCover ticket={sheet} lang={lang} />, document.body)}
    </>
  );
}

function TicketCover({ ticket: t, lang }: { ticket: Ticket; lang: string }) {
  const zh = lang === "zh",
    tr = translator(lang);
  const files = t.attachments.filter((a) => a.active);
  const tasks = t.tasks
    .filter((a) => a.workflow_revision === t.workflow_revision)
    .sort((a, b) => a.stage - b.stage);
  const submission = t.events
    .filter((e) => e.kind === "SUBMITTED" || e.kind === "RESUBMITTED")
    .at(-1);
  const notes = t.events.filter(
    (e) => e.kind === "COMMENT" || e.kind === "ACCOUNTING_CORRECTION",
  );
  const pages = Math.max(1, Math.ceil(t.lines.length / 20));
  return (
    <div className="ticket-cover">
      {Array.from({ length: pages }, (_, page) => (
        <article key={page}>
          <header>
            <strong>{t.company_name}</strong>
            <h1>{zh ? "報銷單摘要" : "Reimbursement ticket summary"}</h1>
            <b>#{displayNumber(t)}</b>
          </header>
          <p>
            {t.title} · {tr(t.claim_type)} · {zh ? "申請人" : "Applicant"}:{" "}
            {t.claimant} ({t.department})
          </p>
          <p>
            {zh ? "提交版本" : "Submission version"} {t.workflow_revision} ·{" "}
            {time(submission?.created_at || t.submitted_at)} ·{" "}
            {zh ? "更新" : "Updated"} {time(t.updated_at)} ·{" "}
            {approvalStatus(
              t.archived ? "Archived" : t.status,
              t.current_step,
              lang,
            )}
          </p>
          <p>
            <b>
              {zh ? "申報總額" : "Total claimed"} HKD {t.claimed_amount}
            </b>{" "}
            · {zh ? "核准總額" : "Approved total"}{" "}
            {t.approved_amount != null ? "HKD " + t.approved_amount : "—"}
          </p>
          {t.lines.some(
            (l) => l.payout_currency && l.payout_currency !== "HKD",
          ) && (
            <p>
              <b>
                {zh ? "申請收取" : "Requested payouts"}{" "}
                {requestedPayouts(t.lines)}
              </b>
              {!!t.approved_payouts?.length && (
                <>
                  {" "}
                  · {zh ? "核准收款" : "Approved payouts"}{" "}
                  {Object.entries(t.payouts ?? {})
                    .map(([code, value]) => code + " " + value)
                    .join(" · ")}
                </>
              )}
            </p>
          )}
          <h2>{zh ? "審批進度" : "Approval progress"}</h2>
          <ul className="cover-progress">
            {tasks.map((task) => {
              const actor =
                task.assigned_names[
                  task.assignees.indexOf(task.decision_actor ?? -1)
                ];
              return (
                <li key={task.id}>
                  <b>{tr(task.node)}</b> · {tr(task.status)} ·{" "}
                  {actor || task.assigned_names.join(", ")}
                  {task.decided_at && " · " + time(task.decided_at)}
                  {task.reason && " · " + task.reason}
                </li>
              );
            })}
          </ul>
          <h2>
            {zh ? "開支" : "Expenses"} {page * 20 + 1}–
            {Math.min((page + 1) * 20, t.lines.length)} / {t.lines.length}
          </h2>
          <table>
            <thead>
              <tr>
                {(zh
                  ? ["項", "日期", "說明／收款人", "金額 (HKD)", "憑證編號"]
                  : [
                      "#",
                      "Date",
                      "Description / payee",
                      "Amount (HKD)",
                      "Evidence ref.",
                    ]
                ).map((h) => (
                  <th key={h}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {t.lines.slice(page * 20, page * 20 + 20).map((l, i) => (
                <tr key={l.id}>
                  <td>{page * 20 + i + 1}</td>
                  <td>{l.date}</td>
                  <td>
                    {l.description}
                    {l.merchant && " · " + l.merchant}
                    {l.trip && (
                      <div>
                        <TripResult line={l} zh={zh} />{" "}
                        <TripEvidence line={l} zh={zh} />
                      </div>
                    )}
                    {l.currency !== "HKD" && (
                      <div>
                        {l.currency} {l.original_amount} × {l.rate} ·{" "}
                        {zh ? "收款" : "Payout"} {l.payout_currency || "HKD"}{" "}
                        {t.approved_payouts?.find((p) => p.id === l.id)?.amount}{" "}
                        {l.rate_file_id && (
                          <>
                            · {zh ? "匯率證明" : "Rate proof"} #
                            {files.findIndex((a) => a.id === l.rate_file_id) +
                              1}
                          </>
                        )}{" "}
                        {l.rate_reference}
                      </div>
                    )}
                  </td>
                  <td>{l.amount}</td>
                  <td>
                    {files
                      .flatMap((a, j) =>
                        a.line_ids.includes(l.id) ||
                        l.receipt_ids?.includes(a.id) ||
                        l.receipt_id === a.id
                          ? [j + 1]
                          : [],
                      )
                      .join(", ") || "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {page === pages - 1 && (
            <>
              <h2>
                {zh ? "紙本憑證核對清單" : "Paper evidence checklist"} (
                {files.length})
              </h2>
              {files.length ? (
                <ol className="cover-files">
                  {files.map((a, i) => (
                    <li key={a.id}>
                      <span className="paper-checkbox" aria-hidden="true" />
                      <span>
                        {i + 1}. {a.filename}
                      </span>
                    </li>
                  ))}
                </ol>
              ) : (
                <p>—</p>
              )}
              {notes.length > 0 && (
                <>
                  <h2>
                    {zh
                      ? "備註及會計更正"
                      : "Comments and Accounting corrections"}
                  </h2>
                  <ul>
                    {notes.map((e) => (
                      <li key={e.id}>
                        {time(e.created_at)} · {e.actor} ·{" "}
                        {e.kind === "COMMENT"
                          ? String(e.payload.text ?? "")
                          : "HKD " +
                            String(e.payload.before ?? "—") +
                            " → " +
                            String(e.payload.after ?? "—") +
                            " · " +
                            String(e.payload.reason ?? "")}
                      </li>
                    ))}
                  </ul>
                </>
              )}
              {t.signatures.length > 0 && (
                <>
                  <h2>{zh ? "簽收紀錄" : "Signature records"}</h2>
                  <ul>
                    {t.signatures.map((s) => (
                      <li key={s.id}>
                        {s.signed_date} · {s.verifier} · {s.reference}
                      </li>
                    ))}
                  </ul>
                </>
              )}
              {t.payments.length > 0 && (
                <>
                  <h2>{zh ? "付款紀錄" : "Payment records"}</h2>
                  <ul>
                    {t.payments.map((p) => (
                      <li key={p.id}>
                        {[
                          p.payment_date,
                          p.operator,
                          tr(p.status),
                          p.method,
                          "HKD " + p.amount,
                          p.reference,
                          p.evidence,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </>
          )}
        </article>
      ))}
    </div>
  );
}
