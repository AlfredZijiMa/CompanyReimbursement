import React, { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Reports } from "./management";
import { api } from "./api";
import { statuses, time, translator, types } from "./types";

type Entry = {
  id: number;
  number: string;
  applicant: string;
  company: string | null;
  issued_at: string | null;
  status: string;
  history: { kind: string; actor: string; created_at: string }[];
};

const events: Record<string, [string, string]> = {
  SUBMITTED: ["Submitted", "已提交"],
  RECALLED: ["Recalled", "已撤回"],
  RESUBMITTED: ["Resubmitted", "已重新提交"],
  RETURNED: ["Returned", "已退回"],
  DRAFT_DELETED: ["Deleted by applicant", "申請人已刪除"],
  ADMIN_TICKET_DELETED: ["Deleted by administrator", "管理員已刪除"],
  ARCHIVED: ["Archived", "已封存"],
};

export function AccountingReports({
  lang,
  operator,
  register,
  weekly,
}: {
  lang: string;
  operator: string;
  register: boolean;
  weekly: boolean;
}) {
  const [params] = useSearchParams(),
    zh = lang === "zh";
  const views = [
    ...(register ? [["analysis", "Accounting analysis", "會計分析"]] : []),
    ...(weekly
      ? [
          ["weekly", "Outstanding dispatches", "待付款簽收"],
          ["history", "Report history", "報表記錄"],
        ]
      : []),
  ];
  const tab = views.find((v) => v[0] === params.get("tab"))?.[0] ?? views[0][0];
  return (
    <>
      <header className="register-header">
        <h1>{zh ? "會計報表" : "Accounting reports"}</h1>
        <nav className="toolbar" aria-label={zh ? "報表類別" : "Report views"}>
          {views.map(([key, en, tc]) => (
            <Link
              key={key}
              aria-current={tab === key ? "page" : undefined}
              to={"?tab=" + key}
            >
              {zh ? tc : en}
            </Link>
          ))}
        </nav>
      </header>
      {tab === "analysis" ? (
        <AccountingAnalysis
          key={params.get("tab") === "register" ? "issued" : "all"}
          lang={lang}
          initiallyIssued={params.get("tab") === "register"}
        />
      ) : (
        <Reports
          key={tab}
          lang={lang}
          operator={operator}
          historyView={tab === "history"}
        />
      )}
    </>
  );
}

