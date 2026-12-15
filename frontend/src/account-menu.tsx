import React, { useEffect, useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { User, translator } from "./types";

export function AccountMenu({
  user,
  lang,
  busy,
  onAccount,
  onSignOut,
}: {
  user: User;
  lang: string;
  busy: boolean;
  onAccount: () => void;
  onSignOut: () => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null),
    trigger = useRef<HTMLButtonElement>(null);
  const first = useRef<HTMLAnchorElement>(null);
  const location = useLocation(),
    tr = translator(lang);
  useEffect(() => {
    setOpen(false);
  }, [location]);
  useEffect(() => {
    if (!open) return;
    first.current?.focus();
    const outside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);
  const initial =
    Array.from(user.username.trim())[0]?.toLocaleUpperCase() || "?";
  return (
    <div
      className="sidebar-account"
      ref={root}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node))
          setOpen(false);
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape" && open) {
          event.preventDefault();
          setOpen(false);
          trigger.current?.focus();
        }
      }}
    >
      {open && (
        <div
          id="account-actions"
          className="account-actions"
          role="group"
          aria-label={tr("My account")}
        >
          <Link
            ref={first}
            to="/account"
            onClick={() => {
              setOpen(false);
              onAccount();
            }}
          >
            {tr("My account")}
          </Link>
          <button disabled={busy} onClick={() => void onSignOut()}>
            {tr("Sign out")}
          </button>
        </div>
      )}
      <button
        ref={trigger}
        className="account-trigger"
        aria-expanded={open}
        aria-controls="account-actions"
        aria-label={`${tr("My account")}: ${user.username}`}
        onClick={() => setOpen((value) => !value)}
      >
        <span className="account-initial" aria-hidden="true">
          {initial}
        </span>
        <span className="account-identity">
          <strong>{user.username}</strong>
          <span>{user.department}</span>
        </span>
      </button>
    </div>
  );
}
