import { useConfirmation } from "./confirmation";
import React, { useState } from "react";
import { Modal } from "./modal";
import { translator, types } from "./types";
import { WorkflowCanvas, GraphState } from "./workflow-canvas";
type Person = {
  id: number;
  username: string;
  department: string;
  active: number;
  admin_only?: boolean;
};
type Policy = {
  claim_type: string;
  department: string;
  definition: Record<string, number[]>;
  expected_revision?: number;
};
const initialReview: Record<string, string> = {
  "Trip / Car": "HR",
  Commuting: "Arranger",
  Others: "Department Head",
};

export function WorkflowOverview({
  users,
  policies,
  enabled,
  lang,
  states,
  publisher,
  persist,
  saveAssignments,
  toggle,
}: {
  users: Person[];
  policies: Policy[];
  enabled: Record<string, boolean>;
  lang: string;
  saveAssignments: (data: Policy) => Promise<boolean>;
  toggle: (data: { claim_type: string; enabled: boolean }) => Promise<boolean>;
  states: GraphState[];
  publisher: boolean;
  persist: (data: unknown) => Promise<boolean>;
}) {
  const [department, setDepartment] = useState("*");
  const [editing, setEditing] = useState("");
  const zh = lang === "zh",
    tr = translator(lang);
  const departments = [
    ...new Set(
      [...users, ...policies, ...states].map((item) => item.department),
    ),
  ]
    .filter((d) => d !== "*")
    .sort();
  const names = new Map(users.map((u) => [u.id, u.username]));
  const current = states.find(
    (s) => s.claim_type === editing && s.department === department,
  );
  const exact = policies.find(
    (p) => p.claim_type === editing && p.department === department,
  );
  const fallback = policies.find(
    (p) => p.claim_type === editing && p.department === "*",
  );
  const fallbackGraph = states.find(
    (s) => s.claim_type === editing && s.department === "*",
  )?.published;
  return (
    <>
      <label>
        {tr("Department")}
        <select
          value={department}
          onChange={(e) => setDepartment(e.target.value)}
        >
          <option value="*">
            {zh ? "全部部門（預設）" : "All departments (default)"}
          </option>
          {departments.map((d) => (
            <option key={d}>{d}</option>
          ))}
        </select>
      </label>
      <div className="workflow-templates">
        {types.map((type) => {
          const routes = policies.filter((p) => p.claim_type === type);
          const policy =
            routes.find((p) => p.department === department) ??
            routes.find((p) => p.department === "*");
          const local =
            policy?.department === department ||
            states.some(
              (s) =>
                s.claim_type === type &&
                s.department === department &&
                (s.draft || s.published),
            );
          const editable = publisher && (local || department === "*");
          const reviewer = (node: string) =>
            (policy?.definition[node] ?? [])
              .map((id) => names.get(id) ?? `#${id}`)
              .join(", ") || (zh ? "未指派" : "Unassigned");
          const first = initialReview[type];
          const published = states.find(
            (s) => s.claim_type === type && s.department === policy?.department,
          )?.published;
          return (
            <article className="panel" key={type}>
              <h2>{tr(type)}</h2>
              <p>
                {enabled[type] === false
                  ? zh
                    ? "新申請已停用"
                    : "New submissions disabled"
                  : zh
                    ? "新申請已啟用"
                    : "New submissions enabled"}
              </p>
              {department !== "*" && policy?.department === "*" && (
                <small>{zh ? "使用預設流程" : "Uses the default route"}</small>
              )}
              {!policy && !local && (
                <p className="admin-note">
                  {zh ? "未設定審批人。" : "Reviewer configuration is missing."}
                </p>
              )}
              {!publisher &&
                (published ? (
                  <p>
                    {zh ? "版本" : "Version"} {published.version} ·{" "}
                    {Object.keys(published.parents).length}{" "}
                    {zh ? "個審批節點" : "review nodes"}
                  </p>
                ) : (
                  <ol>
                    <li>
                      {tr(first)} —{" "}
                      {first === "Department Head"
                        ? zh
                          ? "依申請人的帳號設定"
                          : "From the applicant’s account"
                        : first === "Arranger"
                          ? zh
                            ? "由申請人選擇"
                            : "Selected by the applicant"
                          : reviewer(first)}
                    </li>
                    <li>
                      {tr("Accounting")} — {reviewer("Accounting")}
                    </li>
                    <li>
                      {tr("Executive")} — {reviewer("Executive")}
                    </li>
                    <li>
                      {tr("Final Accounting")} — {reviewer("Final Accounting")}
                    </li>
                    <li>{zh ? "待付款" : "Awaiting payment"}</li>
                  </ol>
                ))}
              {editable && (
                <WorkflowEditor
                  persist={persist}
                  type={type}
                  scope={department}
                  users={users}
                  policies={policies}
                  enabled={enabled}
                  lang={lang}
                  save={saveAssignments}
                  toggle={toggle}
                  states={states}
                />
              )}
              {!editable && (local || policy) && (
                <button onClick={() => setEditing(type)}>
                  {zh ? "查看流程" : "View workflow"}: {tr(type)}
                </button>
              )}
            </article>
          );
        })}
      </div>
      {editing && (
        <WorkflowCanvas
          key={editing + department}
          kind={editing}
          first={initialReview[editing]}
          lang={lang}
          state={current}
          inherited={!exact ? fallbackGraph : undefined}
          definition={(exact ?? fallback)?.definition}
          users={users}
          close={() => setEditing("")}
        />
      )}
    </>
  );
}

