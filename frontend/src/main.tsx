import React, { useState, useEffect, useRef } from "react";
import { createRoot } from "react-dom/client";
import {
  createBrowserRouter,
  RouterProvider,
  Routes,
  Route,
  NavLink,
  Navigate,
  useNavigate,
  useLocation,
} from "react-router-dom";
import { AccountMenu } from "./account-menu";
import { MyAccount } from "./account";
import { api } from "./api";
import { User, translator } from "./types";
import { Reimbursements } from "./reimbursements";
import { AccountingReports } from "./accounting-reports";
import { Administration } from "./management";
import { AdminRecords } from "./admin-records";
import { AnalyticsAssistant, type Dashboard } from "./AnalyticsAssistant";
import { Analytics } from "./insights";
import { NotificationCenter, type TicketActivity } from "./notification-center";
import { ConfirmationProvider } from "./confirmation";
import { Login } from "./login";
import { BrandLogo } from "./components/BrandLogo";
import { Icon } from "./components/Icon";
import "@fontsource-variable/noto-sans-sc";
import "@fontsource-variable/noto-serif-sc";
import "@fontsource-variable/source-sans-3";
import "./style.css";
import "./atelier.css";
import "./login.css";
function openDatePicker(event: React.MouseEvent<HTMLDivElement>) {
  const input = event.target;
  if (
    !event.isTrusted ||
    !(input instanceof HTMLInputElement) ||
    input.type !== "date" ||
    input.readOnly ||
    input.matches(":disabled")
  )
    return;
  try {
    input.showPicker?.();
  } catch (error) {
    // Embedded browsers may restrict programmatic access to the native picker.
    if (!(error instanceof DOMException)) throw error;
  }
}

