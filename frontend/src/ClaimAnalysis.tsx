import React from "react";
import { translator } from "./types";

type Bucket = {
  label: string;
  count: number;
  total: string;
  share: string | null;
};
export type Analysis = {
  metric: "claimed" | "approved" | "paid" | "unpaid";
  mine: boolean;
};
export type Report = {
  count: number;
  total: string;
  stats: {
    name: "highest" | "lowest" | "average" | "median";
    value: string;
    number?: string | null;
    type?: string;
    status?: string;
    ties?: number;
  }[];
  groups: { name: "type" | "status" | "month"; items: Bucket[] }[];
};

function amount(value: string) {
  return value.replace(/\B(?=(\d{3})+\.)/g, ",");
}

export function ClaimAnalysis({
  report,
  analysis,
  lang,
}: {
  report: Report;
  analysis: Analysis;
  lang: string;
}) {
  const zh = lang === "zh",
    tr = translator(lang);
  const labels = zh
    ? {
        type: "報銷類型",
        status: "狀態",
        month: "月份",
        highest: "最高",
        lowest: "最低",
        average: "平均",
        median: "中位數",
        claimed: "申報",
        approved: "核准",
        paid: "已付",
        unpaid: "待付",
      }
    : {
        type: "By type",
        status: "By status",
        month: "By month",
        highest: "Highest",
        lowest: "Lowest",
        average: "Average",
        median: "Median",
        claimed: "claimed",
        approved: "approved",
        paid: "paid",
        unpaid: "outstanding",
      };
  const scope = analysis.mine
    ? zh
      ? "我的報銷單"
      : "My claims"
    : zh
      ? "可查看的報銷單"
      : "Visible claims";
  if (!report.count)
    return (
      <p>
        {scope} · {zh ? "沒有符合條件的報銷單。" : "No matching claims."}
      </p>
    );
  return (
    <section className="claim-analysis" aria-label={scope}>
      <small>
        {scope} ·{" "}
        {zh
          ? report.count + " 張"
          : report.count + (report.count === 1 ? " claim" : " claims")}
      </small>
      {report.stats.map((s) => (
        <div key={s.name} className="claim-stat">
          <div>
            {labels[s.name]} <strong>HKD {amount(s.value)}</strong>
          </div>
          {s.type && (
            <div>
              {[s.number, tr(s.type), tr(s.status || "")]
                .filter(Boolean)
                .join(" · ")}
            </div>
          )}
          {s.ties && s.ties > 1 && (
            <small>
              {zh
                ? "共 " + s.ties + " 張並列，顯示其中一張。"
                : "One of " + s.ties + " tied claims."}
            </small>
          )}
        </div>
      ))}
      <p>
        {zh
          ? labels[analysis.metric] + "總額"
          : "Total " + labels[analysis.metric]}{" "}
        <b>HKD {amount(report.total)}</b>
      </p>
      {report.groups.map((group, i) => (
        <details key={group.name} open={i === 0}>
          <summary>{labels[group.name]}</summary>
          <div className="claim-row">
            <span>{zh ? "組別" : "Group"}</span>
            <span>{zh ? "張數" : "Count"}</span>
            <span>HKD</span>
            <span>{zh ? "金額佔比" : "Share"}</span>
          </div>
          {group.items.map((item) => (
            <div key={item.label} className="claim-bucket">
              <div className="claim-row">
                <span>{tr(item.label)}</span>
                <span>{item.count}</span>
                <span>{amount(item.total)}</span>
                <span>{item.share !== null ? item.share + "%" : "—"}</span>
              </div>
              {item.share !== null && (
                <progress
                  max="100"
                  value={Number(item.share)}
                  aria-label={tr(item.label)}
                />
              )}
            </div>
          ))}
        </details>
      ))}
    </section>
  );
}
