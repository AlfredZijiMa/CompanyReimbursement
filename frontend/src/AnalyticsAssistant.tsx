import React, { useEffect, useRef, useState } from "react";
import { ClaimAnalysis, type Report, type Analysis } from "./ClaimAnalysis";
import { api } from "./api";
import type { User } from "./types";
import "./AnalyticsAssistant.css";

type Metric = "count" | "claimed" | "approved" | "paid" | "unpaid";
export type Dashboard = {
  filters: Record<string, string>;
  summary: Record<Metric, number | string> & { scope: string };
};
type Session = { conversation: string; question: string };
type Message = {
  question: string;
  scope: string;
  filters: Record<string, string>;
  answer: string;
  unavailable?: boolean;
  report?: Report;
  analysis?: Analysis;
  fact: { metric: Metric; unit: string; value: string } | null;
  citations: { id: string; title: string; excerpt: string; url: string }[];
};
type Props = {
  lang: string;
  user: User;
  mode: "fixture" | "deepseek";
  dashboard: Dashboard | null;
};

export function AnalyticsAssistant({ lang, user, mode, dashboard }: Props) {
  const zh = lang === "zh";
  const title = zh ? "棱光助手" : "FACET Assistant";
  const [open, setOpen] = useState(false),
    [history, setHistory] = useState(false),
    [sessions, setSessions] = useState<Session[]>([]),
    [cid, setCid] = useState(""),
    [messages, setMessages] = useState<Message[]>([]),
    [q, setQ] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(false);
  const generation = useRef(0),
    pending = useRef(false),
    list = useRef<HTMLDivElement>(null),
    launcher = useRef<HTMLButtonElement>(null),
    input = useRef<HTMLInputElement>(null);
  const register = user.roles.some((r) =>
    ["ACCOUNTING_ADMIN", "TICKET_REGISTER"].includes(r),
  );
  const policyOnly = !register && user.roles.includes("HR_ADMIN");
  const prompts = zh
    ? [
        "待付總額是多少？如何計算？",
        "目前有多少張報銷單？",
        "如何計算部分付款？",
      ]
    : [
        "How much is unpaid and what counts?",
        "How many claims are visible?",
        "How are partial payments counted?",
      ];
  if (mode === "deepseek" && !register && !policyOnly)
    prompts.unshift(
      zh
        ? "哪張金額最高？按類型分析報銷單。"
        : "Highest claim and breakdown by type?",
    );
  const labels = zh
    ? {
        count: "單數",
        claimed: "申報",
        approved: "已核准",
        paid: "已付",
        unpaid: "待付",
      }
    : {
        count: "Claims",
        claimed: "Claimed",
        approved: "Approved",
        paid: "Paid",
        unpaid: "Unpaid",
      };
  const filters = dashboard?.filters ?? {};
  const scope = dashboard
    ? zh
      ? "已套用的篩選"
      : "Applied filters"
    : user.analytics
      ? zh
        ? "分析權限範圍"
        : "Your analytics scope"
      : register
        ? zh
          ? "登記冊總計"
          : "Register totals"
        : policyOnly
          ? zh
            ? "政策查詢"
            : "Policy only"
          : zh
            ? "你有權查看的報銷單"
            : "Claims you can access";
  function reset() {
    generation.current++;
    pending.current = false;
    setBusy(false);
    setError(false);
    setMessages([]);
    setCid("");
    setHistory(false);
    setQ("");
  }
  useEffect(reset, [lang, dashboard]);
  useEffect(() => {
    if (open && !history) input.current?.focus();
  }, [open, history]);
  useEffect(() => {
    const stream = list.current;
    if (!stream) return;
    const last = stream.querySelector<HTMLElement>(
      "article:last-child:has(.claim-analysis)",
    );
    stream.scrollTop = last
      ? stream.scrollTop +
        last.getBoundingClientRect().top -
        stream.getBoundingClientRect().top -
        12
      : stream.scrollHeight;
  }, [messages, busy, history, open]);
  function close() {
    setOpen(false);
    setHistory(false);
    requestAnimationFrame(() => launcher.current?.focus());
  }
  async function run(task: () => Promise<() => void>) {
    if (pending.current) return;
    const version = ++generation.current;
    pending.current = true;
    setBusy(true);
    setError(false);
    try {
      const apply = await task();
      if (version === generation.current) apply();
    } catch {
      if (version === generation.current) setError(true);
    } finally {
      if (version === generation.current) {
        pending.current = false;
        setBusy(false);
      }
    }
  }
  function showHistory() {
    void run(async () => {
      const data = await api<{ sessions: Session[] }>("/assistant/history");
      return () => {
        setSessions(data.sessions);
        setHistory(true);
      };
    });
  }
  function restore(id: string) {
    void run(async () => {
      const data = await api<{ messages: Message[] }>(
        "/assistant/history/" + id,
      );
      return () => {
        setMessages(data.messages);
        setCid(id);
        setHistory(false);
        setQ("");
      };
    });
  }
  function remove(id: string) {
    if (!window.confirm(zh ? "刪除此對話？" : "Delete this chat?")) return;
    void run(async () => {
      await api("/assistant/delete/" + id, {});
      return () => {
        setSessions((s) => s.filter((item) => item.conversation !== id));
        if (cid === id) {
          setCid("");
          setMessages([]);
          setQ("");
        }
      };
    });
  }
  function ask() {
    const question = q.trim();
    if (!question) return;
    void run(async () => {
      const result = await api<Message & { conversation: string }>(
        "/assistant/ask" + (cid ? "/" + cid : ""),
        { question, language: zh ? "zh" : "en", filters },
      );
      return () => {
        setCid(result.conversation);
        setMessages((old) => [...old, { ...result, question }]);
        setQ("");
        requestAnimationFrame(() => input.current?.focus());
      };
    });
  }
  const suggestions = (
    <div className="ask-prompts">
      {prompts.slice(policyOnly ? 2 : register ? 1 : 0).map((p) => (
        <button
          type="button"
          key={p}
          disabled={busy}
          onClick={() => {
            setQ(p);
            setError(false);
            input.current?.focus();
          }}
        >
          {p}
        </button>
      ))}
    </div>
  );
  const detail = (values: Record<string, string>) =>
    Object.values(values).filter(Boolean).join(" · ");
  if (!open)
    return (
      <button
        className="facet-launch primary"
        ref={launcher}
        type="button"
        aria-expanded={false}
        title={title}
        onClick={() => {
          setOpen(true);
          if (cid && !pending.current) {
            setMessages([]);
            restore(cid);
          }
        }}
      >
        <svg viewBox="0 0 44 44" width="44" height="44" aria-hidden="true">
          <path d="M21 13V8" stroke="#ffda91" strokeWidth="2.5" />
          <circle cx="21" cy="6" r="3" fill="#ffda91" />
          <path
            d="M5 21a10 10 0 0 1 10-10h12a10 10 0 0 1 10 10v5a10 10 0 0 1-10 10h-9l-8 5v-6a10 10 0 0 1-5-9Z"
            fill="white"
          />
          <rect
            x="9"
            y="16"
            width="24"
            height="15"
            rx="7.5"
            fill="var(--brand-dark)"
          />
          <path
            d="M16 22v3m10-3v3"
            stroke="white"
            strokeWidth="3"
            strokeLinecap="round"
          />
          <path
            d="M36 3l1.8 5.2L43 10l-5.2 1.8L36 17l-1.8-5.2L29 10l5.2-1.8Z"
            fill="#ffda91"
            stroke="var(--brand)"
            strokeWidth="1.4"
          />
        </svg>
        <span>{zh ? "詢問棱光助手" : "Ask FACET"}</span>
      </button>
    );
  return (
    <aside
      className="facet-ask"
      aria-label={title}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          close();
        }
      }}
    >
      <div className="ask-header">
        <strong>{title}</strong>
        <button
          type="button"
          onClick={close}
          aria-label={zh ? "收合助手" : "Collapse assistant"}
        >
          ›
        </button>
      </div>
      <div className="ask-tools">
        <button
          type="button"
          aria-expanded={history}
          disabled={busy}
          onClick={() =>
            history ? (cid ? restore(cid) : setHistory(false)) : showHistory()
          }
        >
          {history
            ? zh
              ? "返回對話"
              : "Back to chat"
            : zh
              ? "歷史對話"
              : "Chat history"}
        </button>
        <button
          type="button"
          onClick={() => {
            reset();
            input.current?.focus();
          }}
        >
          {zh ? "+ 新對話" : "+ New chat"}
        </button>
      </div>
      {history ? (
        <div className="ask-sessions">
          <h2>{zh ? "歷史對話" : "Chat history"}</h2>
          <p>
            {zh
              ? "重新開啟時按目前權限更新數字。"
              : "Totals refresh with your current access when reopened."}
          </p>
          {!sessions.length && <p>{zh ? "未有對話" : "No chats yet."}</p>}
          {sessions.map((s) => (
            <div key={s.conversation}>
              <button
                type="button"
                disabled={busy}
                onClick={() => restore(s.conversation)}
              >
                {s.question}
              </button>
              <button
                type="button"
                disabled={busy}
                aria-label={zh ? "刪除對話" : "Delete chat"}
                onClick={() => remove(s.conversation)}
              >
                ×
              </button>
            </div>
          ))}
        </div>
      ) : (
        <>
          <div className="ask-context">
            {scope}
            {detail(filters) && " · " + detail(filters)}
          </div>
          <div
            className="ask-stream"
            ref={list}
            role="log"
            aria-label={zh ? "對話" : "Conversation"}
          >
            {!messages.length && (
              <div className="ask-intro">
                <h2>{zh ? "有甚麼可以幫你？" : "How can I help?"}</h2>
                <p>
                  {zh
                    ? "查閱報銷規則及你獲授權的數據。"
                    : "Explore reimbursement rules and the figures available to you."}
                </p>
              </div>
            )}
            {messages.map((m, i) => {
              const fact = m.fact;
              const stale =
                m.unavailable ||
                (fact &&
                  dashboard &&
                  JSON.stringify(Object.entries(m.filters).sort()) ===
                    JSON.stringify(Object.entries(filters).sort()) &&
                  (m.scope !== dashboard.summary.scope ||
                    String(dashboard.summary[fact.metric]) !== fact.value));
              return (
                <article key={i}>
                  <p className="ask-question">{m.question}</p>
                  {detail(m.filters) && <small>{detail(m.filters)}</small>}
                  {stale ? (
                    <p>
                      {zh
                        ? "資料或權限已變更，請重新套用篩選。"
                        : "Data or access changed. Apply the filters again."}
                    </p>
                  ) : (
                    <>
                      {fact && (
                        <p className="ask-fact">
                          {labels[fact.metric]}{" "}
                          <strong>
                            {fact.unit === "HKD" ? "HKD " : ""}
                            {fact.value}
                          </strong>
                        </p>
                      )}
                      {m.analysis && m.report && (
                        <ClaimAnalysis
                          report={m.report}
                          analysis={m.analysis}
                          lang={lang}
                        />
                      )}
                      {m.answer && <p>{m.answer}</p>}
                      {m.citations.map((c) => (
                        <details key={c.id}>
                          <summary>
                            {zh ? "政策來源" : "Source"} · {c.title}
                          </summary>
                          <p>{c.excerpt}</p>
                          <a href={c.url} target="_blank" rel="noreferrer">
                            {zh ? "查看公開來源" : "View public source"}
                          </a>
                        </details>
                      ))}
                    </>
                  )}
                </article>
              );
            })}
            {busy && <p role="status">{zh ? "處理中…" : "Working…"}</p>}
          </div>
          <div className="ask-compose">
            {messages[messages.length - 1]?.report ? (
              <details className="analysis-prompts">
                <summary>{zh ? "建議問題" : "Suggested questions"}</summary>
                {suggestions}
              </details>
            ) : (
              suggestions
            )}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                ask();
              }}
            >
              <input
                ref={input}
                aria-label={zh ? "問題" : "Question"}
                maxLength={400}
                placeholder={zh ? "輸入問題…" : "Ask a question…"}
                value={q}
                disabled={busy}
                onChange={(e) => setQ(e.target.value)}
              />
              <button
                className="primary"
                type="submit"
                disabled={busy || !q.trim()}
              >
                {zh ? "查詢" : "Ask"}
              </button>
            </form>
            <small>
              {mode === "fixture"
                ? zh
                  ? "離線範例 · 請選擇範例問題"
                  : "Offline examples · Select a suggested question"
                : zh
                  ? "問題會傳送至 DeepSeek。請勿輸入敏感資料。"
                  : "Questions go to DeepSeek. Keep sensitive data out."}
            </small>
          </div>
        </>
      )}
      {error && (
        <p role="alert">
          {zh ? "無法完成請求，請重試。" : "Request failed. Please try again."}
        </p>
      )}
    </aside>
  );
}
