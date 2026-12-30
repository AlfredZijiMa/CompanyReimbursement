import React, { useEffect, useState } from "react";
import { api } from "./api";
import { translator, types, time } from "./types";
import type { Dashboard } from "./AnalyticsAssistant";
type Summary = {
  assistant?: "fixture" | "deepseek";
  count: number;
  claimed: string;
  approved: string;
  paid: string;
  unpaid: string;
  statuses: Record<string, number>;
  scope: string;
};
export function Analytics({
  lang,
  onDashboard,
}: {
  lang: string;
  onDashboard: (dashboard: Dashboard | null) => void;
}) {
  const tr = translator(lang),
    [filters, setFilters] = useState({
      from: "",
      to: "",
      department: "",
      type: "",
    }),
    [applied, setApplied] = useState(filters),
    [data, setData] = useState<Summary | null>(null),
    [error, setError] = useState(""),
    [loading, setLoading] = useState(false);
  const load = () => {
    if (loading) return;
    setLoading(true);
    setError("");
    setData(null);
    void api<Summary>("/analytics?" + new URLSearchParams(filters))
      .then((r) => {
        setApplied(filters);
        setData(r);
        setError("");
      })
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  };
  useEffect(load, []);
  useEffect(() => {
    onDashboard(data ? { filters: applied, summary: data } : null);
    return () => onDashboard(null);
  }, [applied, data, onDashboard]);
  return (
    <section>
      <h1>{lang === "zh" ? "報銷分析" : "Reimbursement analytics"}</h1>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          load();
        }}
      >
        <div className="toolbar">
          {(["from", "to", "department"] as const).map((k) => (
            <label key={k}>
              {k === "from"
                ? lang === "zh"
                  ? "開始日期"
                  : "From"
                : k === "to"
                  ? lang === "zh"
                    ? "結束日期"
                    : "To"
                  : tr("Department")}
              <input
                type={k === "department" ? "text" : "date"}
                value={filters[k]}
                onChange={(e) =>
                  setFilters({ ...filters, [k]: e.target.value })
                }
              />
            </label>
          ))}
          <label>
            {tr("Type")}
            <select
              value={filters.type}
              onChange={(e) => setFilters({ ...filters, type: e.target.value })}
            >
              <option value="">{tr("All")}</option>
              {types.map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
          </label>
          <button disabled={loading}>{lang === "zh" ? "套用" : "Apply"}</button>
        </div>
      </form>
      <p>
        {lang === "zh"
          ? "按香港提交日期篩選；草稿使用建立日期。待付金額包括待付款及付款處理中。"
          : "Dates use Hong Kong submission dates, or creation dates for drafts. Unpaid includes awaiting and in-progress payments."}
      </p>
      {error && <p role="alert">{error}</p>}
      {loading && <p role="status">{tr("Loading…")}</p>}
      {data && (
        <>
          <p>
            {data.scope === "company"
              ? lang === "zh"
                ? "全公司"
                : "Company-wide"
              : lang === "zh"
                ? "獲授權部門"
                : "Authorized departments"}
          </p>
          <dl className="analytics-totals">
            {(
              [
                ["count", lang === "zh" ? "報銷數量" : "Ticket count"],
                ["claimed", tr("Claimed HKD")],
                ["approved", tr("Approved HKD")],
                ["paid", lang === "zh" ? "已付港幣" : "Paid HKD"],
                ["unpaid", lang === "zh" ? "待付港幣" : "Unpaid HKD"],
              ] as const
            ).map(([k, label]) => (
              <div key={k}>
                <dt>{label}</dt>
                <dd>{data[k]}</dd>
              </div>
            ))}
          </dl>
          <table>
            <thead>
              <tr>
                <th>{tr("Status")}</th>
                <th>{lang === "zh" ? "數量" : "Count"}</th>
              </tr>
            </thead>
            <tbody>
              {Object.entries(data.statuses).map(([s, n]) => (
                <tr key={s}>
                  <td>{tr(s)}</td>
                  <td>{n}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </section>
  );
}