type AnalysisRow = Entry & {
  record_date: string;
  claim_type: string;
  claimed_amount: string;
  approved_amount: string | null;
};
type Analysis = {
  items: AnalysisRow[];
  count: number;
  claimed: string;
  approved: string;
  companies: { id: number; name: string }[];
};
function AccountingAnalysis({
  lang,
  initiallyIssued,
}: {
  lang: string;
  initiallyIssued: boolean;
}) {
  const zh = lang === "zh",
    tr = translator(lang);
  const [kinds, setKinds] = useState<string[]>([]);
  const [filters, setFilters] = useState({
    number: "",
    company: "",
    applicant: "",
    status: "",
    issued_only: initiallyIssued ? "1" : "",
  });
  const [dateBasis, setDateBasis] = useState("issued");
  const [start, setStart] = useState(""),
    [end, setEnd] = useState("");
  const issuedDate = zh ? "報銷單發號日期" : "Ticket issued date";
  const createdDate = zh ? "草稿建立日期" : "Draft created date";
  const typeLabel = zh ? "報銷類別" : "Reimbursement types";
  const update = (key: keyof typeof filters, value: string) =>
    setFilters((current) => ({ ...current, [key]: value }));
  const [result, setResult] = useState<Analysis | null>(null),
    [loaded, setLoaded] = useState(""),
    [error, setError] = useState("");
  const params = new URLSearchParams({
    ...filters,
    ...(dateBasis === "issued"
      ? { issued_from: start, issued_through: end }
      : { start, end }),
  });
  kinds.forEach((kind) => params.append("type", kind));
  const query = params.toString(),
    invalid = Boolean(start && end && start > end);
  useEffect(() => {
    let current = true;
    setError("");
    if (!invalid)
      api<Analysis>("/admin/accounting-analysis?" + query)
        .then((data) => {
          if (current) {
            setResult(data);
            setLoaded(query);
          }
        })
        .catch((e) => {
          if (current) setError(e.message);
        });
    return () => {
      current = false;
    };
  }, [query, invalid]);
  const data = !invalid && !error && loaded === query && result;
  return (
    <section className="accounting-analysis">
      <h2>{zh ? "會計分析" : "Accounting analysis"}</h2>
      <div className="analysis-controls">
        <div className="report-filters">
          <div className="analysis-types">
            <span id="analysis-type-label">{typeLabel}</span>
            <details
              onBlur={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget))
                  e.currentTarget.open = false;
              }}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  e.currentTarget.open = false;
                  e.currentTarget.querySelector("summary")?.focus();
                }
              }}
            >
              <summary aria-labelledby="analysis-type-label analysis-type-selection">
                <span id="analysis-type-selection">
                  {kinds.length ? kinds.map(tr).join(", ") : tr("All")}
                </span>
              </summary>
              <div
                className="analysis-type-options"
                role="group"
                aria-labelledby="analysis-type-label"
              >
                <label>
                  <input
                    type="checkbox"
                    checked={!kinds.length}
                    onChange={() => setKinds([])}
                  />
                  {tr("All")}
                </label>
                {types.map((kind) => (
                  <label key={kind}>
                    <input
                      type="checkbox"
                      checked={kinds.includes(kind)}
                      onChange={() =>
                        setKinds((current) =>
                          current.includes(kind)
                            ? current.filter((v) => v !== kind)
                            : [...current, kind],
                        )
                      }
                    />
                    {tr(kind)}
                  </label>
                ))}
              </div>
            </details>
          </div>
          <label>
            {zh ? "報銷單編號" : "Ticket number"}
            <input
              type="search"
              value={filters.number}
              onChange={(e) => update("number", e.target.value)}
            />
          </label>
          <label>
            {zh ? "公司" : "Company"}
            <select
              value={filters.company}
              onChange={(e) => update("company", e.target.value)}
            >
              <option value="">{tr("All")}</option>
              {result?.companies.map((c) => (
                <option value={c.id} key={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            {tr("Applicant")}
            <input
              type="search"
              value={filters.applicant}
              onChange={(e) => update("applicant", e.target.value)}
            />
          </label>
          <label>
            {tr("Status")}
            <select
              value={filters.status}
              onChange={(e) => update("status", e.target.value)}
            >
              <option value="">{tr("All")}</option>
              {[
                ...statuses.slice(1),
                "Recalled",
                "Deleted",
                "Deleted after recall",
              ].map((s) => (
                <option key={s} value={s}>
                  {trackingStatus(s, lang)}
                </option>
              ))}
            </select>
          </label>
          <label>
            {zh ? "報銷單範圍" : "Ticket scope"}
            <select
              value={filters.issued_only}
              onChange={(e) => update("issued_only", e.target.value)}
            >
              <option value="">{zh ? "所有報銷單" : "All tickets"}</option>
              <option value="1">
                {zh ? "只顯示已發號報銷單" : "Issued tickets only"}
              </option>
            </select>
          </label>
          <label>
            {zh ? "篩選日期類別" : "Filter by date"}
            <select
              value={dateBasis}
              onChange={(e) => setDateBasis(e.target.value)}
            >
              <option value="issued">{issuedDate}</option>
              <option value="created">{createdDate}</option>
            </select>
          </label>
          <label>
            {zh ? "開始日期" : "From date"}
            <input
              type="date"
              value={start}
              max={end || undefined}
              onChange={(e) => setStart(e.target.value)}
            />
          </label>
          <label>
            {zh ? "結束日期" : "Through date"}
            <input
              type="date"
              value={end}
              min={start || undefined}
              onChange={(e) => setEnd(e.target.value)}
            />
          </label>
        </div>
      </div>
      {invalid ? (
        <p role="alert">
          {zh
            ? "結束日期應等於或晚於開始日期。"
            : "End date must be on or after the start date."}
        </p>
      ) : error ? (
        <p role="alert">{error}</p>
      ) : !data ? (
        <p role="status">{zh ? "載入中…" : "Loading…"}</p>
      ) : (
        <>
          <p>
            {[
              filters.issued_only
                ? zh
                  ? "已發號報銷單"
                  : "Issued tickets only"
                : zh
                  ? "所有報銷單"
                  : "All tickets",
              kinds.length
                ? kinds.map(tr).join(" / ")
                : zh
                  ? "所有報銷類別"
                  : "All reimbursement types",
              filters.number,
              data.companies.find((c) => String(c.id) === filters.company)
                ?.name,
              filters.applicant,
              trackingStatus(filters.status, lang),
              (dateBasis === "issued" ? issuedDate : createdDate) +
                " (" +
                (zh ? "香港時間" : "Hong Kong time") +
                ") · " +
                (start || end
                  ? (start || tr("All")) + " – " + (end || tr("All"))
                  : zh
                    ? "所有日期"
                    : "All dates"),
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
          <div className="toolbar analysis-totals">
            <b>
              {zh ? "報銷單數目" : "Tickets"}: {data.count}
            </b>
            <span>
              {zh ? "申報總額" : "Total claimed"}: HKD {data.claimed}
            </span>
            <span>
              {zh ? "核准總額" : "Total approved"}: HKD {data.approved}
            </span>
            <button className="primary" onClick={() => window.print()}>
              {zh ? "列印分析報表" : "Print analysis"}
            </button>
          </div>
          <div className="report-table-scroll">
            <table>
              <thead>
                <tr>
                  {(zh
                    ? [
                        "編號",
                        "公司",
                        "申請人",
                        "報銷類別",
                        "建立日期",
                        "發號日期",
                        "狀態",
                        "申報 HKD",
                        "核准 HKD",
                        "紀錄",
                      ]
                    : [
                        "Number",
                        "Company",
                        "Applicant",
                        "Type",
                        "Created",
                        "Issued",
                        "Status",
                        "Claimed HKD",
                        "Approved HKD",
                        "History",
                      ]
                  ).map((s) => (
                    <th key={s} scope="col">
                      {s}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.items.map((r) => (
                  <tr key={r.id}>
                    <td>{r.number}</td>
                    <td>{r.company || "—"}</td>
                    <td>{r.applicant}</td>
                    <td>{tr(r.claim_type)}</td>
                    <td>{time(r.record_date)}</td>
                    <td>{time(r.issued_at)}</td>
                    <td>{trackingStatus(r.status, lang)}</td>
                    <td>{r.claimed_amount}</td>
                    <td>{r.approved_amount ?? "—"}</td>
                    <td>
                      {r.history.length ? (
                        <TicketHistory history={r.history} zh={zh} />
                      ) : (
                        "—"
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!data.count && (
            <p>{zh ? "沒有符合條件的報銷單。" : "No matching tickets."}</p>
          )}
        </>
      )}
    </section>
  );
}

function trackingStatus(value: string, lang: string) {
  return lang === "zh"
    ? {
        "Deleted after recall": "撤回後已刪除",
        Deleted: "已刪除",
        Recalled: "已撤回",
      }[value] || translator(lang)(value)
    : value;
}

function TicketHistory({
  history,
  zh,
}: {
  history: Entry["history"];
  zh: boolean;
}) {
  const list = (
    <ol>
      {history.map((e, i) => (
        <li key={i}>
          {time(e.created_at)} · {events[e.kind][zh ? 1 : 0]} · {e.actor}
        </li>
      ))}
    </ol>
  );
  return (
    <>
      <details className="analysis-history">
        <summary>{zh ? "查看紀錄" : "View history"}</summary>
        {list}
      </details>
      <div className="analysis-history-print">{list}</div>
    </>
  );
}
