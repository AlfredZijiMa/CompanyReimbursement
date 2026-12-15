import { useConfirmation } from "./confirmation";
import React, { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { api } from "./api";
import { Modal } from "./modal";
import { time, translator } from "./types";
type Notice = {
  id: number;
  ticket_id: number;
  ticket_number: string | null;
  kind: string;
  node: string;
  read_at: string | null;
  created_at: string;
};
export type TicketActivity = {
  mine: boolean;
  review: boolean;
  reports: boolean;
};
type Inbox = { items: Notice[]; unread: number; activity?: TicketActivity };
export function NotificationCenter({
  lang,
  onActivity,
}: {
  lang: string;
  onActivity: (activity?: TicketActivity) => void;
}) {
  const confirmAction = useConfirmation();
  const zh = lang === "zh",
    tr = translator(lang),
    navigate = useNavigate(),
    location = useLocation();
  const [open, setOpen] = useState(false),
    [data, setData] = useState<Inbox>({ items: [], unread: 0 });
  const [error, setError] = useState(""),
    [loading, setLoading] = useState(false),
    [busy, setBusy] = useState(false);
  const sequence = useRef(0),
    alive = useRef(true),
    trigger = useRef<HTMLButtonElement>(null);
  const load = async () => {
    const request = ++sequence.current;
    setLoading(true);
    try {
      const result = await api<Inbox>("/notifications");
      if (alive.current && request === sequence.current) {
        setData(result);
        onActivity(result.activity);
        setError("");
      }
    } catch (e) {
      if (alive.current && request === sequence.current)
        setError((e as Error).message);
    } finally {
      if (alive.current && request === sequence.current) setLoading(false);
    }
  };
  useEffect(() => {
    alive.current = true;
    const refresh = () => void load();
    refresh();
    const timer = window.setInterval(refresh, 30000);
    window.addEventListener("focus", refresh);
    window.addEventListener("ticket-updated", refresh);
    return () => {
      alive.current = false;
      ++sequence.current;
      clearInterval(timer);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("ticket-updated", refresh);
    };
  }, [location.pathname]);
  useEffect(() => {
    if (location.pathname === "/notifications") {
      setOpen(true);
      navigate("/dashboard", { replace: true });
    }
  }, [location.pathname]);
  const action = async (path: string, after?: () => void) => {
    setBusy(true);
    ++sequence.current;
    try {
      await api(path, {});
      await load();
      after?.();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const names: Record<string, string[]> = {
    SUBMITTED: ["已提交", "Submitted"],
    RESUBMITTED: ["已重新提交", "Resubmitted"],
    RETURNED: ["退回修改", "Returned"],
    APPROVED: ["審批通過", "Review approved"],
    ACCOUNTING_READY: ["會計確認", "Accounting confirmed"],
    READY_FOR_PAYMENT: ["待付款", "Ready for payment"],
    PAYMENT_RECORDED: ["付款成功", "Payment succeeded"],
    PAYMENT_SUCCEEDED: ["付款成功", "Payment succeeded"],
    PAYMENT_FAILED: ["付款失敗", "Payment failed"],
    ACTION_REQUIRED: ["待你處理", "Action required"],
  };
  names.PRINT_SUMMARY = [
    "會計已審批。請列印摘要，連同紙本憑證交予會計部。",
    "Accounting approved. Print the summary and deliver it with your paper evidence to Accounting.",
  ];
  return (
    <>
      <button
        ref={trigger}
        className="notification-bell"
        aria-label={(zh ? "通知" : "Notifications") + ` (${data.unread})`}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => {
          setOpen(true);
          void load();
        }}
      >
        <svg
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          aria-hidden="true"
        >
          <path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M9 21h6" />
        </svg>
        {data.unread > 0 && (
          <span className="notification-badge" aria-hidden="true">
            {data.unread > 99 ? "99+" : data.unread}
          </span>
        )}
      </button>
      {open && (
        <Modal
          label={zh ? "通知" : "Notifications"}
          returnFocus={trigger}
          dismissOnBackdrop
          cancel={() => {
            if (!busy) setOpen(false);
          }}
        >
          <div className="notification-panel">
            <div className="section-heading">
              <h2>
                {zh ? "通知" : "Notifications"} ({data.unread})
              </h2>
              <button disabled={busy} onClick={() => setOpen(false)}>
                {zh ? "關閉" : "Close"}
              </button>
            </div>
            <div className="toolbar">
              <button disabled={busy || loading} onClick={() => void load()}>
                {zh ? "重新整理" : "Refresh"}
              </button>
              <button
                disabled={busy || !data.unread}
                onClick={() => void action("/notifications/read-all")}
              >
                {zh ? "全部標示已讀" : "Mark all read"}
              </button>
              <button
                className="danger"
                disabled={busy || !data.items.length}
                onClick={async () => {
                  if (
                    await confirmAction(
                      zh
                        ? "刪除您的全部通知？不會刪除報銷或審批記錄。"
                        : "Delete all your notifications? Reimbursement and approval records will remain.",
                    )
                  )
                    void action("/notifications/delete-all");
                }}
              >
                {zh ? "刪除全部通知" : "Delete all notifications"}
              </button>
            </div>
            <p className="muted">
              {zh
                ? "每張報銷單只顯示一則與你有關的最新通知。"
                : "Each ticket shows its latest update relevant to you."}
            </p>
            {error && <p role="alert">{error}</p>}
            {loading && <p role="status">{tr("Loading…")}</p>}
            {!loading && !error && !data.items.length && (
              <p>{zh ? "暫無通知。" : "No notifications."}</p>
            )}
            <ul className="notification-list">
              {data.items.map((n) => (
                <li key={n.id} className={n.read_at ? "" : "unread"}>
                  <button
                    disabled={busy}
                    onClick={() =>
                      void action(`/notifications/${n.id}/read`, () => {
                        setOpen(false);
                        navigate("/dashboard?ticket=" + n.ticket_id);
                      })
                    }
                  >
                    {!n.read_at && (
                      <strong>{zh ? "未讀 · " : "Unread · "}</strong>
                    )}
                    {names[n.kind]?.[zh ? 0 : 1] || n.kind} · #
                    {n.ticket_number || n.ticket_id}
                    {n.node ? " · " + tr(n.node) : ""}
                    <small>{time(n.created_at)}</small>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </Modal>
      )}
    </>
  );
}
