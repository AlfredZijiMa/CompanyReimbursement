import React, { useEffect, useState } from "react";
import { api } from "./api";
import { useConfirmation } from "./confirmation";
import { ticketLabel, displayNumber, time, translator } from "./types";
import { SelectionBar, useTicketSelection } from "./ticket-selection";

type TicketRow = {
  id: number;
  ticket_number: string | null;
  draft_number?: string | null;
  title: string;
  claimant: string;
  status: string;
  revision: number;
};
type AuditRow = {
  id: number;
  occurred_at: string;
  actor: string;
  action: string;
  detail: string;
};
type Page<T> = { items: T[]; more: boolean };

export function AdminRecords({
  lang,
  audit = false,
}: {
  lang: string;
  audit?: boolean;
}) {
  const zh = lang === "zh",
    tr = translator(lang),
    confirm = useConfirmation();
  const [page, setPage] = useState(1),
    [search, setSearch] = useState(""),
    [refresh, setRefresh] = useState(0);
  const [tickets, setTickets] = useState<TicketRow[]>([]),
    [events, setEvents] = useState<AuditRow[]>([]);
  const [more, setMore] = useState(false),
    [loading, setLoading] = useState(true),
    [busy, setBusy] = useState(false);
  const [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const selection = useTicketSelection();
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    selection.setIds([]);
    async function load() {
      try {
        if (audit) {
          const result = await api<Page<AuditRow>>("/admin/audit?page=" + page);
          if (active) {
            setEvents(result.items);
            setMore(result.more);
          }
        } else {
          const result = await api<Page<TicketRow>>(
            "/admin/tickets?" +
              new URLSearchParams({ page: String(page), search }),
          );
          if (active) {
            setTickets(result.items);
            setMore(result.more);
          }
        }
      } catch (e) {
        if (active) setError((e as Error).message);
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [audit, page, search, refresh]);

  async function remove(ticket: TicketRow) {
    const name = ticketLabel(ticket, tr("New ticket"));
    setBusy(true);
    try {
      if (
        !(await confirm(
          zh
            ? `刪除 ${name}？此報銷單將從所有人的工作清單移除。系統會保留付款及審計記錄。`
            : `Delete ${name}? This removes the ticket from everyone’s work lists. Payment records and audit history are retained.`,
        ))
      )
        return;
      await api("/admin/tickets/" + ticket.id + "/delete", {
        revision: ticket.revision,
      });
      setNotice((zh ? "已刪除 " : "Deleted ") + name);
      if (tickets.length === 1 && page > 1) setPage(page - 1);
      setRefresh((n) => n + 1);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function removeSelected() {
    const rows = tickets
      .filter((t) => selection.ids.includes(t.id))
      .map(({ id, revision }) => ({ id, revision }));
    setBusy(true);
    try {
      if (
        !(await confirm(
          zh
            ? `刪除所選的 ${rows.length} 張報銷單？所有人的工作清單都會移除這些報銷單，付款及審計記錄將保留。`
            : `Delete ${rows.length} selected tickets from everyone’s work lists? Payment records and audit history are retained.`,
        ))
      )
        return;
      await api("/admin/tickets/delete", { tickets: rows });
      setNotice(
        zh
          ? `已刪除 ${rows.length} 張報銷單`
          : `Tickets deleted: ${rows.length}`,
      );
      if (rows.length === tickets.length && page > 1) setPage(page - 1);
      setRefresh((n) => n + 1);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const headers = audit
    ? [
        zh ? "時間" : "Time",
        zh ? "管理員" : "Administrator",
        zh ? "操作" : "Action",
        zh ? "詳情" : "Details",
      ]
    : [tr("Title"), tr("Applicant"), tr("Status"), tr("Actions")];
  return (
    <section>
      <h1>
        {audit
          ? zh
            ? "管理員審計記錄"
            : "Admin audit log"
          : zh
            ? "報銷單管理"
            : "Ticket management"}
      </h1>
      {!audit && (
        <label>
          {tr("Search")}
          <input
            type="search"
            placeholder={
              zh
                ? "報銷單編號、標題或申請人"
                : "Ticket number, title or applicant"
            }
            value={search}
            onChange={(e) => {
              setPage(1);
              setSearch(e.target.value);
            }}
          />
        </label>
      )}
      {notice && <p role="status">{notice}</p>}
      {error && (
        <p role="alert">
          {error}{" "}
          <button onClick={() => setRefresh((n) => n + 1)}>
            {tr("Retry")}
          </button>
        </p>
      )}
      {loading ? (
        <p role="status">{tr("Loading…")}</p>
      ) : (
        !error && (
          <>
            {!audit && (
              <SelectionBar
                lang={lang}
                eligible={tickets.map((t) => t.id)}
                selection={selection}
                busy={busy}
                action="delete"
                onAction={removeSelected}
              />
            )}
            <div className="report-table-scroll">
              <table>
                <thead>
                  <tr>
                    {!audit && <th scope="col">{zh ? "選取" : "Select"}</th>}
                    {headers.map((h) => (
                      <th scope="col" key={h}>
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {audit
                    ? events.map((e) => (
                        <tr key={e.id}>
                          <td>{time(e.occurred_at)}</td>
                          <td>{e.actor}</td>
                          <td>{e.action.replaceAll("_", " ").toLowerCase()}</td>
                          <td>{e.detail || "—"}</td>
                        </tr>
                      ))
                    : tickets.map((t) => (
                        <tr key={t.id}>
                          <td>
                            <input
                              className="ticket-select"
                              type="checkbox"
                              disabled={busy}
                              checked={selection.ids.includes(t.id)}
                              aria-label={
                                (zh ? "選取" : "Select") +
                                " #" +
                                displayNumber(t)
                              }
                              onChange={() => selection.toggle(t.id)}
                            />
                          </td>
                          <td>{ticketLabel(t, tr("New ticket"))}</td>
                          <td>{t.claimant}</td>
                          <td>{tr(t.status)}</td>
                          <td>
                            <button
                              className="danger"
                              disabled={busy}
                              onClick={() => void remove(t)}
                            >
                              {zh ? "刪除報銷單" : "Delete ticket"}
                            </button>
                          </td>
                        </tr>
                      ))}
                </tbody>
              </table>
            </div>
            {!(audit ? events : tickets).length && <p>{tr("No results")}</p>}
            <div className="toolbar">
              <button
                disabled={page === 1 || busy}
                onClick={() => setPage(page - 1)}
              >
                {tr("Previous")}
              </button>
              <span>
                {tr("Page")} {page}
              </span>
              <button
                disabled={!more || busy}
                onClick={() => setPage(page + 1)}
              >
                {tr("Next")}
              </button>
            </div>
          </>
        )
      )}
    </section>
  );
}
