import { ExpenseAmounts, ExpenseSubtotal } from "./expense-subtotal";
import { equivalent, hkd, requestedPayouts, approvedTotal } from "./fx";
import { ReviewExpenses } from "./review-expenses";
import { TripFields } from "./trip-expense";
import { TripPreview } from "./trip-preview";
import { PrintTicketSummary } from "./ticket-summary";
import { ArrangerPicker, type Arranger } from "./arranger-picker";
import { useConfirmation } from "./confirmation";
import React, { useState, useEffect, useRef } from "react";
import { flushSync } from "react-dom";
import { useBlocker } from "react-router-dom";
import { api } from "./api";
import {
  ticketLabel,
  displayNumber,
  Ticket,
  User,
  approvalStatus,
  translator,
  types,
  time,
  newLine,
  Line,
} from "./types";
import { UploadQueue } from "./files";
import { Modal } from "./modal";
const commonCurrencies = [
  "HKD",
  "CNY",
  "USD",
  "EUR",
  "GBP",
  "JPY",
  "SGD",
  "TWD",
  "AUD",
  "CAD",
  "CHF",
  "KRW",
  "MOP",
  "MYR",
  "THB",
];

const requiredMark = (
  <span className="required-mark" aria-hidden="true">
    *{" "}
  </span>
);

const fileIconPaths = {
  preview:
    "M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0z",
  download: "M12 3v12m-5-5 5 5 5-5 M4 16v4h16v-4",
  select: "M3 12l6 6L21 6",
  link: "M10 13a4 4 0 0 0 6 0l3-3a4 4 0 0 0-6-6l-2 2 M14 11a4 4 0 0 0-6 0l-3 3a4 4 0 0 0 6 6l2-2",
  replace: "M3 8h15l-4-4 M21 16H6l4 4",
  remove: "M3 6h18 M9 6V3h6v3 M6 6l1 15h10l1-15 M10 10v7m4-7v7",
  retry: "M3 4v6h6 M4 9a8 8 0 1 1 0 7",
};
function FileIcon({ name }: { name: keyof typeof fileIconPaths }) {
  return (
    <svg
      aria-hidden="true"
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={fileIconPaths[name]} />
    </svg>
  );
}
function fileActionLabel(action: string, filename: string) {
  return { title: action, "aria-label": action + " · " + filename };
}

function ActionPanel({
  dialogTitle,
  cancel,
  children,
}: {
  dialogTitle?: string;
  cancel: () => void;
  children: React.ReactNode;
}) {
  const panel = <section className="action-form">{children}</section>;
  return dialogTitle ? (
    <Modal label={dialogTitle} cancel={cancel}>
      {panel}
    </Modal>
  ) : (
    panel
  );
}

function DecisionIcon({ returning = false }: { returning?: boolean }) {
  return (
    <svg
      aria-hidden="true"
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.4"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path
        d={
          returning ? "m9 4-6 6 6 6 M4 10h10a6 6 0 0 1 6 6v3" : "m4 12 5 5L20 6"
        }
      />
    </svg>
  );
}

function WorkflowStatus({
  status,
  lang,
  node,
}: {
  status: string;
  lang: string;
  node?: string;
}) {
  const labels: Record<string, [string, string]> = {
    Pending: ["Awaiting approval", "待審批"],
    Waiting: ["Waiting for earlier steps", "等待前序步驟完成"],
    Returned: ["Returned for changes", "已退回修改"],
    Paused: ["Awaiting resubmission", "等待重新提交"],
    Exempt: ["Review waived", "已豁免審批"],
  };
  const text =
    status === "Pending" &&
    (node === "Accounting" || node === "Final Accounting")
      ? approvalStatus("Pending approval", node, lang)
      : (labels[status]?.[lang === "zh" ? 1 : 0] ?? translator(lang)(status));
  return (
    <span className="workflow-status" data-status={status}>
      {text}
    </span>
  );
}

function ExpenseAmount({
  line,
  lang,
  updateLine,
}: {
  line: Line;
  lang: string;
  updateLine: (key: keyof Line, value: string) => void;
}) {
  const tr = translator(lang);
  const [custom, setCustom] = useState(
    !commonCurrencies.includes(line.currency || "HKD"),
  );
  const amountKey = line.currency === "HKD" ? "amount" : "original_amount";
  return (
    <div>
      <label htmlFor="expense-amount">
        {requiredMark}
        {lang === "zh" ? "消費金額及貨幣" : "Amount spent and currency"}
      </label>
      <div className="expense-money">
        <select
          aria-label={tr("Currency")}
          value={custom ? "other" : line.currency || "HKD"}
          onChange={(e) => {
            const code = e.target.value;
            setCustom(code === "other");
            if (code !== "other") updateLine("currency", code);
          }}
        >
          {commonCurrencies.map((code) => (
            <option key={code}>{code}</option>
          ))}
          <option value="other">{lang === "zh" ? "其他…" : "Other…"}</option>
        </select>
        {custom && (
          <input
            className="currency-code"
            aria-label={lang === "zh" ? "貨幣代碼" : "Currency code"}
            maxLength={3}
            value={line.currency}
            onFocus={(e) => e.target.select()}
            onChange={(e) =>
              updateLine("currency", e.target.value.toUpperCase())
            }
          />
        )}
        <input
          required
          id="expense-amount"
          inputMode="decimal"
          placeholder="0.00"
          aria-label={tr(
            amountKey === "amount" ? "HKD amount" : "Original amount",
          )}
          value={line[amountKey]}
          onChange={(e) => updateLine(amountKey, e.target.value)}
        />
      </div>
    </div>
  );
}

