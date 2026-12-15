import React from "react";
import { Modal } from "./modal";
import { translator } from "./types";

export type Graph = {
  definition: Record<string, number[]>;
  parents: Record<string, string[]>;
};
export type GraphState = {
  claim_type: string;
  department: string;
  revision: number;
  draft: Graph | null;
  published: (Graph & { version: number }) | null;
};
type Props = {
  kind: string;
  first: string;
  lang: string;
  state?: GraphState;
  inherited?: Graph | null;
  definition?: Graph["definition"];
  users: {
    id: number;
    username: string;
    active: number;
    admin_only?: boolean;
  }[];
  close: () => void;
};

export function WorkflowCanvas({
  kind,
  first,
  lang,
  state,
  inherited,
  definition,
  users,
  close,
}: Props) {
  const zh = lang === "zh",
    tr = translator(lang);
  return (
    <Modal label={tr(kind)} cancel={close}>
      <div className="section-heading">
        <h2>{tr(kind)}</h2>
        <button onClick={close}>{tr("Close")}</button>
      </div>
      {[
        {
          label: zh ? "現行流程" : "Current route",
          route:
            state?.published ??
            inherited ??
            (definition
              ? {
                  definition,
                  parents: {
                    [first]: [],
                    Accounting: [first],
                    Executive: ["Accounting"],
                    "Final Accounting": ["Executive"],
                  },
                }
              : undefined),
        },
        { label: zh ? "已儲存草稿" : "Saved draft", route: state?.draft },
      ].map(
        ({ label, route }) =>
          route && (
            <section key={label}>
              <h3>{label}</h3>
              <table>
                <thead>
                  <tr>
                    <th>{zh ? "審批步驟" : "Review step"}</th>
                    <th>{zh ? "前置步驟" : "Starts after"}</th>
                    <th>{zh ? "審批人" : "Reviewers"}</th>
                  </tr>
                </thead>
                <tbody>
                  {Object.keys(route.parents).map((n) => (
                    <tr key={n}>
                      <td>{tr(n)}</td>
                      <td>
                        {route.parents[n].map(tr).join(", ") ||
                          (zh ? "提交" : "Submission")}
                      </td>
                      <td>
                        {n === "Department Head"
                          ? zh
                            ? "\u4f9d\u7533\u8acb\u4eba\u7684\u5e33\u865f\u8a2d\u5b9a"
                            : "From the applicant account"
                          : n === "Arranger"
                            ? zh
                              ? "由申請人選擇"
                              : "Selected by applicant"
                            : (route.definition[n] || [])
                                .map(
                                  (id) =>
                                    users.find((u) => u.id === id)?.username ??
                                    "#" + id,
                                )
                                .join(", ") || (zh ? "未指派" : "Unassigned")}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          ),
      )}
      {!definition && !inherited && !state?.published && !state?.draft && (
        <p>{zh ? "尚未設定流程。" : "No workflow configured."}</p>
      )}
    </Modal>
  );
}
