import { useConfirmation } from "./confirmation";
import React, { useState, useEffect } from "react";
import { AccountPermissions } from "./account-permissions";
import { WorkflowOverview } from "./workflow-editor";
import { Modal } from "./modal";
import { api } from "./api";
import { newId } from "./id";
import { User, translator, time } from "./types";
import type { GraphState } from "./workflow-canvas";
type Config = {
  companies?: { id: number; name: string }[];
  workflow_graphs?: GraphState[];
  workflow_enabled?: Record<string, boolean>;
  users: {
    id: number;
    username: string;
    department: string;
    active: number;
    supervisor_id?: number | null;
    admin_only?: boolean;
  }[];
  policies: {
    id: number;
    claim_type: string;
    department: string;
    definition: Record<string, number[]>;
  }[];
  grants: { user_id: number; permission: string; department: string }[];
  threshold: string;
};
export function Administration({
  user,
  lang,
  workflows = false,
}: {
  user: User;
  lang: string;
  workflows?: boolean;
}) {
  const confirmAction = useConfirmation();
  const bands = ["PAYOUT_LOW", "PAYOUT_HIGH"] as const;
  const [dispatchers, setDispatchers] = useState<Record<string, string>>({});
  const tr = translator(lang),
    [config, setConfig] = useState<Config | null>(null),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [accountOpen, setAccountOpen] = useState(false),
    [customDepartment, setCustomDepartment] = useState(false),
    [accountSearch, setAccountSearch] = useState(""),
    [resetCount, setResetCount] = useState(0),
    [accountDepartment, setAccountDepartment] = useState(""),
    [accountStatuses, setAccountStatuses] = useState<string[]>([]),
    [openFilter, setOpenFilter] = useState(""),
    [departmentQuery, setDepartmentQuery] = useState(""),
    [activeTab, setActiveTab] = useState("accounts"),
    [busy, setBusy] = useState(false),
    [account, setAccount] = useState<any>({
      username: "",
      department: "",
      password: "",
      active: true,
    }),
    [threshold, setThreshold] = useState("1000.00");
  const cutoff =
    /^\d+(?:\.\d{0,2})?$/.test(threshold.trim()) &&
    Number(threshold) <= 999999999
      ? "HKD " +
        Number(threshold).toLocaleString("en-HK", { maximumFractionDigits: 2 })
      : "";
  const load = async () => {
    const c = await api<Config>("/configuration");
    setConfig(c);
    setThreshold(c.threshold);
    setDispatchers(
      Object.fromEntries(
        bands.map((band) => {
          const assigned = c.grants.filter((row) => row.permission === band);
          return [
            band,
            assigned.length === 1 && assigned[0].department === "*"
              ? String(assigned[0].user_id)
              : "",
          ];
        }),
      ),
    );
    setError("");
  };
  useEffect(() => {
    void load().catch((e) => setError(e.message));
  }, []);
  const send = async (path: string, data: unknown) => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await api(path, data);
      await load();
      setNotice(lang === "zh" ? "已儲存" : "Saved");
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    if (!openFilter) return;
    const closeOutside = (e: Event) => {
      if (
        e.target instanceof Element &&
        !e.target.closest("#filter-" + openFilter)
      )
        setOpenFilter("");
    };
    document.addEventListener("pointerdown", closeOutside);
    document.addEventListener("focusin", closeOutside);
    return () => {
      document.removeEventListener("pointerdown", closeOutside);
      document.removeEventListener("focusin", closeOutside);
    };
  }, [openFilter]);
  const tabs = [
    { id: "accounts", label: "Accounts" },
    ...(config?.companies
      ? [{ id: "companies", label: lang === "zh" ? "公司" : "Companies" }]
      : []),
    ...(user.roles.includes("ACCOUNTING_ADMIN")
      ? [
          {
            id: "settings",
            label: lang === "zh" ? "付款設定" : "Payment settings",
          },
        ]
      : []),
  ];
  const statuses = ["Active", "Inactive"];
  const statusLabel = (status: string) =>
    lang === "zh" ? (status === "Active" ? "啟用" : "停用") : status;
  const keywords = accountSearch.trim().toLowerCase().split(/\s+/);
  const hr = user.roles.includes("HR_ADMIN");
  const headNames = new Map(config?.users.map((u) => [u.id, u.username]));
  const headLabel = lang === "zh" ? "部門主管" : "Department head";
  const filteredAccounts =
    config?.users.filter((u) => {
      const status = u.active ? "Active" : "Inactive";
      const fields = [
        u.username,
        u.department,
        status,
        statusLabel(status),
        headNames.get(u.supervisor_id ?? -1) || "",
      ].map((value) => value.toLowerCase());
      return (
        keywords.every((word) =>
          fields.some((field) => field.includes(word)),
        ) &&
        (!accountDepartment || u.department === accountDepartment) &&
        (!accountStatuses.length || accountStatuses.includes(status))
      );
    }) || [];
  const departments = [
    ...new Set(config?.users.map((u) => u.department)),
  ].sort();
  const allDepartments = lang === "zh" ? "全部部門" : "All departments";
  if (workflows && (hr || user.roles.includes("ACCOUNTING_ADMIN")))
    return (
      <section>
        <h1>
          {lang === "zh" ? "報銷流程管理" : "Reimbursement workflow management"}
        </h1>
        {config ? (
          <WorkflowOverview
            saveAssignments={(data) => send("/admin/policies", data)}
            toggle={(data) => send("/admin/workflows", data)}
            states={config.workflow_graphs ?? []}
            publisher={user.roles.includes("ACCOUNTING_ADMIN")}
            persist={(data) => send("/admin/workflow-graph", data)}
            users={config.users}
            policies={config.policies}
            enabled={config.workflow_enabled ?? {}}
            lang={lang}
          />
        ) : error ? (
          <>
            <p role="alert">{error}</p>
            <button
              onClick={() => void load().catch((e) => setError(e.message))}
            >
              {tr("Retry")}
            </button>
          </>
        ) : (
          <p role="status">{lang === "zh" ? "載入中…" : "Loading…"}</p>
        )}
      </section>
    );
  return (
    <section className="administration-page">
      <h1>{tr("Administration")}</h1>
      <p className="admin-note">
        {lang === "zh"
          ? "人事管理員管理帳號及操作權限。會計管理員管理審批流程及付款設定。"
          : "HR Admin manages accounts and their permissions. Accounting Admin manages approval workflows and payment settings."}
      </p>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {notice && <p role="status">{notice}</p>}
      {!config ? (
        <button onClick={() => void load().catch((e) => setError(e.message))}>
          {tr("Retry")}
        </button>
      ) : (
        <>
          {tabs.length > 1 && (
            <div
              className="admin-tabs"
              role="tablist"
              aria-label={tr("Administration")}
            >
              {tabs.map((tab, index) => (
                <button
                  key={tab.id}
                  id={"admin-tab-" + tab.id}
                  role="tab"
                  aria-selected={activeTab === tab.id}
                  aria-controls={"admin-panel-" + tab.id}
                  tabIndex={activeTab === tab.id ? 0 : -1}
                  onClick={() => setActiveTab(tab.id)}
                  onKeyDown={(e) => {
                    const next =
                      e.key === "ArrowRight"
                        ? (index + 1) % tabs.length
                        : e.key === "ArrowLeft"
                          ? (index + tabs.length - 1) % tabs.length
                          : e.key === "Home"
                            ? 0
                            : e.key === "End"
                              ? tabs.length - 1
                              : -1;
                    if (next >= 0) {
                      e.preventDefault();
                      setActiveTab(tabs[next].id);
                      document
                        .getElementById("admin-tab-" + tabs[next].id)
                        ?.focus();
                    }
                  }}
                >
                  {tr(tab.label)}
                </button>
              ))}
            </div>
          )}
          {activeTab === "companies" && (
            <section
              role="tabpanel"
              id="admin-panel-companies"
              aria-labelledby="admin-tab-companies"
              className="panel admin-section"
            >
              <h2>{lang === "zh" ? "公司名稱" : "Company titles"}</h2>
              {config.companies?.map((company) => (
                <form
                  key={company.id + ":" + company.name}
                  onSubmit={(e) => {
                    e.preventDefault();
                    void send("/admin/companies/" + company.id, {
                      name: new FormData(e.currentTarget).get("name"),
                      expected_name: company.name,
                    });
                  }}
                >
                  <label>
                    {lang === "zh" ? "公司名稱" : "Company title"}
                    <input
                      name="name"
                      required
                      maxLength={100}
                      defaultValue={company.name}
                    />
                  </label>
                  <button disabled={busy}>{tr("Save")}</button>
                </form>
              ))}
            </section>
          )}
          {activeTab === "accounts" && (
            <section
              role={tabs.length > 1 ? "tabpanel" : "region"}
              id="admin-panel-accounts"
              aria-labelledby="accounts-heading"
              className="panel admin-section"
            >
              <h2 id="accounts-heading">{tr("Accounts")}</h2>
              <div
                className="account-filters"
                onKeyDown={(e) => {
                  if (openFilter && e.key === "Escape") {
                    document
                      .querySelector<HTMLButtonElement>(
                        "#filter-" + openFilter + " > button",
                      )
                      ?.focus();
                    setOpenFilter("");
                  }
                }}
              >
                <label>
                  {lang === "zh" ? "搜尋帳號" : "Search accounts"}
                  <input
                    type="search"
                    value={accountSearch}
                    onChange={(e) => setAccountSearch(e.target.value)}
                  />
                </label>
                <div id="filter-department">
                  <span id="department-label">{tr("Department")}</span>
                  <button
                    aria-expanded={openFilter === "department"}
                    aria-controls="account-departments"
                    aria-labelledby="department-label department-value"
                    onClick={() => {
                      setDepartmentQuery("");
                      setOpenFilter(
                        openFilter === "department" ? "" : "department",
                      );
                    }}
                  >
                    <span id="department-value">
                      {accountDepartment || allDepartments}
                    </span>{" "}
                    ▾
                  </button>
                  <div
                    id="account-departments"
                    hidden={openFilter !== "department"}
                    className="filter-popup"
                  >
                    <input
                      type="search"
                      aria-label={
                        lang === "zh" ? "搜尋部門" : "Search departments"
                      }
                      value={departmentQuery}
                      onChange={(e) => setDepartmentQuery(e.target.value)}
                    />
                    {[
                      "",
                      ...departments.filter((d) =>
                        d
                          .toLowerCase()
                          .includes(departmentQuery.trim().toLowerCase()),
                      ),
                    ].map((d) => (
                      <button
                        key={d}
                        aria-pressed={accountDepartment === d}
                        onClick={() => {
                          setAccountDepartment(d);
                          setOpenFilter("");
                          document
                            .querySelector<HTMLButtonElement>(
                              "#filter-department > button",
                            )
                            ?.focus();
                        }}
                      >
                        {d || allDepartments}
                      </button>
                    ))}
                  </div>
                </div>
                <div id="filter-status">
                  <span id="status-label">{tr("Status")}</span>
                  <button
                    aria-expanded={openFilter === "status"}
                    aria-controls="account-statuses"
                    onClick={() =>
                      setOpenFilter(openFilter === "status" ? "" : "status")
                    }
                    aria-labelledby="status-label status-value"
                  >
                    <span id="status-value">
                      {accountStatuses.map(statusLabel).join(", ") ||
                        (lang === "zh" ? "全部狀態" : "All statuses")}
                    </span>{" "}
                    ▾
                  </button>
                  <div
                    id="account-statuses"
                    hidden={openFilter !== "status"}
                    className="filter-popup"
                  >
                    {statuses.map((s) => (
                      <label className="check" key={s}>
                        <input
                          type="checkbox"
                          checked={accountStatuses.includes(s)}
                          onChange={(e) =>
                            setAccountStatuses(
                              e.target.checked
                                ? [...accountStatuses, s]
                                : accountStatuses.filter(
                                    (value) => value !== s,
                                  ),
                            )
                          }
                        />
                        {statusLabel(s)}
                      </label>
                    ))}
                  </div>
                </div>
                <button
                  className="filter-reset"
                  aria-label={tr("Reset")}
                  title={tr("Reset")}
                  onClick={() => {
                    setAccountSearch("");
                    setAccountDepartment("");
                    setDepartmentQuery("");
                    setAccountStatuses([]);
                    setOpenFilter("");
                    setResetCount((count) => count + 1);
                  }}
                >
                  <span
                    key={resetCount}
                    className={resetCount ? "reset-turn" : undefined}
                    aria-hidden="true"
                  >
                    ↺
                  </span>
                </button>
              </div>
              <div className="accounts-summary">
                <p role="status">
                  {lang === "zh" ? "顯示帳號：" : "Accounts shown: "}
                  {filteredAccounts.length} / {config.users.length}
                </p>
                {user.roles.includes("HR_ADMIN") && (
                  <button
                    className="primary"
                    onClick={() => {
                      setError("");
                      setAccount({
                        username: "",
                        department: "",
                        password: "",
                        active: true,
                      });
                      setCustomDepartment(false);
                      setAccountOpen(true);
                    }}
                  >
                    <span aria-hidden="true">＋ </span>
                    {tr("Add account")}
                  </button>
                )}
              </div>
              <p className="admin-note">
                {lang === "zh"
                  ? "刪除前必須先停用帳號。只有已停用、未使用且沒有關聯記錄的帳號可永久刪除。"
                  : "Deactivate an account before deleting it. Only inactive, unused accounts without linked records can be permanently deleted."}
              </p>
              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      {[
                        "Username",
                        "Department",
                        ...(hr ? [headLabel] : []),
                        "Status",
                        "Actions",
                      ].map((x) => (
                        <th key={x}>{tr(x)}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {filteredAccounts.map((u) => (
                      <tr key={u.id}>
                        <td>{u.username}</td>
                        <td>{u.department}</td>
                        {hr && (
                          <td>{headNames.get(u.supervisor_id ?? -1) || "—"}</td>
                        )}
                        <td>
                          {u.active
                            ? lang === "zh"
                              ? "啟用"
                              : "Active"
                            : lang === "zh"
                              ? "停用"
                              : "Inactive"}
                        </td>
                        <td>
                          <div className="toolbar">
                            <button
                              disabled={busy}
                              onClick={() => {
                                setError("");
                                setNotice("");
                                setAccount({
                                  ...u,
                                  password: "",
                                  active: !!u.active,
                                });
                                setCustomDepartment(false);
                                setAccountOpen(true);
                              }}
                            >
                              {hr
                                ? lang === "zh"
                                  ? "管理帳號"
                                  : "Manage account"
                                : lang === "zh"
                                  ? "查看帳號"
                                  : "View account"}
                            </button>
                            {user.roles.includes("HR_ADMIN") &&
                              !u.admin_only &&
                              u.id !== user.id && (
                                <button
                                  className="danger"
                                  disabled={busy || !!u.active}
                                  title={
                                    u.active
                                      ? lang === "zh"
                                        ? "請先停用帳號"
                                        : "Deactivate this account first"
                                      : undefined
                                  }
                                  onClick={async () => {
                                    if (
                                      await confirmAction(
                                        (lang === "zh"
                                          ? "永久刪除未使用帳號？無法還原："
                                          : "Permanently delete this unused account? This cannot be undone: ") +
                                          u.username,
                                      )
                                    )
                                      void send(
                                        "/admin/accounts/" + u.id + "/delete",
                                        {},
                                      );
                                  }}
                                >
                                  {lang === "zh"
                                    ? "刪除未使用帳號"
                                    : "Delete unused account"}
                                </button>
                              )}
                          </div>
                        </td>
                      </tr>
                    ))}
                    {filteredAccounts.length === 0 && (
                      <tr>
                        <td colSpan={hr ? 5 : 4}>
                          {lang === "zh"
                            ? "沒有符合條件的帳號。"
                            : "No matching accounts."}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
              {accountOpen && (
                <Modal
                  label={
                    account.id
                      ? hr
                        ? lang === "zh"
                          ? "編輯帳號"
                          : "Edit account"
                        : lang === "zh"
                          ? "查看帳號"
                          : "View account"
                      : tr("Add account")
                  }
                  cancel={() => {
                    if (!busy) {
                      setAccountOpen(false);
                      setAccount({ ...account, password: "" });
                    }
                  }}
                >
                  <h2>
                    {account.id
                      ? hr
                        ? lang === "zh"
                          ? "編輯帳號"
                          : "Edit account"
                        : lang === "zh"
                          ? "查看帳號"
                          : "View account"
                      : tr("Add account")}
                  </h2>
                  {error && <p role="alert">{error}</p>}
                  {user.roles.includes("HR_ADMIN") && (
                    <form
                      onSubmit={async (e) => {
                        e.preventDefault();
                        const original = config.users.find(
                          (u) => u.id === account.id,
                        );
                        if (
                          original &&
                          Boolean(original.active) !== account.active &&
                          !(await confirmAction(
                            (account.active
                              ? lang === "zh"
                                ? "啟用帳號 "
                                : "Activate account "
                              : lang === "zh"
                                ? "停用帳號 "
                                : "Deactivate account ") +
                              account.username +
                              "?",
                          ))
                        )
                          return;
                        if (
                          await send("/admin/accounts", {
                            id: account.id,
                            username: account.username,
                            department: account.department,
                            password: account.password,
                            active: account.active,
                            ...(!account.admin_only &&
                            account.supervisor_id !== original?.supervisor_id
                              ? { supervisor_id: account.supervisor_id }
                              : {}),
                          })
                        ) {
                          setAccountOpen(false);
                          setAccount({ ...account, password: "" });
                        }
                      }}
                    >
                      <p hidden={!account.id}>
                        {lang === "zh"
                          ? "更改使用者名稱會改變登入名稱；帳號 ID 及歷史關聯保持不變。部門調整不會自動變更財務權限。"
                          : "Changing username changes the sign-in name; account ID and history links remain. Department changes do not automatically change finance permissions."}
                      </p>
                      <label>
                        {tr("Username")}
                        <input
                          required
                          maxLength={100}
                          value={account.username}
                          onChange={(e) =>
                            setAccount({ ...account, username: e.target.value })
                          }
                        />
                      </label>
                      <label>
                        {tr("Department")}
                        <select
                          required
                          value={
                            customDepartment
                              ? "new"
                              : account.department
                                ? "dept:" + account.department
                                : ""
                          }
                          onChange={(e) => {
                            const custom = e.target.value === "new";
                            setCustomDepartment(custom);
                            setAccount({
                              ...account,
                              department: custom ? "" : e.target.value.slice(5),
                            });
                          }}
                        >
                          <option value="">
                            {lang === "zh" ? "選擇部門" : "Select department"}
                          </option>
                          {departments.map((d) => (
                            <option key={d} value={"dept:" + d}>
                              {d}
                            </option>
                          ))}
                          <option value="new">
                            {lang === "zh" ? "新增部門…" : "New department…"}
                          </option>
                        </select>
                      </label>
                      {customDepartment && (
                        <label>
                          {lang === "zh" ? "新部門名稱" : "New department name"}
                          <input
                            required
                            maxLength={100}
                            value={account.department}
                            onChange={(e) =>
                              setAccount({
                                ...account,
                                department: e.target.value,
                              })
                            }
                          />
                        </label>
                      )}
                      {!account.admin_only && (
                        <label>
                          {headLabel}
                          <select
                            value={account.supervisor_id ?? ""}
                            onChange={(e) =>
                              setAccount({
                                ...account,
                                supervisor_id: e.target.value
                                  ? Number(e.target.value)
                                  : null,
                              })
                            }
                          >
                            <option value="">
                              {lang === "zh" ? "未指派" : "Unassigned"}
                            </option>
                            {config.users
                              .filter(
                                (u) =>
                                  u.id === account.supervisor_id ||
                                  (u.active &&
                                    !u.admin_only &&
                                    u.id !== account.id),
                              )
                              .map((u) => (
                                <option key={u.id} value={u.id}>
                                  {u.username} · {u.department}
                                </option>
                              ))}
                          </select>
                        </label>
                      )}
                      <label>
                        {tr("Password")}
                        <input
                          type="password"
                          autoComplete="new-password"
                          required={!account.id}
                          value={account.password}
                          onChange={(e) =>
                            setAccount({ ...account, password: e.target.value })
                          }
                        />
                      </label>
                      <p hidden={!account.id} className="admin-note">
                        {lang === "zh"
                          ? "編輯時密碼留空表示不變更；重設後現有登入將失效。"
                          : "Leave password blank when editing to keep it. Resetting it signs out existing sessions."}
                      </p>
                      <label className="check account-switch">
                        <input
                          type="checkbox"
                          role="switch"
                          checked={account.active}
                          disabled={account.id === user.id}
                          onChange={(e) =>
                            setAccount({ ...account, active: e.target.checked })
                          }
                        />
                        {tr("Active")}
                      </label>
                      <div className="toolbar">
                        <button className="primary" disabled={busy}>
                          {tr("Save")}
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => {
                            setAccountOpen(false);
                            setAccount({ ...account, password: "" });
                          }}
                        >
                          {tr("Cancel")}
                        </button>
                      </div>
                    </form>
                  )}
                  {!user.roles.includes("HR_ADMIN") && (
                    <p>
                      {account.username} · {account.department}
                    </p>
                  )}
                  {
                    <AccountPermissions
                      editable={hr}
                      account={account}
                      users={config.users}
                      grants={config.grants}
                      lang={lang}
                      busy={busy}
                      send={send}
                    />
                  }
                  {notice && <p role="status">{notice}</p>}
                  {!user.roles.includes("HR_ADMIN") && (
                    <button
                      disabled={busy}
                      onClick={() => setAccountOpen(false)}
                    >
                      {lang === "zh" ? "關閉" : "Close"}
                    </button>
                  )}
                </Modal>
              )}
            </section>
          )}
          {user.roles.includes("ACCOUNTING_ADMIN") && (
            <>
              {activeTab === "settings" && (
                <section
                  role="tabpanel"
                  id="admin-panel-settings"
                  aria-labelledby="admin-tab-settings"
                  className="panel admin-section"
                >
                  <h2>{lang === "zh" ? "付款設定" : "Payment settings"}</h2>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      void send("/admin/threshold", {
                        amount: threshold,
                        expected_amount: config.threshold,
                        expected_grants: config.grants.filter((row) =>
                          bands.some((b) => b === row.permission),
                        ),
                        dispatchers: Object.fromEntries(
                          bands.map((b) => [b, Number(dispatchers[b])]),
                        ),
                      });
                    }}
                  >
                    <label>
                      {tr("Threshold HKD")}
                      <input
                        value={threshold}
                        onChange={(e) => setThreshold(e.target.value)}
                      />
                    </label>
                    <p>
                      {lang === "zh"
                        ? "付款人員依最終核准金額分配，適用於所有部門的付款摘要及領款確認。"
                        : "The final approved amount determines who handles the payment summary and collection check for all departments."}
                    </p>
                    {bands.map((band) => (
                      <label key={band}>
                        {band === "PAYOUT_LOW"
                          ? lang === "zh"
                            ? `誰負責支付${cutoff || "門檻金額"}或以下的報銷款項？`
                            : `Who pays claims of ${cutoff || "the threshold amount"} or less?`
                          : lang === "zh"
                            ? `誰負責支付超過${cutoff || "門檻金額"}的報銷款項？`
                            : `Who pays claims over ${cutoff || "the threshold amount"}?`}
                        <select
                          required
                          value={dispatchers[band] || ""}
                          onChange={(e) =>
                            setDispatchers({
                              ...dispatchers,
                              [band]: e.target.value,
                            })
                          }
                        >
                          <option value="">
                            {lang === "zh"
                              ? "選擇付款人員"
                              : "Select dispatcher"}
                          </option>
                          {config.users
                            .filter((u) => u.active && !u.admin_only)
                            .map((u) => (
                              <option key={u.id} value={u.id}>
                                {u.username}
                              </option>
                            ))}
                        </select>
                      </label>
                    ))}
                    <button disabled={busy}>{tr("Save")}</button>
                  </form>
                </section>
              )}
            </>
          )}
        </>
      )}
    </section>
  );
}
function SignedReportPicker({
  lang,
  signedFile,
  setSignedFile,
  saving,
}: {
  lang: string;
  signedFile: File | null;
  setSignedFile: (file: File | null) => void;
  saving: boolean;
}) {
  const zh = lang === "zh",
    tr = translator(lang);
  const labelId = React.useId(),
    helpId = React.useId();
  const [fileOver, setFileOver] = useState(false);
  const [fileError, setFileError] = useState("");
  function chooseSignedFile(files: FileList | null) {
    if (saving || !files?.length) return;
    const file = files[0];
    if (
      files.length !== 1 ||
      !/\.(pdf|jpe?g|png)$/i.test(file.name) ||
      !file.size ||
      file.size > 10_000_000
    ) {
      setFileError(
        zh
          ? "請選擇一個不超過 10 MB 的非空白 PDF、JPG 或 PNG 檔案。"
          : "Choose one non-empty PDF, JPG or PNG file up to 10 MB.",
      );
      return;
    }
    setFileError("");
    setSignedFile(file);
  }
  return (
    <div className="collection-control signed-report-picker">
      <strong id={labelId}>
        {zh ? "已簽署的每週報表（選填）" : "Signed weekly report (optional)"}
      </strong>
      <label
        className="drop-zone signed-report-zone"
        data-dragging={fileOver && !saving}
        onDragOver={(e) => {
          e.preventDefault();
          const allowed = !saving && e.dataTransfer.types.includes("Files");
          e.dataTransfer.dropEffect = allowed ? "copy" : "none";
          setFileOver(allowed);
        }}
        onDragLeave={() => setFileOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setFileOver(false);
          chooseSignedFile(e.dataTransfer.files);
        }}
      >
        <input
          type="file"
          accept=".pdf,.png,.jpg,.jpeg"
          disabled={saving}
          aria-labelledby={labelId}
          aria-describedby={helpId}
          onChange={(e) => {
            chooseSignedFile(e.target.files);
            e.target.value = "";
          }}
        />
        <span className="signed-drop-action">
          {fileOver
            ? zh
              ? "放開以附加已簽署報表"
              : "Release to attach signed report"
            : zh
              ? "點擊選擇或拖放已簽署報表至此"
              : "Click to choose or drop a signed report here"}
        </span>
        <small id={helpId}>
          {zh
            ? "建議附上掃描檔或照片。PDF、JPG 或 PNG，最多 10 MB。"
            : "A scan or photo is recommended. PDF, JPG or PNG, up to 10 MB."}
        </small>
      </label>
      {fileError && <p role="alert">{fileError}</p>}
      <div role="status">
        {signedFile && (
          <span key={signedFile.name} className="signed-file-ready">
            ✓ {signedFile.name}
          </span>
        )}
      </div>
      {signedFile && (
        <button
          disabled={saving}
          onClick={() => {
            setSignedFile(null);
            setFileError("");
          }}
        >
          {tr("Remove")}
        </button>
      )}
    </div>
  );
}