export function TicketDetail({
  id,
  user,
  lang,
  close,
  backLabel,
}: {
  id: number;
  user: User;
  lang: string;
  close: () => void;
  backLabel: string;
}) {
  const confirmAction = useConfirmation();
  const tr = translator(lang),
    [ticket, setTicket] = useState<Ticket | null>(null),
    [dirty, setDirty] = useState(false),
    [selectedIndex, setSelected] = useState(0),
    [upload, setUpload] = useState<File[] | null>(null),
    [replacement, setReplacement] = useState<number | undefined>(),
    [resume, setResume] = useState<Ticket["uploads"][number] | undefined>(),
    [error, setError] = useState(""),
    [saving, setBusy] = useState(false),
    [exit, setExit] = useState(false),
    [action, setAction] = useState(""),
    [form, setForm] = useState<Record<string, any>>({}),
    [operators, setOperators] = useState<{ id: number; username: string }[]>(
      [],
    ),
    [arrangers, setArrangers] = useState<Arranger[]>([]);
  const [dropIndex, setDropIndex] = useState<number | null>(null);
  const [collapsed, setCollapsed] = useState(false);
  const [uploadLine, setUploadLine] = useState<string>();
  const savedClaimType = useRef<string | undefined>(undefined);
  const filePicker = useRef<HTMLInputElement>(null);
  const pickIntent = useRef<{
    replaceId?: number;
    job?: Ticket["uploads"][number];
    lineId?: string;
  }>({});
  const uploadOpener = useRef<HTMLElement | null>(null);
  const dropDepth = useRef(0);
  const [draggingFiles, setDraggingFiles] = useState(false);
  const exitBypass = useRef(false);
  const categoryDrafts = useRef(new Map<string, Record<string, string>>());
  const provisional = ticket?.provisional === true;
  const selected = Math.max(
    0,
    Math.min(selectedIndex, (ticket?.lines.length ?? 0) - 1),
  );
  const busy = saving || !!upload;
  const warnOnExit = dirty || provisional;
  const blocker = useBlocker(
    () => (!!upload || warnOnExit) && !exitBypass.current,
  );
  const leave = () => {
    exitBypass.current = true;
    setDirty(false);
    if (blocker.state === "blocked") blocker.proceed();
    else close();
  };
  useEffect(() => {
    if (blocker.state === "blocked") {
      if (upload) {
        blocker.reset();
        setError(
          lang === "zh"
            ? "請先完成或取消上傳。"
            : "Finish or cancel the upload before leaving.",
        );
      } else setExit(true);
    }
  }, [blocker.state, upload, lang]);
  const refresh = async () => {
    const t = await api<Ticket>("/tickets/" + id);
    savedClaimType.current = t.claim_type;
    setTicket(t);
    setError("");
  };
  useEffect(() => {
    void refresh().catch((e) => setError(e.message));
  }, [id]);
  useEffect(() => {
    if (ticket?.claim_type === "Commuting" && ticket.permissions.edit)
      void api<{ users: Arranger[] }>("/arrangers")
        .then((r) => setArrangers(r.users))
        .catch((e) => setError(e.message));
  }, [ticket?.claim_type, ticket?.permissions.edit]);
  useEffect(() => {
    const guard = (e: BeforeUnloadEvent) => {
      if (warnOnExit || upload) {
        e.preventDefault();
        e.returnValue = true;
      }
    };
    window.addEventListener("beforeunload", guard);
    return () => window.removeEventListener("beforeunload", guard);
  }, [warnOnExit, upload]);
  const perform = async (path: string, data: Record<string, unknown>) => {
    if (!ticket) return;
    setBusy(true);
    setError("");
    try {
      const t = await api<Ticket>(`/tickets/${id}${path}`, {
        ...data,
        revision: ticket.revision,
      });
      savedClaimType.current = t.claim_type;
      setTicket(t);
      setDirty(false);
      setAction("");
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  };
  const missingLine =
    ticket?.lines.findIndex(
      (l) =>
        !l.date ||
        !l.description?.trim() ||
        (ticket.claim_type === "Trip / Car" && !l.trip?.category) ||
        !(Number(l.currency === "HKD" ? l.amount : l.original_amount) > 0) ||
        (l.currency !== "HKD" &&
          (!(Number(l.rate) > 0) ||
            !equivalent(l) ||
            !/^[A-Z]{3}$/.test(l.currency))),
    ) ?? -1;
  const missingHeader =
    ticket && ticket.claim_type === "Commuting" && !ticket.arranger_id;
  const cannotSave = !!missingHeader || missingLine >= 0;
  const save = (forUpload = false) => {
    if (cannotSave && !forUpload) {
      if (missingLine >= 0) setSelected(missingLine);
      setError(
        lang === "zh"
          ? "請先填妥標有 * 的必填欄位。"
          : "Complete the fields marked * before saving.",
      );
      return false;
    }
    return perform("", {
      company_id: ticket!.company_id,
      claim_type: ticket!.claim_type,
      lines: ticket!.lines,
      arranger_id: ticket!.arranger_id,
      for_upload: forUpload,
    });
  };
  const change = (patch: Partial<Ticket>) => {
    setTicket((t) => {
      if (!t) return t;
      if (patch.claim_type && t.draft_day && !t.ticket_number) {
        const number = [
          "DRAFT",
          t.draft_day,
          t.draft_sequence,
          t.claimant,
          patch.claim_type,
        ]
          .filter((value) => value != null)
          .join("-");
        return { ...t, ...patch, draft_number: number, title: "#" + number };
      }
      return { ...t, ...patch };
    });
    setDirty(true);
  };
  const pickFiles = (
    button: HTMLElement,
    replaceId?: number,
    job?: Ticket["uploads"][number],
    lineId?: string,
  ) => {
    const picker = filePicker.current;
    if (!picker || busy) return;
    pickIntent.current = { replaceId, job, lineId };
    uploadOpener.current = button;
    picker.multiple = !replaceId && !job;
    picker.click();
  };
  const openUpload = async (
    files: File[],
    replaceId?: number,
    job?: Ticket["uploads"][number],
    lineId?: string,
  ) => {
    if (!files.length || busy || upload || (dirty && !(await save(true))))
      return;
    setUploadLine(lineId);
    setReplacement(replaceId);
    setResume(job);
    setUpload(files);
  };
  const openAction = (name: string, extra = {}) => {
    setError("");
    setAction(name);
    setForm({
      date: new Date().toLocaleDateString("en-CA", {
        timeZone: "Asia/Hong_Kong",
      }),
      ...extra,
    });
  };
  const field = (name: string, label: string, type = "text") => (
    <label>
      {tr(label)}
      <input
        type={type}
        value={form[name] ?? ""}
        required
        onChange={(e) => setForm({ ...form, [name]: e.target.value })}
      />
    </label>
  );
  if (!ticket)
    return (
      <section>
        <p role={error ? "alert" : "status"}>{error || tr("Loading…")}</p>
        <button
          onClick={() => void refresh().catch((e) => setError(e.message))}
        >
          {tr("Retry")}
        </button>
        <button onClick={close}>{tr("Close")}</button>
      </section>
    );
  function continueEditing() {
    if (busy) return;
    setExit(false);
    if (blocker.state === "blocked") blocker.reset();
  }
  const editable = ticket.permissions.edit,
    scope = ticket.return_scope;
  const can = (name: string) =>
    editable && (!scope || scope.fields.includes(name));
  const line = ticket.lines[selected];
  const receipts = ticket.attachments.filter((a) => a.active);
  const lineReceipts = line
    ? receipts.filter((a) => a.line_ids.includes(line.id))
    : [];
  const receiptIds = line?.receipt_ids ?? lineReceipts.map((a) => a.id);
  const zh = lang === "zh";
  const needsProof = ticket.lines.findIndex(
    (l) =>
      l.currency !== "HKD" &&
      !receipts.some(
        (a) =>
          a.id === l.rate_file_id &&
          (l.receipt_ids?.includes(a.id) ?? a.line_ids.includes(l.id)),
      ),
  );
  const hasForeign = ticket.lines.some(
    (l) => l.payout_currency && l.payout_currency !== "HKD",
  );
  const remaining = ticket.remaining_payouts ?? {};
  const preview = ticket.lines.reduce<bigint | null>((sum, l) => {
    const cents = equivalent(l);
    return sum === null || cents === null ? null : sum + cents;
  }, 0n);
  const savedAmounts = !(editable && dirty);
  const claimTotal = savedAmounts ? ticket.claimed_amount : hkd(preview);
  const canReorder =
    can("lines") && !scope?.line_ids.length && ticket.lines.length > 1;
  function moveExpense(from: number, to: number) {
    if (
      !ticket ||
      !canReorder ||
      busy ||
      from === to ||
      to < 0 ||
      to >= ticket.lines.length
    )
      return;
    const lines = [...ticket.lines];
    lines.splice(to, 0, ...lines.splice(from, 1));
    setSelected(lines.findIndex((item) => item.id === line.id));
    change({ lines });
  }
  function targetRow(event: React.PointerEvent<HTMLElement>) {
    const row = document
      .elementFromPoint(event.clientX, event.clientY)
      ?.closest<HTMLElement>("li[data-index]");
    return row && row.parentElement === event.currentTarget.closest("ol")
      ? Number(row.dataset.index)
      : null;
  }
  function renderGrip(index: number) {
    return (
      <div className="expense-order">
        <span
          className="expense-grip"
          aria-hidden="true"
          title={lang === "zh" ? "拖曳排序" : "Drag to reorder"}
          onPointerDown={(event) => {
            if (busy || !event.isPrimary || event.button !== 0) return;
            event.currentTarget.setPointerCapture(event.pointerId);
            setDropIndex(index);
          }}
          onPointerMove={(event) => {
            if (event.currentTarget.hasPointerCapture(event.pointerId))
              setDropIndex(targetRow(event));
          }}
          onPointerUp={(event) => {
            if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
            const target = targetRow(event);
            setDropIndex(null);
            if (target !== null) moveExpense(index, target);
          }}
          onLostPointerCapture={() => setDropIndex(null)}
        >
          <svg width="14" height="20" viewBox="0 0 14 20" fill="currentColor">
            <path d="M2 3h3v3H2zm7 0h3v3H9zM2 9h3v3H2zm7 0h3v3H9zM2 15h3v3H2zm7 0h3v3H9z" />
          </svg>
        </span>
        <div className="expense-moves">
          {[-1, 1].map((delta) => {
            const label =
              lang === "zh"
                ? `${delta < 0 ? "上移" : "下移"}第 ${index + 1} 項開支`
                : `Move expense ${index + 1} ${delta < 0 ? "up" : "down"}`;
            return (
              <button
                key={delta}
                type="button"
                disabled={busy || !ticket?.lines[index + delta]}
                aria-label={label}
                title={label}
                onClick={() => moveExpense(index, index + delta)}
              >
                {delta < 0 ? "↑" : "↓"}
              </button>
            );
          })}
        </div>
      </div>
    );
  }
  const canLine =
    can("lines") &&
    (!scope?.line_ids.length || scope.line_ids.includes(line?.id));
  const removeExpense = async (index: number) => {
    const number = index + 1;
    const message =
      lang === "zh"
        ? `移除第 ${number} 項開支？`
        : `Remove expense ${number} from this ticket?`;
    if (!(await confirmAction(message))) return;
    const remaining = ticket.lines.filter((_, i) => i !== index);
    change({ lines: remaining });
    setSelected(
      index < selected
        ? selected - 1
        : Math.min(selected, Math.max(0, remaining.length - 1)),
    );
  };
  const tasks = ticket.tasks.filter(
    (t) =>
      ticket.status !== "Draft" &&
      t.workflow_revision === ticket.workflow_revision,
  );
  const stages = new Map<number, typeof tasks>();
  tasks.forEach((task, index) => {
    const stage = task.stage ?? index;
    stages.set(stage, [...(stages.get(stage) ?? []), task]);
  });
  const approvalComplete = [
    "Awaiting payment",
    "Payment in progress",
    "Paid",
  ].includes(ticket.status);
  const returns = ticket.events.filter((e) => e.kind === "RETURNED");
  const lastReturn = returns[returns.length - 1];
  const previousReturns = scope ? returns.slice(0, -1) : returns;
  const restartNotice =
    lang === "zh"
      ? "申請人重新提交後，審批會由第一步重新開始。"
      : "Approval restarts from the first step when the applicant resubmits.";
  const reviewDecision = [
    "Approve",
    "Confirm ready for payment",
    "Return",
  ].includes(action);
  const decisionTitle =
    action === "Return"
      ? lang === "zh"
        ? "確認退回修改"
        : "Confirm return for changes"
      : action === "Approve"
        ? lang === "zh"
          ? "確認批准"
          : "Confirm approval"
        : tr(action);
  const applicantStep = ticket.status === "Returned" || !tasks.length;
  const assigned = tasks.filter(
    (t) =>
      t.status === "Pending" &&
      t.assignees.includes(user.id) &&
      ticket.claimant_id !== user.id &&
      ticket.status === "Pending approval",
  );
  const canEvidence =
    can("attachments") ||
    (ticket.status === "Awaiting payment" &&
      ticket.claimant_id !== user.id &&
      ticket.permissions.accounting);
  const patchLine = (patch: Partial<Line>) =>
    change({
      lines: ticket.lines.map((l, i) =>
        i === selected ? { ...l, ...patch } : l,
      ),
    });
  const updateLine = (key: keyof Line, value: string) =>
    key === "currency" && value !== line.currency
      ? patchLine({
          currency: value,
          rate: "",
          rate_reference: "",
          rate_file_id: undefined,
          payout_currency: "HKD",
          amount: value === "HKD" ? line.original_amount : "",
          original_amount:
            line.currency === "HKD" ? line.amount : line.original_amount,
        })
      : patchLine({ [key]: value });
  const reviewLayout = !editable && ticket.claimant_id !== user.id;
  const approvalProgress = (
    <section className="workflow-panel approval-progress">
      <h2>{lang === "zh" ? "審批進度" : "Approval progress"}</h2>
      <ol
        className="approval-flow"
        aria-label={lang === "zh" ? "審批進度" : "Approval progress"}
      >
        {[...stages.entries()]
          .sort(([a], [b]) => a - b)
          .map(([stage, group], index) => {
            const done = group.every(
              (t) => t.status === "Approved" || t.status === "Exempt",
            );
            const returned = group.some((t) => t.status === "Returned");
            const current =
              ticket.status === "Pending approval" &&
              group.some((t) => t.status === "Pending");
            return (
              <li
                key={stage}
                data-state={
                  returned
                    ? "returned"
                    : done
                      ? "done"
                      : current
                        ? "current"
                        : "waiting"
                }
                aria-current={current ? "step" : undefined}
              >
                <span className="flow-marker" aria-hidden="true">
                  {returned ? "↩" : done ? "✓" : index + 1}
                </span>
                <strong>
                  {group.length === 1
                    ? tr(group[0].node)
                    : lang === "zh"
                      ? "並行審批"
                      : "Parallel review"}
                </strong>
                {group.map((t) => (
                  <div className="flow-review" key={t.id}>
                    {group.length > 1 && <b>{tr(t.node)}</b>}
                    <div className="flow-status-line">
                      <WorkflowStatus
                        node={t.node}
                        status={
                          ticket.status === "Returned" &&
                          ["Pending", "Waiting"].includes(t.status)
                            ? "Paused"
                            : t.status
                        }
                        lang={lang}
                      />
                      <span>{t.assigned_names.join(", ")}</span>
                    </div>
                    {t.decided_at && <small>{time(t.decided_at)}</small>}
                    {t.reason && <div>{t.reason}</div>}
                    {t.carried_from && <small>↳ #{t.carried_from}</small>}
                  </div>
                ))}
              </li>
            );
          })}
        {(applicantStep || approvalComplete) && (
          <li
            data-state={ticket.status === "Paid" ? "done" : "current"}
            aria-current="step"
          >
            <span className="flow-marker" aria-hidden="true">
              {ticket.status === "Paid" ? "✓" : stages.size + 1}
            </span>
            <strong>
              {applicantStep
                ? tr("Applicant")
                : lang === "zh"
                  ? "付款"
                  : "Payment"}
            </strong>
            <div className="flow-review flow-status-line">
              <WorkflowStatus status={ticket.status} lang={lang} />
              {applicantStep && <span>{ticket.claimant}</span>}
            </div>
          </li>
        )}
      </ol>
    </section>
  );
  return (
    <section className="ticket-detail">
      <h1 className="ticket-name">
        {(ticket.draft_day && !ticket.ticket_number) ||
        ticket.claim_type === savedClaimType.current
          ? ticket.title
          : [displayNumber(ticket), ticket.claimant, ticket.claim_type].join(
              "-",
            )}
      </h1>
      <div className="toolbar">
        <button
          disabled={busy}
          onClick={() => (warnOnExit ? setExit(true) : close())}
        >
          ← {backLabel}
        </button>
        <span>#{displayNumber(ticket)}</span>
        <span
          className="status"
          data-status={ticket.archived ? "Archived" : ticket.status}
        >
          {approvalStatus(
            ticket.archived ? "Archived" : ticket.status,
            ticket.current_step || "",
            lang,
          )}
        </span>
        {ticket.status === "Paid" &&
          !ticket.archived &&
          ticket.claimant_id === user.id && (
            <button
              className="primary archive-ticket"
              disabled={busy}
              onClick={async () => {
                const label = "#" + displayNumber(ticket);
                if (
                  await confirmAction(
                    lang === "zh"
                      ? `封存已付款的報銷單 ${label}？你之後仍可在「已封存」分頁查看此單。`
                      : `Archive paid ticket ${label}? You can still view it in the Archived tab.`,
                  )
                )
                  await perform("/archive", {});
              }}
            >
              <svg
                aria-hidden="true"
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinejoin="round"
              >
                <rect x="3" y="4" width="18" height="5" rx="1" />
                <path d="M5 9v11h14V9M9 13h6" />
              </svg>
              {lang === "zh" ? "封存報銷單" : "Archive ticket"}
            </button>
          )}
        {!!ticket.retry_required && (
          <strong>{lang === "zh" ? "需要重試付款" : "Retry required"}</strong>
        )}
      </div>
      <div className="detail-summary">
        <div className="ticket-classification">
          <label className="ticket-company">
            {lang === "zh" ? "公司" : "Company"}
            {editable && requiredMark}
            {can("company_id") || (editable && !ticket.company_id) ? (
              <select
                required
                disabled={busy}
                value={ticket.company_id ?? ""}
                onChange={(e) => {
                  const id = Number(e.target.value);
                  change({
                    company_id: id,
                    company_name: ticket.companies?.find((c) => c.id === id)
                      ?.name,
                  });
                }}
              >
                <option value="" disabled>
                  {lang === "zh" ? "請選擇公司" : "Select a company"}
                </option>
                {ticket.companies?.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.id === ticket.company_id
                      ? ticket.company_name || c.name
                      : c.name}
                  </option>
                ))}
              </select>
            ) : (
              <strong>{ticket.company_name || "—"}</strong>
            )}
          </label>
          <label className="ticket-company">
            {lang === "zh" ? "申報類型" : "Claim type"}
            {reviewLayout ? (
              <span className="review-type">{tr(ticket.claim_type)}</span>
            ) : (
              <select
                className="ticket-type"
                aria-label={tr("Type")}
                data-type={ticket.claim_type}
                disabled={busy || !can("claim_type")}
                value={ticket.claim_type}
                onChange={(e) => change({ claim_type: e.target.value })}
              >
                {types.map((t) => (
                  <option key={t} value={t} data-type={t}>
                    {tr(t)}
                  </option>
                ))}
              </select>
            )}
          </label>
        </div>
        <dl
          className={
            reviewLayout ? "ticket-context review-context" : "ticket-context"
          }
        >
          {reviewLayout && (
            <div className="reviewer-role">
              <dt>{lang === "zh" ? "你的審批角色" : "Your review role"}</dt>
              <dd>
                {assigned.length
                  ? assigned.map((task) => tr(task.node)).join(", ")
                  : lang === "zh"
                    ? "僅供檢視"
                    : "View only"}
              </dd>
            </div>
          )}
          <div>
            <dt>{tr("Applicant")}</dt>
            <dd>{ticket.claimant}</dd>
          </div>
          <div>
            <dt>{tr("Department")}</dt>
            <dd>{ticket.department}</dd>
          </div>
          <div>
            <dt>{tr("Current step")}</dt>
            <dd>{tr(ticket.current_step || ticket.status)}</dd>
          </div>
          {!reviewLayout && (
            <div>
              <dt>{tr("Claimed HKD")}</dt>
              <dd>{claimTotal}</dd>
            </div>
          )}
          {hasForeign && (
            <div>
              <dt>{zh ? "申請收取" : "Requested payouts"}</dt>
              <dd>{requestedPayouts(ticket.lines, savedAmounts)}</dd>
            </div>
          )}
          {hasForeign && !editable && ticket.approved_amount && (
            <div>
              <dt>{zh ? "核准收款" : "Approved payouts"}</dt>
              <dd>
                {Object.entries(ticket.payouts ?? {})
                  .map(([code, amount]) => code + " " + amount)
                  .join(" · ")}
              </dd>
            </div>
          )}
          <div>
            <dt>{tr("Approved HKD")}</dt>
            <dd>{ticket.approved_amount || "—"}</dd>
          </div>
          {reviewLayout && ticket.submitted_at && (
            <div>
              <dt>{tr("Submitted")}</dt>
              <dd>{time(ticket.submitted_at)}</dd>
            </div>
          )}
          {reviewLayout && ticket.claim_type === "Commuting" && (
            <div>
              <dt>{tr("Arranger")}</dt>
              <dd>
                {tasks
                  .find((t) => t.node === "Arranger")
                  ?.assigned_names.join(", ") ||
                  (ticket.arranger_id ? "#" + ticket.arranger_id : "—")}
              </dd>
            </div>
          )}
        </dl>
        {!reviewLayout && ticket.claim_type === "Commuting" && (
          <section
            className="commuting-arranger"
            aria-labelledby="arranger-heading"
          >
            <h2 id="arranger-heading">
              {requiredMark}
              {tr("Arranger")}{" "}
              {editable && <small>{lang === "zh" ? "必填" : "Required"}</small>}
            </h2>
            {can("arranger_id") || can("claim_type") ? (
              <ArrangerPicker
                key={ticket.id}
                users={arrangers}
                selected={
                  arrangers.find((a) => a.id === ticket.arranger_id)
                    ?.username ||
                  (ticket.arranger_id ? "#" + ticket.arranger_id : "")
                }
                disabled={busy}
                zh={lang === "zh"}
                choose={(arranger_id) => change({ arranger_id })}
              />
            ) : (
              <span>
                {ticket.tasks
                  .find(
                    (t) =>
                      t.node === "Arranger" &&
                      t.workflow_revision === ticket.workflow_revision,
                  )
                  ?.assigned_names.join(", ") ||
                  arrangers.find((a) => a.id === ticket.arranger_id)
                    ?.username ||
                  (ticket.arranger_id ? "#" + ticket.arranger_id : "—")}
              </span>
            )}
            {editable && !ticket.arranger_id && (
              <p id="arranger-warning" role="status">
                {lang === "zh"
                  ? "請先選擇安排人，再儲存草稿。"
                  : "Select an arranger before saving this draft."}
              </p>
            )}
          </section>
        )}
        {!reviewLayout && approvalProgress}
      </div>
      {error && !reviewDecision && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {scope && (
        <div className="notice">
          <strong>{tr("Return reason")}</strong>
          {lastReturn && (
            <small>
              {" "}
              · {lastReturn.actor} · {time(lastReturn.created_at)}
            </small>
          )}
          <p className="return-comment">
            {ticket.return_reasons?.find(
              (r) => r.code === scope.reason_category,
            )?.[lang === "zh" ? "zh" : "en"] ?? scope.reason}
          </p>
          {scope.reason_category === "other" && (
            <p className="return-comment">{scope.reason}</p>
          )}
          <p>
            {tr("Affected fields")}: {scope.fields.map(tr).join(", ")} ·{" "}
            {restartNotice}
          </p>
        </div>
      )}
      {previousReturns.length > 0 && (
        <details className="notice">
          <summary>
            {lang === "zh" ? "先前的退回意見" : "Previous return comments"} (
            {previousReturns.length})
          </summary>
          {previousReturns.map((e) => (
            <div key={e.id}>
              <small>
                {e.actor} · {time(e.created_at)}
              </small>
              <p className="return-comment">{String(e.payload.reason ?? "")}</p>
            </div>
          ))}
        </details>
      )}
      {reviewLayout && <ReviewExpenses ticket={ticket} lang={lang} />}
      <div className={reviewLayout ? "review-files" : "expense-columns"}>
        {!reviewLayout && (
          <section>
            <div className="section-heading">
              <h2>
                {tr("Expenses")} ({ticket.lines.length})
              </h2>
              <strong className="ticket-limit">
                {lang === "zh" ? "每張單最多 50 項" : "Max 50 per ticket"}
              </strong>
            </div>
            <ol className="expense-list" aria-label={tr("Expenses")}>
              {ticket.lines.map((l, i) => (
                <li
                  className="expense-row"
                  key={l.id}
                  data-index={i}
                  data-target={dropIndex === i || undefined}
                >
                  {canReorder && renderGrip(i)}
                  <button
                    className={
                      "expense-card " +
                      (i === selected && !collapsed ? "selected" : "")
                    }
                    aria-expanded={i === selected && !collapsed}
                    onClick={(event) => {
                      const button = event.currentTarget;
                      const top = button.getBoundingClientRect().top;
                      flushSync(() => {
                        setCollapsed(i === selected && !collapsed);
                        setSelected(i);
                      });
                      const shift = button.getBoundingClientRect().top - top;
                      if (Math.abs(shift) > 1)
                        window.scrollBy({ top: shift, behavior: "instant" });
                    }}
                  >
                    <span>
                      {i + 1}. {l.description || tr("Expense details")}
                      {l.date && " · " + l.date}
                    </span>
                    <ExpenseAmounts
                      line={l}
                      converted={savedAmounts ? l.amount : hkd(equivalent(l))}
                      zh={zh}
                    />
                    <span className="disclosure-action">
                      {i === selected && !collapsed
                        ? lang === "zh"
                          ? "收起詳情"
                          : "Hide details"
                        : lang === "zh"
                          ? "展開詳情"
                          : "Show details"}
                    </span>
                  </button>
                  {can("lines") &&
                    (!scope?.line_ids.length ||
                      scope.line_ids.includes(l.id)) && (
                      <button
                        type="button"
                        className="remove-expense"
                        disabled={busy}
                        aria-label={tr("Remove expense") + " " + (i + 1)}
                        title={tr("Remove expense")}
                        onClick={() => void removeExpense(i)}
                      >
                        <svg
                          aria-hidden="true"
                          width="18"
                          height="18"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.7"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        >
                          <path d="M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7" />
                        </svg>
                      </button>
                    )}
                  {line && i === selected && !collapsed && (
                    <fieldset key={line.id} disabled={!canLine || busy}>
                      {canEvidence && (
                        <button
                          type="button"
                          className="primary"
                          onClick={(e) =>
                            pickFiles(
                              e.currentTarget,
                              undefined,
                              undefined,
                              line.id,
                            )
                          }
                        >
                          {lang === "zh"
                            ? "為此項開支上傳附件"
                            : "Upload files for this expense"}
                        </button>
                      )}
                      {ticket.claim_type === "Trip / Car" && (
                        <TripFields
                          claimant={ticket.claimant}
                          line={line}
                          zh={lang === "zh"}
                          onChange={(trip) => {
                            if (trip.category !== line.trip?.category) {
                              if (line.trip?.category)
                                categoryDrafts.current.set(
                                  JSON.stringify([line.id, line.trip.category]),
                                  line.trip,
                                );
                              trip =
                                categoryDrafts.current.get(
                                  JSON.stringify([line.id, trip.category]),
                                ) ?? trip;
                            }
                            change({
                              lines: ticket.lines.map((l) =>
                                l.id === line.id ? { ...l, trip } : l,
                              ),
                            });
                          }}
                        />
                      )}
                      <ExpenseAmount
                        line={line}
                        lang={lang}
                        updateLine={updateLine}
                      />
                      {line.currency !== "HKD" && (
                        <div className="fx-fields">
                          <label>
                            {requiredMark}
                            {zh ? "收款貨幣" : "Reimburse me in"}
                            <select
                              value={line.payout_currency || "HKD"}
                              onChange={(e) =>
                                patchLine({ payout_currency: e.target.value })
                              }
                            >
                              <option>HKD</option>
                              <option>{line.currency}</option>
                            </select>
                          </label>
                          <label>
                            {requiredMark}
                            {zh ? "匯率" : "Exchange rate"} · HKD{" "}
                            {zh ? "每" : "per"} 1 {line.currency}
                            <input
                              required
                              inputMode="decimal"
                              value={line.rate}
                              onChange={(e) =>
                                updateLine("rate", e.target.value)
                              }
                            />
                          </label>
                          <output>
                            {zh ? "申報金額" : "Claim equivalent"}{" "}
                            <b>HKD {hkd(equivalent(line))}</b> ·{" "}
                            {zh ? "申請收取" : "Requested payout"}{" "}
                            <b>
                              {line.payout_currency || "HKD"}{" "}
                              {line.payout_currency === line.currency
                                ? line.original_amount
                                : hkd(equivalent(line))}
                            </b>
                          </output>
                          <label>
                            {requiredMark}
                            {zh ? "匯率證明附件" : "Exchange-rate proof file"}
                            <select
                              required
                              value={
                                receiptIds.includes(line.rate_file_id ?? -1)
                                  ? line.rate_file_id
                                  : ""
                              }
                              onChange={(e) => {
                                const id = Number(e.target.value);
                                patchLine({
                                  rate_file_id: id || undefined,
                                  receipt_ids: id
                                    ? [...new Set([...receiptIds, id])]
                                    : receiptIds,
                                });
                              }}
                            >
                              <option value="">
                                {zh
                                  ? "選擇已上傳的證明"
                                  : "Select uploaded proof"}
                              </option>
                              {receipts.map((a) => (
                                <option key={a.id} value={a.id}>
                                  {a.filename}
                                </option>
                              ))}
                            </select>
                          </label>
                          <label>
                            {zh ? "匯率備註（選填）" : "Rate note (optional)"}
                            <input
                              maxLength={1000}
                              value={line.rate_reference}
                              onChange={(e) =>
                                updateLine("rate_reference", e.target.value)
                              }
                            />
                          </label>
                          <small>
                            {zh
                              ? "請上傳銀行或兌換收據，再選擇檔案。兩種收款方式均須提供證明。"
                              : "Upload a bank statement or exchange receipt, then select it here. Both payout options require proof."}
                          </small>
                        </div>
                      )}
                      <label>
                        {requiredMark}
                        {tr("Date")}
                        <input
                          required
                          aria-label={tr("Date")}
                          type="date"
                          value={line.date}
                          onChange={(e) => updateLine("date", e.target.value)}
                        />
                      </label>
                      <label>
                        {requiredMark}
                        {tr("Description")}
                        <textarea
                          required
                          aria-label={tr("Description")}
                          maxLength={1000}
                          value={line.description}
                          onChange={(e) =>
                            updateLine("description", e.target.value)
                          }
                        />
                      </label>
                      {ticket.claim_type === "Trip / Car" ? (
                        <details className="trip-extra">
                          <summary>
                            {tr("Merchant / payee")} ·{" "}
                            {line.merchant ||
                              (lang === "zh" ? "選填" : "Optional")}{" "}
                            <span className="disclosure-action">
                              <span className="when-closed">
                                {lang === "zh" ? "展開" : "Show"}
                              </span>
                              <span className="when-open">
                                {lang === "zh" ? "收起" : "Hide"}
                              </span>
                            </span>
                          </summary>
                          <input
                            aria-label={tr("Merchant / payee")}
                            maxLength={200}
                            value={line.merchant}
                            onChange={(e) =>
                              updateLine("merchant", e.target.value)
                            }
                          />
                        </details>
                      ) : (
                        <label>
                          {tr("Merchant / payee")}
                          <input
                            maxLength={200}
                            value={line.merchant}
                            onChange={(e) =>
                              updateLine("merchant", e.target.value)
                            }
                          />
                        </label>
                      )}
                    </fieldset>
                  )}
                </li>
              ))}
            </ol>
            <ExpenseSubtotal
              lines={ticket.lines}
              total={claimTotal}
              zh={zh}
              saved={savedAmounts}
            />
            {can("lines") && !scope?.line_ids.length && (
              <>
                <button
                  className="add-expense"
                  disabled={busy || ticket.lines.length >= 50}
                  onClick={() => {
                    change({
                      lines: [
                        ...ticket.lines,
                        { ...newLine(), receipt_ids: [] },
                      ],
                    });
                    setCollapsed(false);
                    setSelected(ticket.lines.length);
                  }}
                >
                  + {tr("Add expense")}
                </button>
              </>
            )}
            {editable && !ticket.lines.length && (
              <p className="hint">
                {lang === "zh"
                  ? "提交前請新增至少一項開支。"
                  : "Add at least one expense to submit this ticket."}
              </p>
            )}
            {editable && ticket.lines.length >= 50 && (
              <p className="hint">
                {lang === "zh"
                  ? "每張單最多 50 項開支。"
                  : "Maximum 50 expenses per ticket."}
              </p>
            )}
          </section>
        )}
        <section>
          <div className="section-heading">
            <h2>
              {tr("Supporting files")} (
              {ticket.attachments.filter((a) => a.active).length})
            </h2>
            <strong className="ticket-limit">
              {lang === "zh"
                ? "每項開支最多 20 檔 · 每張單最多 100 檔"
                : "Max 20 per expense · 100 per ticket"}
            </strong>
          </div>
          {canEvidence && (
            <>
              <input
                hidden
                type="file"
                ref={filePicker}
                multiple
                accept=".pdf,.jpg,.jpeg,.png,.bmp,.docx"
                onChange={(e) => {
                  const files = Array.from(e.currentTarget.files || []);
                  e.currentTarget.value = "";
                  void openUpload(
                    files,
                    pickIntent.current.replaceId,
                    pickIntent.current.job,
                    pickIntent.current.lineId,
                  );
                }}
              />
              <button
                type="button"
                className="support-drop"
                disabled={busy}
                data-dragging={draggingFiles}
                aria-label={tr("Upload files")}
                onClick={(e) => pickFiles(e.currentTarget)}
                onDragEnter={(e) => {
                  if (e.dataTransfer.types.includes("Files")) {
                    e.preventDefault();
                    dropDepth.current++;
                    setDraggingFiles(true);
                  }
                }}
                onDragLeave={() => {
                  dropDepth.current = Math.max(0, dropDepth.current - 1);
                  if (!dropDepth.current) setDraggingFiles(false);
                }}
                onDragOver={(e) => {
                  if (e.dataTransfer.types.includes("Files")) {
                    e.preventDefault();
                    e.dataTransfer.dropEffect = "copy";
                  }
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  dropDepth.current = 0;
                  setDraggingFiles(false);
                  uploadOpener.current = e.currentTarget;
                  void openUpload(Array.from(e.dataTransfer.files));
                }}
              >
                <strong>
                  {draggingFiles
                    ? lang === "zh"
                      ? "放開即可上傳"
                      : "Release to upload"
                    : lang === "zh"
                      ? "選擇或拖放檔案"
                      : "Choose files or drop them here"}
                </strong>
                <small>
                  PDF · JPG · PNG · BMP · DOCX ·{" "}
                  <strong className="file-size-limit">
                    {lang === "zh" ? "每檔最多 10 MB" : "Max 10 MB per file"}
                  </strong>
                </small>
              </button>
            </>
          )}
          {upload && (
            <UploadQueue
              ticket={ticket}
              lang={lang}
              refresh={refresh}
              lineId={uploadLine}
              replaces={replacement}
              resume={resume}

              initialFiles={upload}
              close={() => {
                const restoreFocus =
                  document.activeElement?.closest(".inline-upload");
                setUpload(null);
                setResume(undefined);
                if (restoreFocus)
                  requestAnimationFrame(() =>
                    uploadOpener.current?.focus({ preventScroll: true }),
                  );
              }}
            />
          )}
          {dirty && canEvidence && (
            <p className="hint">
              {provisional
                ? lang === "zh"
                  ? "如要保留收據及開支，請儲存草稿。"
                  : "Save the draft to keep its receipts and expenses."
                : lang === "zh"
                  ? "上傳附件時會自動儲存草稿。"
                  : "Uploading files automatically saves your draft changes."}
            </p>
          )}
          {!canEvidence && ticket.attachments.length === 0 && (
            <div className="attachment-empty">
              {tr("No files")}
              <p>PDF · JPG · PNG · BMP · DOCX</p>
            </div>
          )}
          <ul className="file-list" aria-label={tr("Supporting files")}>
            {ticket.attachments.map((a) => (
              <li
                key={a.id}
                className={
                  "attachment " +
                  (!collapsed && receiptIds.includes(a.id) ? "linked" : "")
                }
              >
                <strong className="attachment-name">{a.filename}</strong>
                {a.active && canLine && line && !collapsed && (
                  <label className="check">
                    <input
                      type="checkbox"
                      aria-label={a.filename}
                      disabled={
                        busy ||
                        (!receiptIds.includes(a.id) && receiptIds.length >= 20)
                      }
                      checked={receiptIds.includes(a.id)}
                      onChange={(e) => {
                        const ids = e.target.checked
                          ? [...receiptIds, a.id]
                          : receiptIds.filter((id) => id !== a.id);
                        change({
                          lines: ticket.lines.map((l) =>
                            l.id === line.id
                              ? {
                                  ...l,
                                  receipt_ids: ids,
                                  rate_file_id: ids.includes(
                                    l.rate_file_id ?? -1,
                                  )
                                    ? l.rate_file_id
                                    : undefined,
                                }
                              : l,
                          ),
                        });
                      }}
                    />
                    {lang === "zh" ? "連結至開支" : "Link to expense"}{" "}
                    {selected + 1}
                  </label>
                )}
                <small className="file-metadata">
                  {a.active
                    ? tr("Ready")
                    : lang === "zh"
                      ? "保留原件"
                      : "Retained original"}
                  {a.replaces_id ? ` · v${a.id} ← #${a.replaces_id}` : ""}
                  {" · "}
                  {(a.size / 1000).toFixed(1)} KB · {a.uploader} ·{" "}
                  {time(a.created_at)}
                </small>
                <div className="file-actions">
                  <a
                    href={`/api/v1/tickets/${id}/files/${a.id}?view=1&lang=${lang}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    {...fileActionLabel(
                      lang === "zh" ? "在新分頁預覽" : "Preview in a new tab",
                      a.filename,
                    )}
                    title={lang === "zh" ? "預覽" : "Preview"}
                  >
                    <FileIcon name="preview" />
                  </a>
                  <a
                    href={`/api/v1/tickets/${id}/files/${a.id}`}
                    download
                    {...fileActionLabel(tr("Download"), a.filename)}
                  >
                    <FileIcon name="download" />
                  </a>
                  {can("attachments") && a.active && (
                    <>
                      {!canLine &&
                        line &&
                        !receiptIds.includes(a.id) &&
                        (!scope?.line_ids.length ||
                          scope.line_ids.includes(line.id)) && (
                          <button
                            {...fileActionLabel(
                              tr("Link to selected expense"),
                              a.filename,
                            )}
                            disabled={busy || dirty}
                            onClick={() =>
                              void perform(`/files/${a.id}`, {
                                line_ids: [
                                  ...new Set([...a.line_ids, line.id]),
                                ],
                              })
                            }
                          >
                            <FileIcon name="link" />
                          </button>
                        )}
                      <button
                        disabled={busy}
                        {...fileActionLabel(tr("Replace"), a.filename)}
                        onClick={(e) => pickFiles(e.currentTarget, a.id)}
                      >
                        <FileIcon name="replace" />
                      </button>
                      {["Draft", "Returned"].includes(ticket.status) && (
                        <button
                          className="file-remove"
                          {...fileActionLabel(tr("Remove"), a.filename)}
                          disabled={dirty || busy}
                          onClick={async () => {
                            const question =
                              ticket.status === "Returned"
                                ? lang === "zh"
                                  ? `從本次修訂移除「${a.filename}」？`
                                  : `Remove ${a.filename} from this correction?`
                                : lang === "zh"
                                  ? `從草稿移除「${a.filename}」並刪除伺服器上的檔案？`
                                  : `Remove ${a.filename} from the draft and delete its file from the server?`;
                            if (await confirmAction(question))
                              await perform(`/files/${a.id}`, { remove: true });
                          }}
                        >
                          <FileIcon name="remove" />
                        </button>
                      )}
                    </>
                  )}
                </div>
              </li>
            ))}
            {canEvidence &&
              !upload &&
              ticket.uploads
                .filter((j) => j.actor_id === user.id)
                .map((j) => (
                  <li className="attachment" key={"job-" + j.id}>
                    <strong>{j.filename}</strong>
                    <small className="file-metadata">
                      {tr(j.status)}
                      {j.error && " · " + j.error}
                    </small>
                    <div className="file-actions">
                      {can("attachments") && (
                        <button
                          disabled={busy}
                          {...fileActionLabel(
                            lang === "zh"
                              ? "重新選擇檔案並重試"
                              : "Reselect file and retry",
                            j.filename,
                          )}
                          onClick={(e) =>
                            pickFiles(e.currentTarget, undefined, j)
                          }
                        >
                          <FileIcon name="retry" />
                        </button>
                      )}
                      <button
                        className="file-remove"
                        {...fileActionLabel(tr("Remove"), j.filename)}
                        disabled={busy}
                        onClick={async () => {
                          try {
                            await api(`/tickets/${id}/uploads/${j.id}/remove`, {
                              revision: ticket.revision,
                            });
                            await refresh();
                          } catch (e) {
                            setError((e as Error).message);
                          }
                        }}
                      >
                        <FileIcon name="remove" />
                      </button>
                    </div>
                  </li>
                ))}
          </ul>
        </section>
      </div>
      {reviewLayout && approvalProgress}
      {ticket.signatures.length +
        ticket.payments.length +
        ticket.batches.length >
        0 && (
        <section className="workflow-panel">
          {ticket.signatures.length > 0 && (
            <>
              <h3>{tr("Paper signature")}</h3>
              {ticket.signatures.map((s) => (
                <p key={s.id}>
                  v{s.payable_revision} · {s.verifier} · {s.signed_date} ·{" "}
                  {s.reference}
                </p>
              ))}
            </>
          )}
          {ticket.payments.length > 0 && (
            <>
              <h3>{tr("Payment records")}</h3>
              {ticket.payments.map((p) => (
                <article key={p.id}>
                  <strong>
                    #{p.id} · {tr(p.status)} · {p.currency || "HKD"} {p.amount}
                  </strong>
                  <p>
                    {tr(p.method)} · {p.operator} · {p.payment_date} ·{" "}
                    {p.reference}
                  </p>
                  <p>{p.evidence}</p>
                </article>
              ))}
            </>
          )}
          {ticket.batches.length > 0 && (
            <>
              <h3>{tr("Weekly batch")}</h3>
              {ticket.batches.map((b) => (
                <p key={b.id}>
                  {b.week} · {b.operator} · {b.active ? "Active" : "Previous"}
                </p>
              ))}
            </>
          )}
        </section>
      )}
      {action && (
        <ActionPanel
          dialogTitle={reviewDecision ? decisionTitle : undefined}
          cancel={() => {
            if (!busy) setAction("");
          }}
        >
          <h2>{reviewDecision ? decisionTitle : tr(action)}</h2>
          {reviewDecision && (
            <>
              <p>
                <strong>{ticketLabel(ticket)}</strong>
                {" · "}
                {tr(tasks.find((t) => t.id === form.task_id)?.node || "")}
              </p>
              <p>
                {action === "Return"
                  ? lang === "zh"
                    ? "請說明需要修改的原因。申請人可新增、修改或移除收據及開支。"
                    : "Explain what needs correcting. The applicant can add, edit or remove receipts and expenses."
                  : action === "Approve"
                    ? lang === "zh"
                      ? "確認後將記錄你對此步驟的批准。"
                      : "Confirm to record your approval for this step."
                    : lang === "zh"
                      ? "確認此報銷單已可安排付款。"
                      : "Confirm that this ticket is ready for payment."}
              </p>
              {action === "Return" && <p>{restartNotice}</p>}
              {error && (
                <p className="error" role="alert">
                  {error}
                </p>
              )}
            </>
          )}
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              let path = "",
                data = { ...form };
              if (action === "Return") {
                path = "/decision";
                data.action = "return";
              } else if (reviewDecision) {
                path = "/decision";
                data = {
                  task_id: form.task_id,
                  action: action === "Approve" ? "approve" : "ready",
                };
              }
              if (action === "Accounting correction") {
                path = "/adjust";
              }
              if (action === "Paper signature") {
                path = "/signature";
                data.verified = true;
              }
              if (action === "Record payment attempt") {
                path = "/payment";
              }
              if (action === "Record settlement") {
                path = "/settlement";
              }
              if (action === "Weekly batch") {
                path = "/batch";
                data.operator_id = Number(data.operator_id);
              }
              await perform(path, data);
            }}
          >
            {action === "Return" && (
              <>
                <label>
                  {tr("Return reason")}
                  <select
                    aria-label={tr("Return reason")}
                    required
                    value={form.reason_category ?? ""}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        reason_category: e.target.value,
                        reason: "",
                      })
                    }
                  >
                    <option value="">
                      {lang === "zh" ? "請選擇原因" : "Select a reason"}
                    </option>
                    {ticket.return_reasons?.map((r) => (
                      <option key={r.code} value={r.code}>
                        {lang === "zh" ? r.zh : r.en}
                      </option>
                    ))}
                  </select>
                </label>
                {form.reason_category === "other" && (
                  <label>
                    {lang === "zh" ? "請說明原因" : "Explain the reason"}
                    <textarea
                      required
                      maxLength={4000}
                      rows={4}
                      value={form.reason ?? ""}
                      onChange={(e) =>
                        setForm({ ...form, reason: e.target.value })
                      }
                    />
                  </label>
                )}
                <fieldset>
                  <legend>
                    {lang === "zh"
                      ? "其他可修改欄位（選填）"
                      : "Other fields the applicant may edit (optional)"}
                  </legend>
                  {[
                    "company_id",
                    "claim_type",
                    ...(ticket.claim_type === "Commuting"
                      ? ["arranger_id"]
                      : []),
                  ].map((f) => (
                    <label className="check" key={f}>
                      <input
                        type="checkbox"
                        checked={(form.fields || []).includes(f)}
                        onChange={(e) =>
                          setForm({
                            ...form,
                            fields: e.target.checked
                              ? [...(form.fields || []), f]
                              : (form.fields || []).filter(
                                  (v: string) => v !== f,
                                ),
                          })
                        }
                      />
                      {f === "company_id"
                        ? lang === "zh"
                          ? "公司"
                          : "Company"
                        : f === "arranger_id"
                          ? tr("Arranger")
                          : tr(f)}
                    </label>
                  ))}
                </fieldset>
              </>
            )}
            {action === "Accounting correction" && (
              <>
                {hasForeign
                  ? ticket.lines.map((l, i) => {
                      const code = l.payout_currency || "HKD";
                      const value = form.amounts[i];
                      return (
                        <label key={l.id}>
                          {i + 1}. {l.description} · {zh ? "核准" : "Approved"}{" "}
                          {code}
                          <input
                            required
                            inputMode="decimal"
                            value={value}
                            onChange={(e) => {
                              const amounts = [...form.amounts];
                              amounts[i] = e.target.value;
                              setForm({ ...form, amounts });
                            }}
                          />
                          {code !== "HKD" && (
                            <small>
                              × {l.rate} = HKD {hkd(equivalent(l, value))}
                            </small>
                          )}
                          {l.assessment?.eligible != null && (
                            <small>
                              {zh ? "上限" : "Cap"} HKD {l.assessment.eligible}
                            </small>
                          )}
                        </label>
                      );
                    })
                  : field("amount", "Approved HKD")}
                {hasForeign && (
                  <output>
                    <strong>
                      {tr("Approved HKD")}{" "}
                      {approvedTotal(ticket.lines, form.amounts)}
                    </strong>
                  </output>
                )}
                <label>
                  {tr("Return reason")}
                  <textarea
                    required
                    maxLength={4000}
                    rows={4}
                    value={form.reason ?? ""}
                    onChange={(e) =>
                      setForm({ ...form, reason: e.target.value })
                    }
                  />
                </label>
                <label className="check">
                  <input
                    type="checkbox"
                    required
                    checked={!!form.reconfirmed}
                    onChange={(e) =>
                      setForm({ ...form, reconfirmed: e.target.checked })
                    }
                  />
                  {tr("Reconfirm amount")}
                </label>
              </>
            )}
            {action === "Paper signature" && (
              <>
                {field("date", "Date", "date")}
                {field("reference", "Reference")}
                <p>
                  {lang === "zh"
                    ? "此記錄只核實紙本簽名，並非電子簽名。"
                    : "This records verification of a paper signature; it is not an electronic signature."}
                </p>
              </>
            )}
            {action === "Record payment attempt" && (
              <>
                {hasForeign ? (
                  <label>
                    {zh ? "待付金額" : "Outstanding payout"}
                    <select
                      required
                      value={form.currency || ""}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          currency: e.target.value,
                          amount: remaining[e.target.value],
                        })
                      }
                    >
                      <option value="">—</option>
                      {Object.entries(remaining).map(([code, value]) => (
                        <option key={code} value={code}>
                          {code} {value}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : (
                  field("amount", "Approved HKD")
                )}
                <label>
                  {tr("Payment method")}
                  <select
                    required
                    value={form.method || ""}
                    onChange={(e) =>
                      setForm({ ...form, method: e.target.value })
                    }
                  >
                    <option value="">—</option>
                    {["Cash", "Bank transfer"].map((m) => (
                      <option key={m} value={m}>
                        {tr(m)}
                      </option>
                    ))}
                  </select>
                </label>
                {field("date", "Date", "date")}
                {field("reference", "Reference")}
                {form.method === "Cash" && (
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={!!form.cash_success}
                      onChange={(e) =>
                        setForm({ ...form, cash_success: e.target.checked })
                      }
                    />
                    {tr("Confirmed cash handover")}
                  </label>
                )}
                {form.cash_success && field("evidence", "Evidence / reference")}
                <p>
                  {lang === "zh"
                    ? "系統只記錄外部付款，不執行轉帳。"
                    : "This records an external payment. The system does not execute transfers."}
                </p>
              </>
            )}
            {action === "Record settlement" && (
              <>
                {ticket.payments
                  .filter((p) => p.status === "Pending")
                  .map((p) => (
                    <strong key={p.id}>
                      {p.currency || "HKD"} {p.amount} · {p.reference}
                    </strong>
                  ))}
                <label>
                  {tr("Status")}
                  <select
                    required
                    value={form.outcome || ""}
                    onChange={(e) =>
                      setForm({ ...form, outcome: e.target.value })
                    }
                  >
                    <option value="">—</option>
                    {["Succeeded", "Failed"].map((s) => (
                      <option key={s} value={s}>
                        {tr(s)}
                      </option>
                    ))}
                  </select>
                </label>
                {field("evidence", "Evidence / reference")}
              </>
            )}
            {action === "Weekly batch" && (
              <>
                {field("week", "Week", "date")}
                <label>
                  {tr("Payout operator")}
                  <select
                    required
                    value={form.operator_id || ""}
                    onChange={(e) =>
                      setForm({ ...form, operator_id: e.target.value })
                    }
                  >
                    <option value="">—</option>
                    {operators.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.username}
                      </option>
                    ))}
                  </select>
                </label>
              </>
            )}
            <div className="toolbar">
              <button
                className={action === "Return" ? "danger" : "primary"}
                disabled={busy}
              >
                {reviewDecision ? decisionTitle : tr("Save")}
              </button>
              <button
                type="button"
                data-modal-autofocus={
                  (reviewDecision && action !== "Return") || undefined
                }
                disabled={busy}
                onClick={() => setAction("")}
              >
                {reviewDecision
                  ? lang === "zh"
                    ? "取消"
                    : "Cancel"
                  : tr("Close")}
              </button>
            </div>
          </form>
        </ActionPanel>
      )}
      {ticket.claim_type === "Trip / Car" && (!editable || missingLine < 0) && (
        <TripPreview
          id={ticket.id}
          lines={ticket.lines}
          dirty={dirty}
          zh={lang === "zh"}
        />
      )}
      <div className="ticket-actions">
        <span>
          {warnOnExit ? tr("Unsaved changes") : time(ticket.updated_at)}
        </span>
        <div className="toolbar">
          {ticket.claimant_id === user.id &&
            ticket.workflow_revision > 0 &&
            !["Draft", "Returned"].includes(ticket.status) && (
              <PrintTicketSummary key={ticket.id} id={ticket.id} lang={lang} />
            )}
          {editable && (
            <>
              {cannotSave && (
                <small role="status">
                  {missingLine >= 0
                    ? lang === "zh"
                      ? `請填妥第 ${missingLine + 1} 項開支的 * 必填欄位。`
                      : `Complete the required fields (*) in expense ${missingLine + 1}.`
                    : lang === "zh"
                      ? "請填妥 * 必填欄位。"
                      : "Complete the fields marked *."}
                </small>
              )}
              {!cannotSave && needsProof >= 0 && (
                <small role="status">
                  {zh
                    ? "請選擇匯率證明，開支項目 "
                    : "Select exchange-rate proof for expense "}
                  {needsProof + 1}
                </small>
              )}
              <button
                disabled={busy || cannotSave || !warnOnExit}
                onClick={() => void save()}
              >
                {tr("Save draft")}
              </button>
              <button
                className="primary"
                disabled={
                  busy ||
                  dirty ||
                  !!upload ||
                  cannotSave ||
                  needsProof >= 0 ||
                  !ticket.lines.length ||
                  !ticket.company_id
                }
                onClick={() => void perform("/submit", {})}
              >
                {tr(ticket.status === "Returned" ? "Resubmit" : "Submit")}
              </button>
            </>
          )}
          {assigned.map((t) => (
            <React.Fragment key={t.id}>
              <button
                disabled={busy || dirty}
                className="primary review-decision"
                onClick={() =>
                  openAction(
                    t.node === "Final Accounting"
                      ? "Confirm ready for payment"
                      : "Approve",
                    { task_id: t.id },
                  )
                }
              >
                <DecisionIcon />
                {tr(
                  t.node === "Final Accounting"
                    ? "Confirm ready for payment"
                    : "Approve",
                )}{" "}
                · {tr(t.node)}
              </button>
              <button
                disabled={busy || dirty}
                className="danger review-decision"
                onClick={() => openAction("Return", { task_id: t.id })}
              >
                <DecisionIcon returning />
                {tr("Return")}
              </button>
            </React.Fragment>
          ))}
          {ticket.permissions.accounting &&
            !ticket.payments.some((p) => p.status === "Succeeded") &&
            ["Pending approval", "Awaiting payment"].includes(
              ticket.status,
            ) && (
              <button
                onClick={() =>
                  openAction("Accounting correction", {
                    ...(hasForeign
                      ? {
                          amounts: ticket.lines.map(
                            (l, i) =>
                              ticket.approved_payouts?.[i]?.amount ??
                              (l.payout_currency && l.payout_currency !== "HKD"
                                ? l.assessment &&
                                  Number(l.assessment.eligible) <
                                    Number(l.amount)
                                  ? ""
                                  : l.original_amount
                                : (l.assessment?.eligible ?? l.amount)),
                          ),
                        }
                      : {}),
                    amount:
                      ticket.approved_amount ||
                      (ticket.lines.some((l) => l.assessment?.eligible === null)
                        ? ""
                        : ticket.lines.length &&
                            ticket.lines.every((l) => l.assessment)
                          ? (
                              ticket.lines.reduce(
                                (sum, l) =>
                                  sum +
                                  Math.round(
                                    Number(l.assessment!.eligible) * 100,
                                  ),
                                0,
                              ) / 100
                            ).toFixed(2)
                          : ticket.claimed_amount),
                  })
                }
              >
                {tr("Accounting correction")}
              </button>
            )}
          {ticket.status === "Awaiting payment" && (
            <>
              {ticket.permissions.signature &&
                !ticket.signatures.some(
                  (s) => s.payable_revision === ticket.payable_revision,
                ) && (
                  <button onClick={() => openAction("Paper signature")}>
                    {tr("Verify paper signature")}
                  </button>
                )}
              {ticket.permissions.payment && (
                <button
                  onClick={() =>
                    openAction("Record payment attempt", {
                      amount: ticket.approved_amount,
                    })
                  }
                >
                  {tr("Record payment attempt")}
                </button>
              )}
              {ticket.permissions.batch && (
                <button
                  onClick={async () => {
                    try {
                      const r = await api<{
                        operators: { id: number; username: string }[];
                      }>("/operators");
                      setOperators(
                        r.operators.filter(
                          (o, i, a) => a.findIndex((x) => x.id === o.id) === i,
                        ),
                      );
                      openAction("Weekly batch");
                    } catch (e) {
                      setError((e as Error).message);
                    }
                  }}
                >
                  {tr("Allocate / roll over")}
                </button>
              )}
            </>
          )}
          {ticket.status === "Payment in progress" &&
            ticket.permissions.payment && (
              <button onClick={() => openAction("Record settlement")}>
                {tr("Record settlement")}
              </button>
            )}
          {ticket.permissions.recall && (
            <button
              className="recall-ticket"
              disabled={busy}
              onClick={async () => {
                if (
                  await confirmAction(
                    lang === "zh"
                      ? "撤回此報銷單並移回草稿？你可以修改後重新提交審批。"
                      : "Recall this ticket to draft? You can edit it and submit it again for approval.",
                  )
                )
                  await perform("/recall", {});
              }}
            >
              {lang === "zh" ? "撤回至草稿" : "Recall to draft"}
            </button>
          )}
        </div>
      </div>
      {exit && (
        <Modal
          label={tr("Unsaved changes")}
          cancel={continueEditing}
          dismissOnBackdrop
        >
          <div className="draft-exit-heading">
            <h2>{tr("Unsaved changes")}</h2>
            <button
              data-modal-autofocus
              disabled={busy}
              aria-label={tr("Keep editing")}
              title={tr("Keep editing")}
              onClick={continueEditing}
            >
              ×
            </button>
          </div>
          <p>
            {provisional
              ? lang === "zh"
                ? "儲存以保留草稿，或刪除草稿及其收據和開支。"
                : "Save to keep this draft, or delete it along with its receipts and expenses."
              : lang === "zh"
                ? "儲存此次變更，或捨棄變更並保留上次儲存的版本。"
                : "Save your changes, or discard them to keep the last saved version."}
          </p>
          {error && <p role="alert">{error}</p>}
          {cannotSave && (
            <p>
              {lang === "zh"
                ? "請返回報銷單並填妥 * 必填欄位，再儲存。"
                : "Return to the ticket and complete the fields marked * to save."}
            </p>
          )}
          <button
            className="primary"
            disabled={busy || cannotSave}
            onClick={async () => {
              if (await save()) leave();
            }}
          >
            {tr("Save")}
          </button>
          <button
            className="danger"
            disabled={busy}
            onClick={async () => {
              if (provisional) {
                setBusy(true);
                try {
                  await api(`/tickets/${id}/delete`, {
                    revision: ticket.revision,
                    only_provisional: true,
                  });
                } catch (e) {
                  setError((e as Error).message);
                  return;
                } finally {
                  setBusy(false);
                }
              }
              leave();
            }}
          >
            {provisional ? (lang === "zh" ? "刪除" : "Delete") : tr("Discard")}
          </button>
        </Modal>
      )}
    </section>
  );
}
