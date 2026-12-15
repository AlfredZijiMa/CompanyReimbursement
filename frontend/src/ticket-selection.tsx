import React, { useState } from "react";

export function useTicketSelection() {
  const [ids, setIds] = useState<number[]>([]);
  function toggle(id: number) {
    setIds((previous) =>
      previous.includes(id)
        ? previous.filter((value) => value !== id)
        : [...previous, id],
    );
  }
  return { ids, setIds, toggle };
}

export function SelectionBar({
  lang,
  eligible,
  selection,
  busy,
  action,
  onAction,
}: {
  lang: string;
  eligible: number[];
  selection: ReturnType<typeof useTicketSelection>;
  busy: boolean;
  action: "archive" | "delete";
  onAction: () => void;
}) {
  const zh = lang === "zh";
  const count = eligible.filter((id) => selection.ids.includes(id)).length;
  const all = count > 0 && count === eligible.length;
  return (
    <div className="toolbar ticket-selection-bar">
      <label>
        <input
          className="ticket-select"
          type="checkbox"
          checked={all}
          disabled={busy || !eligible.length}
          ref={(el) => {
            if (el) el.indeterminate = count > 0 && !all;
          }}
          onChange={() => selection.setIds(all ? [] : eligible)}
        />
        {zh ? "全選本頁可操作的報銷單" : "Select all eligible on this page"}
      </label>
      <button
        className={action === "delete" ? "danger" : "primary"}
        disabled={busy || !count}
        onClick={onAction}
      >
        {action === "delete"
          ? zh
            ? "刪除所選"
            : "Delete selected"
          : zh
            ? "封存所選"
            : "Archive selected"}{" "}
        ({count})
      </button>
    </div>
  );
}
