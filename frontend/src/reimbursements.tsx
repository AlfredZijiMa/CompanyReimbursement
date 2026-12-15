import { useConfirmation } from "./confirmation";
import React, { useState, useEffect, useRef } from "react";
import { useSearchParams } from "react-router-dom";
import { api } from "./api";
import {
  ticketLabel,
  displayNumber,
  Ticket,
  User,
  approvalStatus,
  translator,
  statuses,
  types,
  time,
} from "./types";
import { TicketDetail } from "./detail";
import { SelectionBar, useTicketSelection } from "./ticket-selection";
import { createIntent, completeIntent } from "./create-intent";

function TypeFilter({
  lang,
  values,
  onChange,
}: {
  lang: string;
  values: string[];
  onChange: (values: string[]) => void;
}) {
  const tr = translator(lang);
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLFieldSetElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    function outside(event: PointerEvent) {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);
  return (
    <fieldset
      className="type-filter"
      ref={root}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false);
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape" && open) {
          e.preventDefault();
          setOpen(false);
          trigger.current?.focus();
        }
      }}
    >
      <legend>{tr("Type")}</legend>
      <button
        type="button"
        ref={trigger}
        className="type-filter-trigger"
        aria-expanded={open}
        aria-controls="type-filter-options"
        onClick={() => setOpen(!open)}
      >
        {values.length
          ? types
              .filter((t) => values.includes(t))
              .map((t) => (
                <span
                  key={t}
                  className="ticket-type filter-type-pill"
                  data-type={t}
                >
                  {tr(t)}
                </span>
              ))
          : lang === "zh"
            ? "所有類型"
            : "All types"}
        <span aria-hidden="true" className="type-filter-arrow">
          ▾
        </span>
      </button>
      <div id="type-filter-options" hidden={!open}>
        {types.map((t) => (
          <label key={t}>
            <input
              type="checkbox"
              checked={values.includes(t)}
              onChange={(e) =>
                onChange(
                  e.target.checked
                    ? [...values, t]
                    : values.filter((v) => v !== t),
                )
              }
            />
            <span className="ticket-type filter-type-pill" data-type={t}>
              {tr(t)}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
export function Reimbursements({
  user,
  lang,
  view = "mine",
}: {
  user: User;
  lang: string;
  view?: string;
}) {
  const confirmAction = useConfirmation();
  const selection = useTicketSelection();
  const [archiveNotice, setArchiveNotice] = useState("");
  const creating = useRef(false);
  const tr = translator(lang),
    [params, setParams] = useSearchParams(),
    [result, setResult] = useState<{
      tickets: Ticket[];
      total: number;
      counts: Record<string, number>;
      departments?: string[];
    }>({ tickets: [], total: 0, counts: {} }),
    [loading, setLoading] = useState(true),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [reload, setReload] = useState(0);
  const selected = params.get("ticket"),
    page = Number(params.get("page") || 1),
    size = Number(params.get("size") || 20);
  const query = new URLSearchParams(params);
  const selectedStatus =
    params.getAll("status").find((s) => s !== "All" && statuses.includes(s)) ||
    "All";
  query.delete("status");
  if (selectedStatus !== "All") query.set("status", selectedStatus);
  query.delete("ticket");
  query.delete("step");
  query.delete("assigned");
  const canFilterClaimants = user.permissions.includes("ACCOUNTING");
  if (!canFilterClaimants && query.getAll("claimant").length > 1) {
    const first = query.get("claimant")!;
    query.delete("claimant");
    query.set("claimant", first);
  }
  // Pending approvals must not be intersected with tickets submitted by this user.
  const effectiveView = view;
  query.set("view", effectiveView);
  const hasFilters = Array.from(params.keys()).some(
    (k) => !["page", "size", "ticket"].includes(k),
  );
  const latestParams = useRef(params);
  latestParams.current = params;
  useEffect(() => {
    const values = params.getAll("status");
    if (
      params.has("assigned") ||
      values.length > 1 ||
      (values.length === 1 && values[0] !== selectedStatus) ||
      values[0] === "All"
    ) {
      const next = new URLSearchParams(params);
      next.delete("status");
      next.delete("assigned");
      if (selectedStatus !== "All") next.set("status", selectedStatus);
      next.delete("page");
      setParams(next, { replace: true });
    }
  }, [params, selectedStatus, setParams]);
  const multi = (key: string, values: string[]) => {
    const next = new URLSearchParams(latestParams.current);
    next.delete(key);
    values.filter(Boolean).forEach((v) => next.append(key, v));
    next.delete("page");
    latestParams.current = next;
    setParams(next, { replace: true });
  };
  const update = (key: string, value: string) => {
    const next = new URLSearchParams(latestParams.current);
    if (value) next.set(key, value);
    else next.delete(key);
    if (key !== "page" && key !== "ticket") next.delete("page");
    latestParams.current = next;
    setParams(next, { replace: true });
  };
  useEffect(() => {
    selection.setIds([]);
    if (selected) return;
    let active = true;
    setLoading(true);
    setError("");
    api<typeof result>("/tickets?" + query)
      .then((r) => {
        if (active) setResult(r);
      })
      .catch((e) => {
        if (active) setError(e.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [query.toString(), reload, selected]);
  const create = async () => {
    if (creating.current) return;
    creating.current = true;
    setBusy(true);
    setError("");
    try {
      const key = createIntent(sessionStorage, user.id);
      const t = await api<Ticket>("/tickets", {}, key);
      // Keep the key on failure: the server may have committed a lost response.
      completeIntent(sessionStorage, user.id, key);
      update("ticket", String(t.id));
      setReload((x) => x + 1);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      creating.current = false;
      setBusy(false);
    }
  };
  const changeFiling = async (ticket: Ticket, action: "archive" | "delete") => {
    const label = ticketLabel(ticket, tr("New ticket"));
    if (
      !(await confirmAction(
        action === "archive"
          ? lang === "zh"
            ? `封存已付款的申請 ${label}？`
            : `Archive paid ticket ${label}?`
          : lang === "zh"
            ? `確定刪除草稿 ${label}？刪除後無法在系統中還原。`
            : `Delete draft ${label}? It cannot be restored through the application.`,
      ))
    )
      return;
    setBusy(true);
    setError("");
    try {
      await api(`/tickets/${ticket.id}/${action}`, {
        revision: ticket.revision,
      });
      if (
        result.tickets.length === 1 &&
        page > 1 &&
        (action === "delete" || selectedStatus === "Paid")
      )
        update("page", String(page - 1));
      setReload((x) => x + 1);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const archivable = result.tickets.filter(
    (t) => t.status === "Paid" && !t.archived && t.claimant_id === user.id,
  );
  const bulkArchive = view === "mine" && result.tickets.length > 0;
  async function archiveSelected() {
    const rows = archivable
      .filter((t) => selection.ids.includes(t.id))
      .map(({ id, revision }) => ({ id, revision }));
    setBusy(true);
    try {
      if (
        !(await confirmAction(
          lang === "zh"
            ? `封存所選的 ${rows.length} 張已付款報銷單？`
            : `Archive ${rows.length} selected paid tickets?`,
        ))
      )
        return;
      await api("/tickets/archive", { tickets: rows });
      setArchiveNotice(
        lang === "zh"
          ? `已封存 ${rows.length} 張報銷單`
          : `Tickets archived: ${rows.length}`,
      );
      if (
        selectedStatus === "Paid" &&
        rows.length === result.tickets.length &&
        page > 1
      )
        update("page", String(page - 1));
      setReload((n) => n + 1);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const viewLabel = tr(
    effectiveView === "mine"
      ? "My reimbursements"
      : effectiveView === "review"
        ? lang === "zh"
          ? "審核與審批"
          : "Review & approval"
        : view === "all"
          ? "All reimbursements"
          : "Accounting",
  );
  if (selected)
    return (
      <TicketDetail
        key={selected}
        id={Number(selected)}
        backLabel={viewLabel}
        user={user}
        lang={lang}
        close={() => {
          update("ticket", "");
          setReload((x) => x + 1);
        }}
      />
    );
  const filterFields = [
    ["claimant", "Applicant"],

    ["from", "Submitted from", "date"],
    ["to", "Submitted to", "date"],
    ["min", "Minimum HKD"],
    ["max", "Maximum HKD"],
  ];
  return (
    <section className="reimbursements">
      <div className="list-heading">
        <div>
          <h1>{viewLabel}</h1>
        </div>
        {view !== "review" && (
          <div className="toolbar">
            <button
              className="primary"
              disabled={busy}
              onClick={() => void create()}
            >
              + {tr("New ticket")}
            </button>
          </div>
        )}
      </div>
      <div className="status-filter-heading">
        <strong>{tr("Status")}</strong>
        <small id="status-help">
          {lang === "zh"
            ? "一次選擇一個狀態；選擇「全部」查看所有狀態。"
            : "Choose one status. Select All to show every status."}
        </small>
      </div>
      <div
        className="status-tabs"
        role="radiogroup"
        aria-label={tr("Status")}
        aria-describedby="status-help"
      >
        {statuses.map((s, index) => {
          const active = selectedStatus === s;
          return (
            <button
              key={s}
              role="radio"
              aria-checked={active}
              tabIndex={active ? 0 : -1}
              className={active ? "active" : ""}
              onKeyDown={(e) => {
                const next = ["ArrowRight", "ArrowDown"].includes(e.key)
                  ? (index + 1) % statuses.length
                  : ["ArrowLeft", "ArrowUp"].includes(e.key)
                    ? (index + statuses.length - 1) % statuses.length
                    : e.key === "Home"
                      ? 0
                      : e.key === "End"
                        ? statuses.length - 1
                        : -1;
                if (next >= 0) {
                  e.preventDefault();
                  multi("status", next === 0 ? [] : [statuses[next]]);
                  (
                    e.currentTarget.parentElement?.children[next] as HTMLElement
                  )?.focus();
                }
              }}
              onClick={() => multi("status", s === "All" ? [] : [s])}
            >
              {tr(s)} {s !== "Archived" && <span>{result.counts[s] || 0}</span>}
            </button>
          );
        })}
      </div>
      <div className="list-filters">
        <label className="search-label">
          <span>{tr("Search")}</span>
          <FilterInput
            type="search"
            placeholder={
              lang === "zh"
                ? "搜尋編號、標題、申請人、商戶或說明"
                : "Search ID, title, claimant, merchant or description"
            }
            value={params.get("search") || ""}
            commit={(value) => update("search", value)}
          />
        </label>
      </div>
      <details className="ticket-filter-disclosure">
        <summary>{tr("Filters")}</summary>
        <div className="filter-panel live-filters">
          <TypeFilter
            lang={lang}
            values={params.getAll("type")}
            onChange={(values) => multi("type", values)}
          />
          <label className="department-filter">
            {tr("Department")}
            <select
              aria-label={tr("Department")}
              value={params.get("department") || ""}
              onChange={(e) => update("department", e.target.value)}
            >
              <option value="">
                {lang === "zh" ? "所有可見部門" : "All available departments"}
              </option>
              {Array.from(
                new Set([
                  ...(result.departments || []),
                  ...params.getAll("department"),
                ]),
              ).map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
          </label>
          {filterFields.map(([key, label, type]) => (
            <label
              key={key}
              className={
                key === "claimant" ? "claimant-filter" : "range-filter"
              }
            >
              {tr(label)}
              <FilterInput
                type={
                  type || (["min", "max"].includes(key) ? "number" : "text")
                }
                value={
                  key === "claimant" && !canFilterClaimants
                    ? params.get(key) || ""
                    : params.getAll(key).join(", ")
                }
                commit={(value) =>
                  key === "claimant" && canFilterClaimants
                    ? multi(
                        key,
                        value.split(",").map((v) => v.trim()),
                      )
                    : update(key, value)
                }
              />
              {key === "claimant" && canFilterClaimants && (
                <small>
                  {lang === "zh"
                    ? "多個值以逗號分隔，自動套用。"
                    : "Separate multiple values with commas."}
                </small>
              )}
            </label>
          ))}
        </div>
      </details>
      <div className="filter-chips">
        {Array.from(params.entries())
          .filter(
            ([k]) =>
              ![
                "page",
                "size",
                "ticket",
                "status",
                "step",
                "assigned",
              ].includes(k),
          )
          .map(([k, v], i) => (
            <button
              key={k + i}
              className={
                k === "type" ? "ticket-type filter-type-pill" : undefined
              }
              data-type={k === "type" ? v : undefined}
              onClick={() =>
                multi(
                  k,
                  params.getAll(k).filter((x) => x !== v),
                )
              }
            >
              {tr(
                k === "status"
                  ? "Status"
                  : k === "type"
                    ? "Type"
                    : k === "search"
                      ? "Search"
                      : k === "department"
                        ? "Department"
                        : filterFields.find((f) => f[0] === k)?.[1] || k,
              )}
              : {tr(v)} ×
            </button>
          ))}
        {Array.from(params.keys()).some(
          (k) => !["page", "size"].includes(k),
        ) && <button onClick={() => setParams({})}>{tr("Reset")}</button>}
      </div>
      {archiveNotice && <p role="status">{archiveNotice}</p>}
      {error ? (
        <div className="empty-state" role="alert">
          <p>{error}</p>
          <button onClick={() => setReload((x) => x + 1)}>{tr("Retry")}</button>
        </div>
      ) : loading ? (
        <p role="status">{tr("Loading…")}</p>
      ) : (
        <div className="ticket-table">
          {bulkArchive && (
            <SelectionBar
              lang={lang}
              eligible={archivable.map((t) => t.id)}
              selection={selection}
              busy={busy}
              action="archive"
              onAction={archiveSelected}
            />
          )}
          <table>
            <thead>
              <tr>
                {bulkArchive && (
                  <th scope="col">{lang === "zh" ? "選取" : "Select"}</th>
                )}
                {[
                  "Title",
                  "Claimant",
                  "Type",
                  "Submitted",
                  "Claimed HKD",
                  "Approved HKD",
                  "Status",
                  "Attachments",
                  "Actions",
                ].map((s) => (
                  <th scope="col" key={s}>
                    {tr(s)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {result.tickets.map((t) => (
                <tr key={t.id}>
                  {bulkArchive && (
                    <td>
                      <input
                        className="ticket-select"
                        type="checkbox"
                        disabled={busy || !archivable.includes(t)}
                        checked={selection.ids.includes(t.id)}
                        title={
                          archivable.includes(t)
                            ? undefined
                            : lang === "zh"
                              ? "僅可封存尚未封存的已付款報銷單"
                              : "Only paid, unarchived tickets can be selected"
                        }
                        aria-label={
                          (lang === "zh" ? "選取" : "Select") +
                          " #" +
                          displayNumber(t)
                        }
                        onChange={() => selection.toggle(t.id)}
                      />
                    </td>
                  )}
                  <td data-label={tr("Title")}>
                    <button
                      className="text-button"
                      onClick={() => update("ticket", String(t.id))}
                    >
                      {ticketLabel(t, tr("New ticket"))}
                    </button>
                  </td>
                  <td className="claimant-cell" data-label={tr("Claimant")}>
                    {t.claimant}
                    <small>{t.department}</small>
                  </td>
                  <td className="kind-cell" data-label={tr("Type")}>
                    {tr(t.claim_type)}
                  </td>
                  <td data-label={tr("Submitted")}>{time(t.submitted_at)}</td>
                  <td data-label={tr("Claimed HKD")}>{t.claimed_amount}</td>
                  <td data-label={tr("Approved HKD")}>
                    {t.approved_amount || "—"}
                  </td>
                  <td data-label={tr("Status")}>
                    <span
                      className="status"
                      data-status={t.archived ? "Archived" : t.status}
                    >
                      {approvalStatus(
                        t.archived ? "Archived" : t.status,
                        t.current_step || "",
                        lang,
                      )}
                    </span>
                    <small>{tr(t.current_step)}</small>
                    {!!t.retry_required && (
                      <small>
                        {lang === "zh" ? "需要重試" : "Retry required"}
                      </small>
                    )}
                  </td>
                  <td data-label={tr("Attachments")}>{t.attachment_count}</td>
                  <td data-label={tr("Actions")}>
                    {t.status === "Paid" &&
                      !t.archived &&
                      t.claimant_id === user.id && (
                        <button
                          disabled={busy}
                          onClick={() => void changeFiling(t, "archive")}
                        >
                          {tr("Archive")}
                        </button>
                      )}
                    {t.status === "Draft" && t.claimant_id === user.id && (
                      <button
                        disabled={busy}
                        onClick={() => void changeFiling(t, "delete")}
                        aria-label={`${tr("Delete draft")} #${displayNumber(t)}`}
                      >
                        {tr("Delete draft")}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {result.total === 0 && (
            <div className="empty-state">
              <h2>
                {tr(
                  hasFilters
                    ? "No results"
                    : view === "review"
                      ? "No assigned tasks"
                      : "No tickets yet",
                )}
              </h2>
              {hasFilters && (
                <button onClick={() => setParams({})}>{tr("Reset")}</button>
              )}
            </div>
          )}
        </div>
      )}
      <div className="pagination">
        <label>
          {tr("Rows per page")}
          <select value={size} onChange={(e) => update("size", e.target.value)}>
            {[20, 50, 100].map((n) => (
              <option key={n}>{n}</option>
            ))}
          </select>
        </label>
        <span>
          {result.total} · {tr("Page")} {page}
        </span>
        <button
          disabled={page <= 1}
          onClick={() => update("page", String(page - 1))}
        >
          {tr("Previous")}
        </button>
        <button
          disabled={page * size >= result.total}
          onClick={() => update("page", String(page + 1))}
        >
          {tr("Next")}
        </button>
      </div>
    </section>
  );
}

function FilterInput({
  value,
  type,
  commit,
  placeholder,
}: {
  value: string;
  type: string;
  commit: (value: string) => void;
  placeholder?: string;
}) {
  const [text, setText] = useState(value);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const composing = useRef(false);
  const latestCommit = useRef(commit);
  latestCommit.current = commit;
  const cancel = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };
  useEffect(() => {
    cancel();
    setText(value);
  }, [value]);
  useEffect(() => () => cancel(), []);
  const apply = (next: string) => {
    cancel();
    if (next !== value) latestCommit.current(next);
  };
  const schedule = (next: string) => {
    cancel();
    if (!composing.current) timer.current = setTimeout(() => apply(next), 300);
  };
  return (
    <input
      type={type}
      value={text}
      placeholder={placeholder}
      min={type === "number" ? "0" : undefined}
      step={type === "number" ? "0.01" : undefined}
      onChange={(e) => {
        setText(e.target.value);
        schedule(e.target.value);
      }}
      onCompositionStart={() => {
        composing.current = true;
        cancel();
      }}
      onCompositionEnd={(e) => {
        composing.current = false;
        schedule(e.currentTarget.value);
      }}
      onBlur={() => {
        if (!composing.current) apply(text);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter" && !e.nativeEvent.isComposing) {
          e.preventDefault();
          apply(text);
        }
      }}
    />
  );
}