function WorkflowEditor({
  persist,
  type,
  scope,
  users,
  policies,
  enabled,
  lang,
  save,
  toggle,
  states,
}: {
  persist: (data: unknown) => Promise<boolean>;
  type: string;
  scope: string;
  users: Person[];
  policies: Policy[];
  lang: string;
  enabled: Record<string, boolean>;
  states: GraphState[];
  toggle: (data: { claim_type: string; enabled: boolean }) => Promise<boolean>;
  save: (data: {
    claim_type: string;
    department: string;
    definition: Record<string, number[]>;
    expected_revision?: number;
  }) => Promise<boolean>;
}) {
  const confirmAction = useConfirmation();
  const tr = translator(lang),
    zh = lang === "zh";
  const [kind, setKind] = useState("");
  const [department, setDepartment] = useState("*");
  const [definition, setDefinition] = useState<Record<string, number[]>>({});
  const [search, setSearch] = useState("");
  const [target, setTarget] = useState("");
  const [dragging, setDragging] = useState<number | null>(null);
  const [over, setOver] = useState("");
  const [dropped, setDropped] = useState("");
  const endDrag = () => {
    setDragging(null);
    setOver("");
  };
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const first = initialReview[kind];
  const [route, setRoute] = useState<GraphState["draft"]>(null);
  const [revision, setRevision] = useState(0);
  const nodes = route
    ? Object.keys(route.parents)
    : [first, "Accounting", "Executive", "Final Accounting"];
  const eligible = users.filter((u) => u.active && !u.admin_only);
  const departments = [
    ...new Set([
      "*",
      ...[...policies, ...states.filter((s) => s.draft || s.published)]
        .filter((s) => s.claim_type === type)
        .map((s) => s.department),
    ]),
  ].sort();
  const load = (type: string, scope: string) => {
    setKind(type);
    setDepartment(scope);
    setMessage("");
    setTarget("");
    setDropped("");
    endDrag();
    const policy = policies.find(
      (p) => p.claim_type === type && p.department === scope,
    );
    const exact = states.find(
      (s) => s.claim_type === type && s.department === scope,
    );
    const inherited =
      !policy &&
      states.find((s) => s.claim_type === type && s.department === "*")
        ?.published;
    const first = initialReview[type];
    const graph =
      exact?.published ??
      (inherited || null) ??
      (exact?.draft
        ? {
            definition: { [first]: [], ...policy?.definition },
            parents: {
              [first]: [],
              Accounting: [first],
              Executive: ["Accounting"],
              "Final Accounting": ["Executive"],
            },
          }
        : null);
    setRevision(exact?.revision ?? 0);
    setRoute(graph);
    const assignments =
      graph?.definition ??
      policy?.definition ??
      policies.find((p) => p.claim_type === type && p.department === "*")
        ?.definition ??
      {};
    setDefinition(
      type === "Others"
        ? { ...assignments, "Department Head": [] }
        : assignments,
    );
  };
  const assign = (node: string, id: number) => {
    if (busy || !nodes.includes(node) || !eligible.some((u) => u.id === id))
      return;
    setDefinition((current) => ({
      ...current,
      [node]: [...new Set([...(current[node] || []), id])],
    }));
    setMessage((zh ? "已指派至 " : "Assigned to ") + tr(node));
  };
  const node = (name: string) =>
    name === "Department Head" ? (
      <article key={name} className="workflow-node" aria-label={tr(name)}>
        <h3>{tr(name)}</h3>
        <p>
          {zh
            ? "提交時會自動指派申請人帳號內的部門主管。"
            : "Assigned automatically at submission using the department head on the applicant’s account."}
        </p>
        <small>
          {zh
            ? "如申請人本身是指定主管，可豁免此步驟。"
            : "Applicants who are designated department heads are exempt from this step."}
        </small>
      </article>
    ) : (
      <article
        key={name}
        className="workflow-node"
        aria-label={tr(name)}
        data-selected={target === name}
        data-over={over === name}
        data-dropped={dropped === name}
        onDragOver={(e) => {
          if (dragging !== null && !busy) {
            e.preventDefault();
            e.dataTransfer.dropEffect = "copy";
            setOver(name);
          }
        }}
        onDragLeave={(e) => {
          if (!(
            e.relatedTarget instanceof Node &&
            e.currentTarget.contains(e.relatedTarget)
          ))
            setOver((current) => (current === name ? "" : current));
        }}
        onDrop={(e) => {
          e.preventDefault();
          if (dragging !== null && !busy) {
            assign(name, dragging);
            setTarget(name);
            setDropped(name);
          }
          endDrag();
        }}
      >
        <h3>
          <button
            type="button"
            className="workflow-cell-select"
            disabled={busy}
            aria-pressed={target === name}
            onClick={(e) =>
              setTarget(e.detail === 0 && target === name ? "" : name)
            }
            onDoubleClick={() => setTarget("")}
          >
            {tr(name)}
          </button>
        </h3>
        {route && (
          <small>
            {zh ? "前置步驟" : "Starts after"} ·{" "}
            {route.parents[name].map(tr).join(", ") || tr("Submission")}
          </small>
        )}
        {name === "Arranger" && (
          <p className="muted">
            {zh
              ? "此處可留空。申請人須於提交通勤報銷前選擇安排人。"
              : "Optional here. The applicant chooses an Arranger before submitting a Commuting ticket."}
          </p>
        )}
        <ul>
          {(definition[name] || []).map((id) => (
            <li key={id}>
              <span>
                {users.find((u) => u.id === id)?.username || `#${id}`}
              </span>
              <button
                type="button"
                disabled={busy}
                aria-label={
                  (zh ? "移除 " : "Remove ") +
                  (users.find((u) => u.id === id)?.username || id) +
                  " / " +
                  tr(name)
                }
                onClick={() =>
                  setDefinition((d) => ({
                    ...d,
                    [name]: d[name].filter((x) => x !== id),
                  }))
                }
              >
                ×
              </button>
            </li>
          ))}
        </ul>
        {!(definition[name] || []).length && (
          <p className="muted">
            {zh
              ? "拖曳帳號至此，或使用指派按鈕。"
              : "Drop accounts here, or use Assign."}
          </p>
        )}
      </article>
    );
  return (
    <>
      <button
        className="primary"
        type="button"
        onClick={() => {
          load(type, scope);
          setSearch("");
        }}
      >
        {zh ? "編輯流程" : "Edit workflow"}: {tr(type)}
      </button>
      <button
        type="button"
        disabled={busy}
        onClick={async () => {
          if (
            !(await confirmAction(
              zh
                ? "變更只影響首次提交；已提交申請會繼續處理。繼續？"
                : "This changes first-time submissions only. Existing submitted tickets continue. Proceed?",
            ))
          )
            return;
          setBusy(true);
          try {
            await toggle({
              claim_type: type,
              enabled: enabled[type] === false,
            });
          } finally {
            setBusy(false);
          }
        }}
      >
        {enabled[type] === false
          ? zh
            ? "啟用"
            : "Enable"
          : zh
            ? "停用"
            : "Disable"}
        : {tr(type)}
      </button>
      {kind && (
        <Modal
          label={(zh ? "審批流程：" : "Workflow: ") + tr(kind)}
          cancel={() => {
            if (!busy) setKind("");
          }}
        >
          <div className="workflow-editor">
            <div className="section-heading">
              <h2>{tr(kind)}</h2>
              <button disabled={busy} onClick={() => setKind("")}>
                {tr("Cancel")}
              </button>
            </div>
            <label>
              {tr("Department")}
              <select
                disabled={busy}
                value={department}
                onChange={async (e) => {
                  const value = e.target.value;
                  if (
                    await confirmAction(
                      zh
                        ? "切換部門將捨棄未儲存的指派。繼續？"
                        : "Switching department discards unsaved assignments. Continue?",
                    )
                  )
                    load(kind, value);
                }}
              >
                {departments.map((d) => (
                  <option key={d} value={d}>
                    {d === "*"
                      ? zh
                        ? "全部部門（預設）"
                        : "All departments (default)"
                      : d}
                  </option>
                ))}
              </select>
            </label>
            <div className="workflow-layout">
              <aside className="workflow-people">
                <h3>{zh ? "指派帳號" : "Assign accounts"}</h3>
                <label>
                  {tr("Search")}
                  <input
                    type="search"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                  />
                </label>
                <label>
                  {zh ? "指派至" : "Assign to"}
                  <select
                    disabled={busy}
                    value={target}
                    onChange={(e) => setTarget(e.target.value)}
                  >
                    <option value="">
                      {zh ? "選擇步驟" : "Select a step"}
                    </option>
                    {nodes
                      .filter((n) => n !== "Department Head")
                      .map((n) => (
                        <option key={n} value={n}>
                          {tr(n)}
                        </option>
                      ))}
                  </select>
                </label>
                <p className="muted">
                  {zh
                    ? "點選步驟後按「指派」，或直接拖入帳號。連按兩下可取消選取。"
                    : "Select a step and click Assign, or drag an account onto a step. Double-click a step to clear the selection."}
                </p>
                <ul>
                  {eligible
                    .filter((u) =>
                      (u.username + " " + u.department)
                        .toLowerCase()
                        .includes(search.toLowerCase()),
                    )
                    .map((u) => (
                      <li
                        key={u.id}
                        draggable={!busy}
                        data-dragging={dragging === u.id}
                        onDragEnd={endDrag}
                        onDragStart={(e) => {
                          setDropped("");
                          setDragging(u.id);
                          e.dataTransfer.setData("text/plain", String(u.id));
                          e.dataTransfer.effectAllowed = "copy";
                        }}
                      >
                        <span>
                          {u.username}
                          <small>{u.department}</small>
                        </span>
                        <button
                          disabled={
                            busy ||
                            !target ||
                            definition[target]?.includes(u.id)
                          }
                          onClick={() => assign(target, u.id)}
                          aria-label={(zh ? "指派 " : "Assign ") + u.username}
                        >
                          {zh ? "指派" : "Assign"}
                        </button>
                      </li>
                    ))}
                </ul>
              </aside>
              <div
                className="workflow-canvas"
                aria-label={zh ? "固定審批流程" : "Fixed approval workflow"}
              >
                <div className="workflow-endpoint">
                  {zh ? "起點：提交報銷" : "Start: submit ticket"}
                </div>
                <div className="workflow-connector" aria-hidden="true">
                  ↓
                </div>
                {route ? (
                  nodes.map(node)
                ) : (
                  <>
                    {node(first)}
                    <div className="workflow-connector" aria-hidden="true">
                      ↓
                    </div>
                    {node("Accounting")}
                    <div className="workflow-connector" aria-hidden="true">
                      ↓
                    </div>
                    {node("Executive")}
                    <div className="workflow-connector" aria-hidden="true">
                      ↓
                    </div>
                    {node("Final Accounting")}
                  </>
                )}
                <div className="workflow-connector" aria-hidden="true">
                  ↓
                </div>
                <div className="workflow-endpoint">
                  {zh ? "終點：待付款" : "End: awaiting payment"}
                </div>
              </div>
            </div>
            {message && <p role="status">{message}</p>}
            <div className="toolbar workflow-save">
              <button
                className="primary"
                disabled={busy}
                onClick={async () => {
                  const missing = nodes.find(
                    (n) =>
                      n !== "Arranger" &&
                      n !== "Department Head" &&
                      !definition[n]?.length,
                  );
                  if (missing) {
                    setMessage(
                      zh
                        ? "請指派審批人：" + tr(missing)
                        : "Assign a reviewer to " + tr(missing) + ".",
                    );
                    return;
                  }
                  setBusy(true);
                  try {
                    if (
                      await (route
                        ? persist({
                            action: "save",
                            claim_type: kind,
                            department,
                            expected_revision: revision,
                            graph: { parents: route.parents, definition },
                          })
                        : save({
                            claim_type: kind,
                            department,
                            definition,
                            expected_revision: revision,
                          }))
                    ) {
                      setKind("");
                    } else
                      setMessage(
                        zh
                          ? "儲存失敗。請檢查設定後重試。"
                          : "Could not save. Check assignments and retry.",
                      );
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                {busy
                  ? zh
                    ? "儲存中…"
                    : "Saving…"
                  : zh
                    ? "儲存指派"
                    : "Save assignments"}
              </button>
            </div>
          </div>
        </Modal>
      )}
    </>
  );
}
