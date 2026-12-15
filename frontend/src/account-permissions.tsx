import React, { useState } from "react";
import { translator } from "./types";

export function AccountPermissions({
  account,
  users,
  grants,
  lang,
  busy,
  send,
  editable,
}: {
  editable: boolean;
  account: { id?: number; active: boolean; admin_only?: boolean };
  users: { department: string }[];
  grants: { user_id: number; permission: string; department: string }[];
  lang: string;
  busy: boolean;
  send: (path: string, data: unknown) => Promise<boolean>;
}) {
  const tr = translator(lang),
    zh = lang === "zh";
  const [permission, setPermission] = useState("ACCOUNTING");
  const [department, setDepartment] = useState("*");
  const names: Record<string, string> = {
    ACCOUNTING: "Accounting",
    SIGNATURE: "Verify paper signatures",
    PAYOUT_LOW: "Low-value payments",
    PAYOUT_HIGH: "High-value payments",
    BATCH: "Weekly batches",
  };
  const label = (p: string) => (zh ? tr(p) : names[p] || p);
  if (!account.id)
    return (
      <p>
        {zh
          ? "先建立帳號，再開啟此帳號設定權限。"
          : "Create the account first, then reopen it to assign permissions."}
      </p>
    );
  if (account.admin_only)
    return (
      <p>
        {zh
          ? "功能管理帳號不參與報銷及付款作業。"
          : "Functional administrator accounts do not perform reimbursement or payment operations."}
      </p>
    );
  const assigned = grants.filter((g) => g.user_id === account.id);
  return (
    <section aria-label={tr("Operational permissions")}>
      <h3>{tr("Operational permissions")}</h3>
      {editable && (
        <p>
          {zh
            ? "權限按部門授予；帳號所屬部門不會自動限制此範圍。每次新增或移除會立即儲存。"
            : "Permissions are scoped by department, independently of the account’s own department. Each add or removal saves immediately."}
        </p>
      )}
      {!assigned.length && (
        <p>
          {zh ? "尚未授予操作權限。" : "No operational permissions assigned."}
        </p>
      )}
      {assigned.map((g) => (
        <div className="toolbar" key={g.permission + ":" + g.department}>
          <span>
            {label(g.permission)} ·{" "}
            {g.department === "*"
              ? zh
                ? "全部部門"
                : "All departments"
              : g.department}
          </span>
          {editable && !g.permission.startsWith("PAYOUT_") && (
            <button
              disabled={busy || !account.active}
              onClick={() => void send("/admin/grants", { ...g, remove: true })}
            >
              {tr("Remove")}
            </button>
          )}
        </div>
      ))}
      {editable && !account.active && (
        <p>
          {zh
            ? "帳號停用中；啟用後才可調整操作權限。"
            : "This account is inactive. Reactivate it before changing operational permissions."}
        </p>
      )}
      {editable && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void send("/admin/grants", {
              user_id: account.id,
              permission,
              department,
            });
          }}
        >
          <label>
            {tr("Permission")}
            <select
              disabled={busy || !account.active}
              value={permission}
              onChange={(e) => setPermission(e.target.value)}
            >
              {Object.keys(names)
                .filter((p) => !p.startsWith("PAYOUT_"))
                .map((p) => (
                  <option key={p} value={p}>
                    {label(p)}
                  </option>
                ))}
            </select>
          </label>
          <label>
            {zh ? "授權部門" : "Authorized department"}
            <select
              disabled={busy || !account.active}
              value={department}
              onChange={(e) => setDepartment(e.target.value)}
            >
              <option value="*">{zh ? "全部部門" : "All departments"}</option>
              {[
                ...new Set([
                  ...users.map((u) => u.department),
                  ...grants.map((g) => g.department),
                ]),
              ]
                .filter((d) => d !== "*")
                .sort()
                .map((d) => (
                  <option key={d}>{d}</option>
                ))}
            </select>
          </label>
          <button className="primary" disabled={busy || !account.active}>
            {zh ? "新增權限" : "Add permission"}
          </button>
        </form>
      )}
    </section>
  );
}
