import { newId } from "./id";
export type User = {
  assistant?: "fixture" | "deepseek";
  id: number;
  username: string;
  department: string;
  roles: string[];
  permissions: string[];
  analytics?: boolean;
  weekly_reports?: boolean;
};
export type Line = {
  receipt_ids?: number[];
  receipt_id?: number;
  trip?: Record<string, string>;
  assessment?: {
    version: string;
    eligible: string | null;
    reason: string;
    cap?: string;
    currency?: string;
  };
  id: string;
  date: string;
  description: string;
  merchant: string;
  currency: string;
  amount: string;
  original_amount: string;
  rate: string;
  rate_reference: string;
  payout_currency?: string;
  rate_file_id?: number;
};
export type Attachment = {
  id: number;
  filename: string;
  mime: string;
  size: number;
  uploader: string;
  created_at: string;
  active: number;
  replaces_id: number | null;
  line_ids: string[];
};
export type Task = {
  id: number;
  stage: number;
  node: string;
  assignees: number[];
  assigned_names: string[];
  decision_actor?: number | null;
  status: string;
  workflow_revision: number;
  decided_at: string;
  reason: string;
  carried_from: number | null;
};
export function displayNumber(
  ticket: Pick<Ticket, "id" | "ticket_number" | "draft_number">,
) {
  return ticket.ticket_number ?? ticket.draft_number ?? ticket.id;
}

export function ticketLabel(
  ticket: Pick<Ticket, "id" | "ticket_number" | "draft_number" | "title">,
  fallback = "",
) {
  const number = "#" + displayNumber(ticket);
  return ticket.draft_number && !ticket.ticket_number
    ? number
    : number + " · " + (ticket.title || fallback);
}

