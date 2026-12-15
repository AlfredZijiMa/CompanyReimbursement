import { useConfirmation } from "./confirmation";
import React, { useState } from "react";
import { api } from "./api";
import { User, translator } from "./types";

export function MyAccount({
  user,
  lang,
  onSignedOut,
}: {
  user: User;
  lang: string;
  onSignedOut: () => void;
}) {
  const confirmAction = useConfirmation();
  const tr = translator(lang),
    zh = lang === "zh";
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [success, setSuccess] = useState("");
  const [current, setCurrent] = useState(""),
    [password, setPassword] = useState(""),
    [confirmation, setConfirmation] = useState("");
  const act = async (path: string, data: unknown = {}) => {
    setBusy(true);
    setError("");
    setSuccess("");
    try {
      await api(path, data);
      setCurrent("");
      setPassword("");
      setConfirmation("");
      if (path === "/auth/password")
        setSuccess(
          zh
            ? "密碼已更新。您仍保持登入，其他裝置已登出。"
            : "Password updated. You are still signed in; other devices have been signed out.",
        );
      else onSignedOut();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="account-page">
      <h1>{tr("My account")}</h1>
      <dl>
        <div>
          <dt>{tr("Username")}</dt>
          <dd>{user.username}</dd>
        </div>
        <div>
          <dt>{tr("Department")}</dt>
          <dd>{user.department}</dd>
        </div>
      </dl>
      <p className="muted">
        {zh
          ? "帳號名稱及部門由人事管理員維護。"
          : "Your HR administrator manages your username and department."}
      </p>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {success && (
        <p role="status" className="account-success">
          {success}
        </p>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (password !== confirmation) {
            setSuccess("");
            setError(
              zh ? "兩次輸入的新密碼不相同。" : "New passwords do not match.",
            );
            return;
          }
          void act("/auth/password", {
            current_password: current,
            new_password: password,
          });
        }}
      >
        <h2>{zh ? "更改密碼" : "Change password"}</h2>
        <p>
          {zh
            ? "更改密碼後，此裝置保持登入，其他裝置將會登出。"
            : "You stay signed in on this device. Other devices will be signed out."}
        </p>
        <label>
          {zh ? "目前密碼" : "Current password"}
          <input
            type="password"
            autoComplete="current-password"
            required
            value={current}
            onChange={(e) => setCurrent(e.target.value)}
          />
        </label>
        <label>
          {zh ? "新密碼" : "New password"}
          <input
            type="password"
            autoComplete="new-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>
        <label>
          {zh ? "確認新密碼" : "Confirm new password"}
          <input
            type="password"
            autoComplete="new-password"
            required
            value={confirmation}
            onChange={(e) => setConfirmation(e.target.value)}
          />
        </label>
        <button className="primary" disabled={busy}>
          {zh ? "更改密碼" : "Change password"}
        </button>
      </form>
      <h2>{zh ? "登入與裝置" : "Sign-in and devices"}</h2>
      <div className="toolbar">
        <button disabled={busy} onClick={() => void act("/auth/logout")}>
          {tr("Sign out")}
        </button>
        <button
          disabled={busy}
          onClick={async () => {
            if (
              await confirmAction(
                zh
                  ? "登出所有裝置，包括此裝置？"
                  : "Sign out all devices, including this one?",
              )
            )
              void act("/auth/logout-all");
          }}
        >
          {zh ? "登出所有裝置" : "Sign out all devices"}
        </button>
      </div>
    </section>
  );
}