function App() {
  const [dashboard, setDashboard] = useState<Dashboard | null>(null);
  const [activity, setActivity] = useState<{
    account: number;
    flags?: TicketActivity;
  }>();
  const [user, setUser] = useState<User | null>(null),
    [loading, setLoading] = useState(true),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [lang, setLang] = useState(localStorage.getItem("language") || "en"),
    [menu, setMenu] = useState(false);
  const navigate = useNavigate(),
    tr = translator(lang);
  useEffect(() => {
    api<User>("/auth/me")
      .then(setUser)
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);
  useEffect(() => {
    localStorage.setItem("language", lang);
    document.title =
      lang === "zh" ? "FACET | 報銷管理" : "FACET | Reimbursements";
    document.documentElement.lang = lang === "zh" ? "zh-Hant" : "en";
  }, [lang]);
  const location = useLocation();
  const signOut = async () => {
    setBusy(true);
    try {
      await api("/auth/logout", {});
      setUser(null);
      setMenu(false);
      navigate("/login", { replace: true });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    if (location.pathname === "/account" && location.state?.signOut) {
      navigate("/account", { replace: true, state: null });
      void signOut();
    }
  }, [location.key]);
  const previousPath = useRef(location.pathname);
  const main = useRef<HTMLElement>(null);
  const menuButton = useRef<HTMLButtonElement>(null);
  const sidebar = useRef<HTMLElement>(null);
  useEffect(() => {
    if (previousPath.current !== location.pathname) main.current?.focus();
    previousPath.current = location.pathname;
  }, [location.pathname]);
  useEffect(() => {
    if (menu)
      sidebar.current
        ?.querySelector<HTMLElement>("nav a.active, nav a")
        ?.focus();
  }, [menu]);
  const language = (
    <button
      className="language-switch"
      onClick={() => setLang(lang === "en" ? "zh" : "en")}
    >
      {lang === "en" ? "繁體中文" : "English"}
    </button>
  );
  if (loading) return <main role="status">{tr("Loading…")}</main>;
  if (!user)
    return (
      <Login
        lang={lang}
        language={language}
        busy={busy}
        error={error}
        onLogin={async (username, password) => {
          setBusy(true);
          setError("");
          try {
            await api("/auth/login", { username, password });
            setUser(await api<User>("/auth/me"));
            navigate("/dashboard");
          } catch (e) {
            setError((e as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      />
    );
  const adminOnly = user.roles.some((r) =>
    ["HR_ADMIN", "ACCOUNTING_ADMIN"].includes(r),
  );
  const register =
    user.roles.includes("ACCOUNTING_ADMIN") ||
    user.roles.includes("TICKET_REGISTER");
  const weekly =
    !adminOnly &&
    (user.weekly_reports ||
      user.permissions.some((p) =>
        ["BATCH", "PAYOUT_LOW", "PAYOUT_HIGH"].includes(p),
      ));
  const indicator = (section: keyof TicketActivity, en: string, zh: string) => {
    if (activity?.account !== user.id || !activity.flags?.[section])
      return null;
    const label = lang === "zh" ? zh : en;
    return (
      <span className="nav-activity" title={label}>
        <span className="sr-only">{" · " + label}</span>
      </span>
    );
  };
  return (
    <div className="app-shell" onClick={openDatePicker}>
      <a className="skip-link" href="#main">
        Skip to content / 跳至內容
      </a>
      <div className="workspace">
        <header className="topbar">
          <button
            ref={menuButton}
            className="menu-button"
            aria-expanded={menu}
            aria-controls="main-navigation"
            aria-label={lang === "zh" ? "切換選單" : "Toggle navigation"}
            onClick={() => setMenu(!menu)}
          >
            {lang === "zh" ? "選單" : "Menu"}
          </button>
          <span className="topbar-title">{tr("Reimbursements")}</span>
          <div className="toolbar">
            <a
              className="manual-link"
              href={
                "/assets/user-manual.html" + (lang === "zh" ? "#zh" : "#en")
              }
              target="_blank"
              rel="noopener noreferrer"
              aria-label={lang === "zh" ? "使用手冊" : "User guide"}
            >
              <Icon name="guide" />
              <span>{lang === "zh" ? "使用手冊" : "User guide"}</span>
            </a>
            {!adminOnly && (
              <NotificationCenter
                key={user.id}
                lang={lang}
                onActivity={(flags) => setActivity({ account: user.id, flags })}
              />
            )}
            {language}
          </div>
        </header>
        <aside
          ref={sidebar}
          onKeyDown={(event) => {
            if (menu && event.key === "Escape" && !event.defaultPrevented) {
              setMenu(false);
              menuButton.current?.focus();
            }
          }}
          id="main-navigation"
          className={menu ? "sidebar open" : "sidebar"}
        >
          <BrandLogo />
          <p className="sidebar-caption">{tr("Reimbursements")}</p>
          <nav aria-label={lang === "zh" ? "主選單" : "Main navigation"}>
            {!adminOnly && (
              <>
                {user.analytics && (
                  <NavLink to="/analytics" onClick={() => setMenu(false)}>
                    <Icon name="chart" />
                    {lang === "zh" ? "報銷分析" : "Analytics"}
                  </NavLink>
                )}
                <NavLink to="/dashboard" onClick={() => setMenu(false)}>
                  <Icon name="list" />
                  {tr("My reimbursements")}
                  {indicator("mine", "Unread ticket updates", "未讀報銷單更新")}
                </NavLink>
                <NavLink to="/review" onClick={() => setMenu(false)}>
                  <Icon name="review" />
                  {lang === "zh" ? "審核與審批" : "Review & approval"}
                  {indicator("review", "Awaiting your approval", "待你審批")}
                </NavLink>
                {(user.permissions.includes("ACCOUNTING") ||
                  user.analytics) && (
                  <NavLink to="/all" onClick={() => setMenu(false)}>
                    <Icon name="docs" />
                    {tr("All reimbursements")}
                  </NavLink>
                )}
                {user.permissions.includes("ACCOUNTING") && (
                  <NavLink to="/accounting" onClick={() => setMenu(false)}>
                    <Icon name="wallet" />
                    {tr("Accounting")}
                  </NavLink>
                )}
              </>
            )}
            {(weekly || register) && (
              <NavLink to="/reports" onClick={() => setMenu(false)}>
                <Icon name="report" />
                {lang === "zh" ? "會計報表" : "Accounting reports"}
                {indicator("reports", "Unread payment updates", "未讀付款更新")}
              </NavLink>
            )}
            {user.roles.some((r) =>
              ["HR_ADMIN", "ACCOUNTING_ADMIN"].includes(r),
            ) && (
              <NavLink end to="/admin" onClick={() => setMenu(false)}>
                <Icon name="user" />
                {user.roles.includes("ACCOUNTING_ADMIN")
                  ? tr("Administration")
                  : lang === "zh"
                    ? "帳號管理"
                    : "Account management"}
              </NavLink>
            )}
            {adminOnly && (
              <NavLink to="/admin/workflows" onClick={() => setMenu(false)}>
                <Icon name="workflow" />
                {lang === "zh"
                  ? "報銷流程管理"
                  : "Reimbursement workflow management"}
              </NavLink>
            )}
            {adminOnly && user.roles.includes("DELETE_ANY_TICKET") && (
              <NavLink to="/admin/tickets" onClick={() => setMenu(false)}>
                <Icon name="docs" />
                {lang === "zh" ? "報銷單管理" : "Ticket management"}
              </NavLink>
            )}
            {adminOnly && (
              <NavLink to="/admin/audit" onClick={() => setMenu(false)}>
                <Icon name="audit" />
                {lang === "zh" ? "管理員審計記錄" : "Admin audit log"}
              </NavLink>
            )}
          </nav>
          <AccountMenu
            user={user}
            lang={lang}
            busy={busy}
            onAccount={() => setMenu(false)}
            onSignOut={async () => {
              if (new URLSearchParams(location.search).has("ticket")) {
                navigate("/account", { state: { signOut: true } });
              } else await signOut();
            }}
          />
        </aside>
        <main id="main" ref={main} tabIndex={-1}>
          {error && <p role="alert">{error}</p>}
          <Routes>
            {(weekly || register) && (
              <Route
                path="/reports"
                element={
                  <AccountingReports
                    lang={lang}
                    operator={user.username}
                    register={register}
                    weekly={Boolean(weekly)}
                  />
                }
              />
            )}
            {adminOnly ? (
              <>
                <Route
                  path="/admin"
                  element={<Administration user={user} lang={lang} />}
                />
                <Route
                  path="/admin/workflows"
                  element={<Administration user={user} lang={lang} workflows />}
                />
                {user.roles.includes("DELETE_ANY_TICKET") && (
                  <Route
                    path="/admin/tickets"
                    element={<AdminRecords key="tickets" lang={lang} />}
                  />
                )}
                <Route
                  path="/admin/audit"
                  element={<AdminRecords key="audit" lang={lang} audit />}
                />
                <Route
                  path="/account"
                  element={
                    <MyAccount
                      user={user}
                      lang={lang}
                      onSignedOut={() => {
                        setUser(null);
                        navigate("/login");
                      }}
                    />
                  }
                />
                <Route path="*" element={<Navigate to="/admin" replace />} />
              </>
            ) : (
              <>
                <Route
                  path="/notifications"
                  element={<Navigate to="/dashboard" replace />}
                />
                <Route
                  path="/analytics"
                  element={
                    <Analytics
                      key={user.id}
                      lang={lang}
                      onDashboard={setDashboard}
                    />
                  }
                />
                <Route
                  path="/dashboard"
                  element={<Reimbursements user={user} lang={lang} />}
                />
                <Route
                  path="/all"
                  element={
                    user.permissions.includes("ACCOUNTING") ||
                    user.analytics ? (
                      <Reimbursements user={user} lang={lang} view="all" />
                    ) : (
                      <Navigate to="/dashboard" replace />
                    )
                  }
                />
                <Route
                  path="/review"
                  element={
                    <Reimbursements user={user} lang={lang} view="review" />
                  }
                />
                <Route
                  path="/accounting"
                  element={
                    <Reimbursements user={user} lang={lang} view="accounting" />
                  }
                />
                <Route
                  path="/admin"
                  element={<Administration user={user} lang={lang} />}
                />

                <Route
                  path="/account"
                  element={
                    <MyAccount
                      user={user}
                      lang={lang}
                      onSignedOut={() => {
                        setUser(null);
                        navigate("/login");
                      }}
                    />
                  }
                />
                <Route
                  path="*"
                  element={<Navigate to="/dashboard" replace />}
                />
              </>
            )}
          </Routes>
        </main>
      </div>
      {user.assistant && (
        <AnalyticsAssistant
          key={user.id}
          lang={lang}
          user={user}
          mode={user.assistant}
          dashboard={location.pathname === "/analytics" ? dashboard : null}
        />
      )}
    </div>
  );
}
createRoot(document.getElementById("root")!).render(
  <RouterProvider
    router={createBrowserRouter([
      {
        path: "*",
        element: (
          <ConfirmationProvider>
            <App />
          </ConfirmationProvider>
        ),
      },
    ])}
  />,
);