function HistorySignedUpload({
  report,
  lang,
  onAttached,
}: {
  report: any;
  lang: string;
  onAttached: (data: any) => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const key = React.useMemo(() => newId(), [file]);
  async function attach() {
    if (!file || busy) return;
    setBusy(true);
    setError("");
    try {
      const form = new FormData();
      form.append("signed_report", file);
      const path = `/batches/${report.bid}/reports/${report.version}`;
      await api(path + "/signed-file", form, key);
      onAttached(await api(path));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="collection-control">
      <SignedReportPicker
        lang={lang}
        signedFile={file}
        setSignedFile={setFile}
        saving={busy}
      />
      {error && <p role="alert">{error}</p>}
      <button
        className="primary"
        disabled={!file || busy}
        onClick={() => void attach()}
      >
        {lang === "zh" ? "附加已簽署報表" : "Attach signed copy"}
      </button>
    </div>
  );
}

type ReportFile = { filename: string; url: string };
function ReportFiles({
  files,
  lang,
  signed = false,
}: {
  files?: ReportFile[];
  lang: string;
  signed?: boolean;
}) {
  if (!files?.length) return null;
  const tr = translator(lang);
  const subject = signed
    ? lang === "zh"
      ? "已簽署報表"
      : " signed report"
    : "";
  return (
    <ul className="collection-control report-evidence">
      {files.map((file) => (
        <li key={file.url}>
          <strong>
            {signed && (lang === "zh" ? "已簽署報表 · " : "Signed report · ")}
            {file.filename}
          </strong>
          <span className="report-file-actions">
            <a
              href={file.url + "?view=1&lang=" + lang}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={tr("Preview") + subject + " · " + file.filename}
            >
              {tr("Preview")}
            </a>
            <a
              href={file.url}
              download
              aria-label={tr("Download") + subject + " · " + file.filename}
            >
              {tr("Download")}
            </a>
          </span>
        </li>
      ))}
    </ul>
  );
}

function ReportDocument({ report, lang }: { report: any; lang: string }) {
  const tr = translator(lang);
  return (
    <article className="a4-report">
      <h2>FACET FINE JEWELLERY</h2>
      <h3>
        {tr("Weekly reports")} · {report.batch.week} · v{report.version}
      </h3>
      {report.signed_report && (
        <ReportFiles files={[report.signed_report]} lang={lang} signed />
      )}
      <p>
        {tr("Payout operator")}: {report.batch.operator}
      </p>
      <p>
        {lang === "zh"
          ? "付款人員負責收集及交回紙本簽收記錄。"
          : "The payout operator is responsible for collecting and returning paper signature records."}
      </p>
      <div
        className="report-table-scroll"
        tabIndex={0}
        role="region"
        aria-label={tr("Weekly reports")}
      >
        <table>
          <thead>
            <tr>
              {[
                "Title",
                "Claimant",
                "Approved HKD",
                "Status",
                "Paper signature",
              ].map((s) => (
                <th key={s}>{tr(s)}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {report.rows.map((r: any) => (
              <tr key={r.id}>
                <td>
                  {r.print_title || r.title}
                  <ReportFiles files={r.attachments} lang={lang} />
                </td>
                <td>{r.claimant}</td>
                <td>
                  {r.approved_amount}
                  {r.payouts && (
                    <div>
                      {Object.entries(r.payouts)
                        .map(([c, v]) => c + " " + v)
                        .join(" · ")}
                    </div>
                  )}
                </td>
                <td>
                  <span className="report-payment">
                    <span aria-hidden="true">
                      {r.status === "Paid" ? "☑" : "☐"}
                    </span>{" "}
                    {tr(r.status)}
                  </span>
                </td>
                <td>{r.signed_date || "________________"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p>
        <strong>HKD {report.total}</strong>
      </p>
      <p>{time(report.created_at)} · Asia/Hong_Kong</p>
    </article>
  );
}

export function Reports({
  lang,
  operator,
  historyView,
}: {
  lang: string;
  operator: string;
  historyView: boolean;
}) {
  const confirm = useConfirmation();
  const zh = lang === "zh";
  const tr = translator(lang),
    [batches, setBatches] = useState<any[]>([]),
    [dispatch, setDispatch] = useState<
      {
        remaining_payouts?: Record<string, string>;
        id: number;
        revision: number;
        ticket_number: string;
        title: string;
        print_title?: string;
        attachments?: ReportFile[];
        claimant: string;
        approved_amount: string;
        status: string;
      }[]
    >([]),
    [selected, setSelected] = useState<Set<number>>(new Set()),
    [signedFile, setSignedFile] = useState<File | null>(null),
    [saving, setSaving] = useState(false),
    [notice, setNotice] = useState(""),
    [report, setReport] = useState<any>(null),
    [expanded, setExpanded] = useState<number | string | null>(null),
    [preview, setPreview] = useState(false),
    [search, setSearch] = useState(""),
    [from, setFrom] = useState(""),
    [to, setTo] = useState(""),
    [loading, setLoading] = useState(true),
    [error, setError] = useState("");
  const load = () => {
    setLoading(true);
    return api<{ batches: any[]; dispatch?: typeof dispatch }>("/batches")
      .then((r) => {
        setBatches(r.batches);
        setDispatch(r.dispatch ?? []);
        setSelected(new Set());
        setError("");
      })
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  };
  useEffect(() => {
    void load();
  }, []);
  const submissionKey = React.useMemo(() => newId(), [selected, signedFile]);
  const reportRequest = React.useRef(0);
  async function showReport(
    row: {
      id: number | string;
      bid: number | string;
      version: number;
      archived?: boolean;
    },
    printPreview: boolean,
  ) {
    const request = ++reportRequest.current;
    setError("");
    if (!printPreview && expanded === row.id) {
      setExpanded(null);
      return;
    }
    if (!printPreview) setExpanded(row.id);
    try {
      const detail = await api<object>(
        `/batches/${row.bid}/reports/${row.version}`,
      );
      if (request !== reportRequest.current) return;
      setReport({
        ...detail,
        id: row.id,
        bid: row.bid,
        archived: row.archived,
      });
      setPreview(printPreview);
    } catch (e) {
      if (request === reportRequest.current) {
        setExpanded(null);
        setError((e as Error).message);
      }
    }
  }
  const dayFormat = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Hong_Kong",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const history = batches
    .flatMap((b) =>
      b.reports.map(
        (r: {
          id: number | string;
          version: number;
          created_at: string;
          archived?: boolean;
        }) => {
          const stamp = new Date(
            r.created_at.includes("T")
              ? r.created_at
              : r.created_at.replace(" ", "T") + "Z",
          );
          return {
            ...r,
            bid: b.id,
            operator: b.operator,
            week: b.week,
            day: dayFormat.format(stamp),
            timestamp: stamp.getTime(),
          };
        },
      ),
    )
    .filter(
      (r) =>
        (!from || r.day >= from) &&
        (!to || r.day <= to) &&
        `#${r.id} ${r.week} ${r.operator} v${r.version} ${time(r.created_at)}`
          .toLowerCase()
          .includes(search.trim().toLowerCase()),
    )
    .sort((a, b) => b.timestamp - a.timestamp || b.version - a.version);
  const submittedRows = dispatch.filter((t) => selected.has(t.id));
  const toggle = (id: number) =>
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const submit = async () => {
    if (saving || !submittedRows.length) return;
    const count = submittedRows.length;
    setSaving(true);
    try {
      const question = zh
        ? `確認所選 ${count} 筆申請的申請人均已簽收款項？提交後將標示為已付款。`
        : `Confirm that the applicants signed the summary and received payment for ${count === 1 ? "the selected ticket" : `all ${count} selected tickets`}? Submitting marks ${count === 1 ? "it" : "them"} as Paid.`;
      if (!(await confirm(question))) return;
      const confirmation = {
        tickets: submittedRows.map(({ id, revision }) => ({ id, revision })),
        signed_and_collected: true,
      };
      const form = new FormData();
      if (signedFile) {
        form.append("signed_report", signedFile);
        form.append("confirmation", JSON.stringify(confirmation));
      }
      await api(
        "/tickets/collections",
        signedFile ? form : confirmation,
        submissionKey,
      );
      setSignedFile(null);
      setDispatch((rows) => rows.filter((row) => !selected.has(row.id)));
      setSelected(new Set());
      setNotice(
        zh
          ? `已將 ${count} 筆申請標示為已付款。`
          : `${count} ${count === 1 ? "ticket" : "tickets"} marked Paid.`,
      );
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };
  return (
    <section className="reports-page">
      {notice && (
        <p className="report-selector" role="status">
          {notice}
        </p>
      )}
      <div className="list-heading report-view-heading">
        <h2>
          {historyView
            ? zh
              ? "報表記錄"
              : "Report history"
            : zh
              ? "待付款簽收"
              : "Outstanding dispatches"}
        </h2>
        {preview && (
          <button onClick={() => window.print()}>{tr("Print A4")}</button>
        )}
      </div>
      {error && (
        <p role="alert">
          {error}
          <button onClick={() => void load()}>{tr("Retry")}</button>
        </p>
      )}
      {historyView && !preview && (
        <div className="report-selector report-history">
          {loading && <p role="status">{tr("Loading…")}</p>}
          <div className="report-filters">
            <label>
              {tr("Search")}
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={
                  zh
                    ? "報表編號、星期或付款人員"
                    : "Report ID, week or payout operator"
                }
              />
            </label>
            <label>
              {zh ? "建立日期由" : "Created from"}
              <input
                type="date"
                value={from}
                max={to || undefined}
                onChange={(e) => setFrom(e.target.value)}
              />
            </label>
            <label>
              {zh ? "建立日期至" : "Created through"}
              <input
                type="date"
                value={to}
                min={from || undefined}
                onChange={(e) => setTo(e.target.value)}
              />
            </label>
          </div>
          {!loading && !error && !history.length && (
            <p>{zh ? "沒有符合條件的報表。" : "No matching reports."}</p>
          )}
          {history.length > 0 && (
            <div className="report-table-scroll">
              <table className="report-history-table">
                <thead>
                  <tr>
                    {[
                      zh ? "報表" : "Report",
                      zh ? "星期開始" : "Week starting",
                      tr("Payout operator"),
                      zh ? "建立時間" : "Created",
                      tr("Actions"),
                    ].map((h) => (
                      <th scope="col" key={h}>
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {history.map((r) => (
                    <React.Fragment key={r.id}>
                      <tr>
                        <td>
                          <button
                            className="report-open"
                            aria-expanded={expanded === r.id}
                            onClick={() => void showReport(r, false)}
                          >
                            <span aria-hidden="true">
                              {expanded === r.id ? "▾" : "▸"}{" "}
                            </span>
                            {typeof r.id === "number"
                              ? `#${r.id}`
                              : zh
                                ? "歷史摘要"
                                : "Historical summary"}{" "}
                            · v{r.version}
                          </button>
                        </td>
                        <td>{r.week}</td>
                        <td>{r.operator}</td>
                        <td>{time(r.created_at)}</td>
                        <td>
                          <button onClick={() => void showReport(r, true)}>
                            {zh ? "列印預覽" : "Print preview"}
                          </button>
                        </td>
                      </tr>
                      {expanded === r.id && (
                        <tr>
                          <td colSpan={5}>
                            {report?.id === r.id ? (
                              <>
                                <ReportDocument lang={lang} report={report} />
                                {report.can_attach_signed_report && (
                                  <HistorySignedUpload
                                    key={r.id}
                                    report={report}
                                    lang={lang}
                                    onAttached={(data) =>
                                      setReport((current: any) =>
                                        current?.id === r.id
                                          ? { ...current, ...data }
                                          : current,
                                      )
                                    }
                                  />
                                )}
                              </>
                            ) : (
                              <span role="status">{tr("Loading…")}</span>
                            )}
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
      {!historyView && !loading && !error && !dispatch.length && (
        <p>{zh ? "暫無待付款簽收項目。" : "No outstanding dispatches."}</p>
      )}
      {!historyView && dispatch.length > 0 && !preview && (
        <article className="dispatch-report">
          <div className="dispatch-print-heading">
            <strong>FACET FINE JEWELLERY</strong>
            <h2>{zh ? "待付款簽收表" : "Payment signature sheet"}</h2>
            <p>
              {tr("Payout operator")} · {operator}
            </p>
          </div>
          <div className="dispatch-heading">
            <button
              className="primary collection-control"
              onClick={() => window.print()}
            >
              <svg
                aria-hidden="true"
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
              >
                <path d="M6 8V3h12v5M6 17H3V9h18v8h-3" />
                <path d="M6 14h12v7H6z" />
              </svg>
              {zh ? "列印待付款簽收表" : "Print payment signature sheet"}
            </button>
          </div>
          <p className="collection-control">
            {zh
              ? "請確認申請人已簽名並收取所列各貨幣的全部待付款項，才勾選報銷單。"
              : "Select a ticket only after the applicant has signed and collected every outstanding amount in the listed currencies."}
          </p>
          <div className="report-table-scroll">
            <table>
              <thead>
                <tr>
                  {["Title", "Applicant", "Approved HKD", "Status"].map(
                    (label) => (
                      <th scope="col" key={label}>
                        {tr(label)}
                      </th>
                    ),
                  )}
                  <th className="signature-print">{tr("Paper signature")}</th>
                  <th className="collection-control" scope="col">
                    <div>{zh ? "申請人已領款" : "Payment collected"}</div>
                    <label>
                      <input
                        type="checkbox"
                        disabled={saving}
                        checked={selected.size === dispatch.length}
                        ref={(el) => {
                          if (el)
                            el.indeterminate =
                              selected.size > 0 &&
                              selected.size < dispatch.length;
                        }}
                        onChange={(e) =>
                          setSelected(
                            e.target.checked
                              ? new Set(dispatch.map((t) => t.id))
                              : new Set(),
                          )
                        }
                      />
                      {zh ? "全選" : "Check all"}
                    </label>
                  </th>
                </tr>
              </thead>
              <tbody>
                {dispatch.map((t) => (
                  <tr key={t.id}>
                    <td>
                      <a href={"/dashboard?ticket=" + t.id}>
                        {t.print_title || t.title}
                      </a>
                      <ReportFiles files={t.attachments} lang={lang} />
                    </td>
                    <td>{t.claimant}</td>
                    <td>
                      {t.approved_amount}
                      {t.remaining_payouts && (
                        <div>
                          <b>
                            {zh ? "待付" : "Pay now"}{" "}
                            {Object.entries(t.remaining_payouts)
                              .map(([c, v]) => c + " " + v)
                              .join(" · ")}
                          </b>
                        </div>
                      )}
                    </td>
                    <td className="collection-control">
                      <span
                        className="workflow-status"
                        data-status={
                          selected.has(t.id) ? "Collected" : t.status
                        }
                      >
                        {selected.has(t.id)
                          ? zh
                            ? "已領款（待提交）"
                            : "Collected (pending submission)"
                          : tr(t.status)}
                      </span>
                    </td>
                    <td className="signature-print">{tr(t.status)}</td>
                    <td className="signature-print">________________</td>
                    <td className="collection-control">
                      <input
                        type="checkbox"
                        checked={selected.has(t.id)}
                        disabled={saving}
                        aria-label={
                          (zh ? "已領款 " : "Collected for ") +
                          (t.ticket_number || t.id)
                        }
                        onChange={() => toggle(t.id)}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <SignedReportPicker
            lang={lang}
            signedFile={signedFile}
            setSignedFile={setSignedFile}
            saving={saving}
          />
          <div className="dispatch-submit collection-control">
            <span aria-live="polite">
              {zh ? `已選 ${selected.size} 筆` : `${selected.size} selected`}
            </span>
            <button
              className="primary"
              disabled={saving || loading || selected.size === 0}
              onClick={() => void submit()}
            >
              {tr("Submit")}
            </button>
          </div>
        </article>
      )}
      {preview && report && (
        <div className="report-selector toolbar">
          <button onClick={() => setPreview(false)}>
            ← {zh ? "返回報表清單" : "Back to report list"}
          </button>
        </div>
      )}
      {preview && report && <ReportDocument report={report} lang={lang} />}
    </section>
  );
}