export type Ticket = {
  draft_day?: string | null;
  draft_sequence?: number | null;
  id: number;
  ticket_number?: string | null;
  draft_number?: string | null;
  arranger_id?: number | null;
  claimant_id: number;
  archived?: boolean;
  provisional?: boolean;
  title: string;
  company_id?: number | null;
  company_name?: string | null;
  companies?: { id: number; name: string }[];
  claimant: string;
  department: string;
  claim_type: string;
  status: string;
  revision: number;
  workflow_revision: number;
  payable_revision: number;
  claimed_amount: string;
  approved_amount: string | null;
  submitted_at: string | null;
  updated_at: string;
  lines: Line[];
  current_step: string;
  attachment_count: number;
  assigned: boolean;
  retry_required: number;
  payout_role: string;
  return_reasons?: { code: string; en: string; zh: string }[];
  return_scope: null | {
    reason: string;
    reason_category?: string;
    fields: string[];
    line_ids: string[];
    nodes: string[];
  };
  permissions: {
    edit: boolean;
    recall?: boolean;
    accounting: boolean;
    signature: boolean;
    payment: boolean;
    batch: boolean;
  };
  tasks: Task[];
  attachments: Attachment[];
  events: {
    id: number;
    actor: string;
    kind: string;
    created_at: string;
    payload: Record<string, unknown>;
  }[];
  payouts?: Record<string, string>;
  remaining_payouts?: Record<string, string>;
  approved_payouts?: {
    id: string;
    currency: string;
    amount: string;
    hkd: string;
  }[];
  payments: {
    currency?: string;
    id: number;
    amount: string;
    status: string;
    method: string;
    reference: string;
    evidence: string;
    operator: string;
    payment_date: string;
  }[];
  signatures: {
    id: number;
    payable_revision: number;
    verifier: string;
    signed_date: string;
    reference: string;
  }[];
  uploads: {
    id: string;
    filename: string;
    status: string;
    error: string;
    actor_id?: number;
    line_ids?: string[];
    replaces_id?: number | null;
  }[];
  batches: { id: number; week: string; operator: string; active: number }[];
};
export const statuses = [
  "All",
  "Draft",
  "Returned",
  "Pending approval",
  "Awaiting payment",
  "Payment in progress",
  "Paid",
  "Archived",
];
export const types = ["Trip / Car", "Commuting", "Others"];
export const zh: Record<string, string> = {
  Actions: "操作",
  Submission: "提交",
  Cancel: "取消",
  "Delete draft": "刪除草稿",
  "All reimbursements": "全部授權報銷",
  ACCOUNTING: "會計操作",
  SIGNATURE: "簽名核實",
  PAYOUT_LOW: "低額付款",
  PAYOUT_HIGH: "高額付款",
  BATCH: "每週批次",
  title: "標題",
  claim_type: "類型",
  lines: "開支明細",
  attachments: "附件",
  arranger_id: "安排人",
  search: "搜尋",
  claimant: "申請人",
  department: "部門",
  step: "目前階段",
  from: "開始日期",
  to: "結束日期",
  min: "最低金額",
  max: "最高金額",
  assigned: "指派給我",
  CREATED: "已建立",
  DRAFT_SAVED: "已儲存草稿",
  SUBMITTED: "已提交",
  RESUBMITTED: "已重新提交",
  RETURNED: "已退回",
  APPROVED: "已批准",
  ACCOUNTING_READY: "會計已確認",
  READY_FOR_PAYMENT: "可安排付款",
  ACCOUNTING_CORRECTION: "會計更正",
  SIGNATURE_VERIFIED: "已核實簽名",
  PAYMENT_RECORDED: "已記錄付款",
  SETTLEMENT: "結算結果",
  BATCH_ALLOCATED: "已分配批次",
  UPLOAD_QUEUED: "附件等候上傳",
  UPLOAD_REMOVED: "已移除上傳",
  ATTACHMENT_READY: "附件已完成",
  ATTACHMENT_CHANGED: "附件已更新",
  All: "全部",
  Draft: "草稿",
  Returned: "退回修改",
  "Pending approval": "待審批",
  "Awaiting payment": "待付款",
  "Payment in progress": "付款處理中",
  Paid: "已付款",
  Archived: "已封存",
  Archive: "封存",
  "Trip / Car": "出差／汽車",
  Commuting: "通勤",
  Others: "其他",
  "My reimbursements": "我的報銷",
  "To review": "待我審批",
  Accounting: "會計處理",
  Reimbursements: "報銷",
  "New ticket": "新增報銷",
  "Upload files": "上傳附件",
  Search: "搜尋",
  Filters: "篩選",
  Reset: "重設",
  Claimant: "申請人",
  Applicant: "申請人",
  Department: "部門",
  Type: "類型",
  Status: "狀態",
  "Current step": "目前階段",
  "Submitted from": "提交日期由",
  "Submitted to": "提交日期至",
  "Minimum HKD": "最低港幣金額",
  "Maximum HKD": "最高港幣金額",
  "Assigned to me": "指派給我",
  "No tickets yet": "尚無報銷",
  "No results": "沒有符合結果",
  "No assigned tasks": "沒有指派任務",
  "Create ticket": "建立報銷",
  Retry: "重試",
  "Loading…": "載入中…",
  Previous: "上一頁",
  Next: "下一頁",
  "Rows per page": "每頁筆數",
  Title: "標題",
  "Claimed HKD": "申請港幣",
  "Approved HKD": "核准港幣",
  Attachments: "附件",
  Submitted: "提交日期",
  Expenses: "開支明細",
  "Add expense": "新增開支",
  "Expense details": "開支詳情",
  Date: "日期",
  Description: "說明",
  "Merchant / payee": "商戶／收款人",
  Currency: "貨幣",
  "HKD amount": "港幣金額",
  "Original amount": "原幣金額",
  "Rate (HKD per unit)": "匯率（每單位港幣）",
  "Rate evidence / reference": "匯率證明／參考",
  "Remove expense": "移除開支",
  "Save draft": "儲存草稿",
  Submit: "提交",
  Resubmit: "重新提交",
  Close: "關閉",
  "Save and close": "儲存並關閉",
  Discard: "捨棄修改",
  "Keep editing": "繼續編輯",
  "Unsaved changes": "尚未儲存的修改",
  Discussion: "討論",
  "Post comment": "發表留言",
  "Supporting files": "證明附件",
  Download: "下載",
  Preview: "預覽",
  Remove: "移除",
  Replace: "替換",
  "Link to selected expense": "連結所選開支",
  "Review tasks": "審批任務",
  Approve: "批准",
  Return: "退回",
  "Confirm ready for payment": "確認可付款",
  Reason: "原因",
  "Affected fields": "可修改欄位",
  "Affected review nodes": "受影響審批節點",
  "Accounting correction": "會計金額更正",
  "Reconfirm amount": "重新確認金額",
  "Correct approved amount": "更正核准金額",
  "Paper signature": "紙本簽名",
  "Verify paper signature": "核實紙本簽名",
  Reference: "參考編號",
  "Record payment attempt": "記錄付款嘗試",
  Cash: "現金",
  "Bank transfer": "銀行轉帳",
  "Payment method": "付款方式",
  "Confirmed cash handover": "已確認現金交收",
  "Evidence / reference": "證明／參考",
  "Record settlement": "記錄結算結果",
  Succeeded: "成功",
  Failed: "失敗",
  "Payment records": "付款記錄",
  History: "歷史記錄",
  "Weekly batch": "每週批次",
  Week: "週次",
  "Payout operator": "付款人員",
  "Allocate / roll over": "分配／順延",
  "Weekly reports": "每週報表",
  Administration: "管理",
  "My account": "我的帳號",
  "Sign out": "登出",
  Destination: "上傳目的地",
  "Choose files": "選擇檔案",
  Done: "完成",
  "Keep uploading": "繼續上傳",
  "Cancel unfinished uploads": "取消未完成上傳",
  Queued: "等候上傳",
  Uploading: "上傳中",
  Checking: "檢查中",
  Removing: "移除中",
  Refresh: "重新整理",
  Ready: "已完成",
  "Failed upload": "上傳失敗",
  Fit: "適合視窗",
  "Zoom in": "放大",
  "Zoom out": "縮小",
  Page: "頁",
  "Print A4": "列印 A4",
  Accounts: "帳號",
  "Approval routes": "審批路線",
  "Operational permissions": "操作權限",
  Save: "儲存",
  Username: "使用者名稱",
  Password: "密碼",
  Active: "啟用",
  User: "使用者",
  Permission: "權限",
  "Threshold HKD": "付款門檻港幣",
  "Add account": "新增帳號",
  "No files": "沒有附件",
  "Return reason": "退回原因",
  Pending: "待處理",
  Approved: "已批准",
  Waiting: "等候",
  Exempt: "豁免",
  "Final Accounting": "最終會計處理",
  Executive: "管理層",
  HR: "人力資源",
  Arranger: "安排人",
  "Department Head": "部門主管",
};
export const translator = (lang: string) => (s: string) =>
  lang === "zh" && Object.prototype.hasOwnProperty.call(zh, s) ? zh[s] : s;
export function time(s: string | null) {
  if (!s) return "—";
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Hong_Kong",
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(s.includes("T") ? s : s.replace(" ", "T") + "Z"));
}
export const newLine = (): Line => ({
  id: newId(),
  date: "",
  description: "",
  merchant: "",
  currency: "HKD",
  amount: "",
  original_amount: "",
  rate: "",
  rate_reference: "",
});

export function approvalStatus(status: string, step: string, lang: string) {
  if (status === "Pending approval") {
    const pending = step.split(", ");
    if (pending.includes("Final Accounting"))
      return lang === "zh"
        ? "\u5f85\u6703\u8a08\u4ed8\u6b3e\u524d\u78ba\u8a8d"
        : "Awaiting pre-payment confirmation";
    if (pending.includes("Accounting"))
      return lang === "zh"
        ? "\u5f85\u6703\u8a08\u5be9\u6838"
        : "Awaiting Accounting review";
  }
  return translator(lang)(status);
}
