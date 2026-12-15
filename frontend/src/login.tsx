import { useRef, useState, type ReactNode } from "react";
import { BrandLogo } from "./components/BrandLogo";
import { Icon } from "./components/Icon";
import { translator } from "./types";

export function Login({
  lang,
  language,
  busy,
  error,
  onLogin,
}: {
  lang: string;
  language: ReactNode;
  busy: boolean;
  error: string;
  onLogin: (username: string, password: string) => Promise<void>;
}) {
  const [username, setUsername] = useState("demo_requester");
  const [visible, setVisible] = useState(false);
  const password = useRef<HTMLInputElement>(null);
  const tr = translator(lang);
  const zh = lang === "zh";
  const roles = [
    ["requester", zh ? "申請人" : "Requester"],
    ["head", zh ? "部門主管" : "Reviewer"],
    ["accounting", zh ? "會計" : "Accounting"],
    ["admin", zh ? "管理員" : "Admin"],
  ];
  const passwordFile = username.trim() === "demo_admin" ? "admin" : "demo";
  return (
    <main className="login-page">
      <div className="login-language">{language}</div>
      <section className="login-card" aria-labelledby="login-title">
        <div className="login-brand">
          <BrandLogo />
        </div>
        <h1 id="login-title">{tr("Reimbursements")}</h1>
        <p className="login-intro">
          {zh ? "登入您的員工帳戶" : "Sign in to your staff account"}
        </p>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void onLogin(username.trim(), password.current!.value);
          }}
        >
          <div className="login-user-label">
            <label htmlFor="login-user">{tr("Username")}</label>
            <button type="button" popoverTarget="demo-roles">
              {zh ? "示範角色" : "Demo roles"}
            </button>
          </div>
          <div className="login-field">
            <Icon name="user" />
            <input
              id="login-user"
              name="username"
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              required
              value={username}
              disabled={busy}
              onChange={(e) => setUsername(e.target.value)}
            />
          </div>
          <label htmlFor="login-password">{tr("Password")}</label>
          <div className="login-field">
            <Icon name="lock" />
            <input
              id="login-password"
              name="password"
              autoComplete="current-password"
              required
              ref={password}
              placeholder={zh ? "請輸入密碼" : "Enter your password"}
              disabled={busy}
              type={visible ? "text" : "password"}
            />
            <button
              type="button"
              aria-label={
                visible
                  ? zh
                    ? "隱藏密碼"
                    : "Hide password"
                  : zh
                    ? "顯示密碼"
                    : "Show password"
              }
              onClick={() => setVisible(!visible)}
            >
              <Icon name={visible ? "eye" : "hidden"} />
            </button>
          </div>
          {error && (
            <p role="alert" className="error">
              {error}
            </p>
          )}
          <button className="primary" type="submit" disabled={busy}>
            {busy ? tr("Loading…") : zh ? "登入" : "Sign in"}{" "}
            <Icon name="arrow" />
          </button>
        </form>
        <div className="demo-roles" id="demo-roles" popover="auto">
          <p id="roles-label">{zh ? "選擇示範角色" : "Choose a demo role"}</p>
          <div role="group" aria-labelledby="roles-label">
            {roles.map(([role, label]) => (
              <button
                key={role}
                type="button"
                disabled={busy}
                aria-pressed={username === "demo_" + role}
                onClick={() => {
                  document.getElementById("demo-roles")?.hidePopover();
                  setUsername("demo_" + role);
                  setVisible(false);
                  password.current!.value = "";
                  password.current!.focus();
                }}
              >
                {label}
              </button>
            ))}
          </div>
          <small aria-live="polite">
            {zh ? "本機密碼檔案" : "Local password file"}{" "}
            <code>instance/facet/{passwordFile}-password.txt</code>
          </small>
        </div>
      </section>
    </main>
  );
}
