import { useState } from "react";

export type Arranger = { id: number; username: string; department: string };

export function ArrangerPicker({
  users,
  selected,
  disabled,
  zh,
  choose,
}: {
  users: Arranger[];
  selected: string;
  disabled: boolean;
  zh: boolean;
  choose: (id: number | null) => void;
}) {
  const [open, setOpen] = useState(false),
    [query, setQuery] = useState(""),
    [active, setActive] = useState(-1);
  const terms = query.trim().toLowerCase().split(/\s+/);
  const matches = users.filter((user) => {
    const text = (user.username + " " + user.department).toLowerCase();
    return terms.every((term) => text.includes(term));
  });
  function close() {
    setOpen(false);
    setQuery("");
    setActive(-1);
  }
  function select(user: Arranger) {
    choose(user.id);
    close();
  }
  function highlight(index: number) {
    setActive(index);
    document
      .getElementById("arranger-option-" + index)
      ?.scrollIntoView({ block: "nearest" });
  }
  return (
    <div className="arranger-picker">
      <input
        id="commuting-arranger"
        role="combobox"
        aria-labelledby="arranger-heading"
        aria-required="true"
        aria-expanded={open}
        aria-controls="arranger-options"
        aria-autocomplete="list"
        aria-invalid={!selected}
        aria-describedby={selected ? undefined : "arranger-warning"}
        aria-activedescendant={
          open && active >= 0 ? "arranger-option-" + active : undefined
        }
        autoComplete="off"
        disabled={disabled}
        value={open ? query : selected}
        placeholder={zh ? "搜尋姓名或部門" : "Search by name or department"}
        onFocus={() => setOpen(true)}
        onClick={() => setOpen(true)}
        onBlur={close}
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(true);
          setActive(-1);
          if (selected) choose(null);
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === "Escape") {
            e.preventDefault();
            close();
          }
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            setOpen(true);
            if (matches.length)
              highlight(
                e.key === "ArrowDown"
                  ? Math.min(active + 1, matches.length - 1)
                  : active <= 0
                    ? matches.length - 1
                    : active - 1,
              );
          }
          if (e.key === "Enter" && open && matches[active]) {
            e.preventDefault();
            select(matches[active]);
          }
        }}
      />
      <div
        id="arranger-options"
        role="listbox"
        aria-labelledby="arranger-heading"
        hidden={!open}
      >
        {open &&
          matches.map((user, i) => (
            <div
              key={user.id}
              id={"arranger-option-" + i}
              role="option"
              aria-selected={user.username === selected}
              data-active={i === active}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => select(user)}
            >
              <strong>{user.username}</strong> <small>{user.department}</small>
            </div>
          ))}
      </div>
      {open && !matches.length && (
        <small role="status">
          {zh ? "沒有相符的安排人" : "No matching arrangers"}
        </small>
      )}
    </div>
  );
}
