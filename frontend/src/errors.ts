const errors: Record<string, string> = {
  "Submit the latest version before printing the summary.":
    "請先提交最新版本，再列印摘要。",
  "Only the applicant can print the ticket summary.":
    "只有申請人可以列印報銷摘要。",
  "No ticket number is available for this company. Contact Accounting Admin.":
    "此公司沒有可用的報銷單編號。請聯絡會計管理員。",
  "Select a return reason.": "請選擇退回原因。",
  "Explain why the ticket is being returned.": "請說明退回原因。",
  "Enter between 1 and 50 expenses before submitting.":
    "提交前請輸入 1 至 50 項開支。",
  "Maximum 20 attachments per expense.": "每項開支最多可連結 20 個附件。",
  "Maximum 100 active attachments per ticket.":
    "每張報銷單最多可有 100 個有效附件。",
  "Select active supporting files from this ticket.":
    "請選擇此報銷單內有效的附件。",
  "Choose a company before submitting.": "請在提交前選擇公司。",
  "Choose a valid company.": "請選擇有效的公司。",
  "Company is outside the correction scope.": "公司不在允許修改範圍內。",
  "Company not found.": "找不到公司。",
  "Enter a company title of up to 100 characters.":
    "請輸入公司名稱，最多 100 個字元。",
  "Company title changed. Reload before saving.":
    "公司名稱已更改，請重新載入後再儲存。",
  "Company titles must be unique.": "公司名稱不可重複。",
  "Contact HR to assign an active department head to your account before submitting.":
    "提交前請聯絡人力資源部，為你的帳號設定一名帳號已啟用的部門主管。",
  "Department Head is assigned from the applicant account.":
    "部門主管會依申請人的帳號設定自動指派。",
  "Select an uploaded receipt for each new expense.":
    "請為每項新增開支選擇已上傳的收據。",
  "Select exactly one receipt for each expense.": "請為每項開支選擇一份收據。",
  "An expense can belong to only one receipt.": "每項開支只能連結至一份收據。",
  "Title must be at most 120 characters and claim type must be valid.":
    "標題最多 120 個字元，並須選擇有效報銷類型。",
  "Title is outside the correction scope.": "標題不在允許修改範圍內。",
  "Select an Arranger before submitting.": "提交前請選擇安排人。",
  "Choose an active Arranger other than the claimant.":
    "請選擇申請人以外的啟用安排人。",
  "Arranger is outside the correction scope.": "安排人不在允許修改範圍內。",
  "Analytics permission required.": "沒有查看報銷分析的權限。",
  "The original payout operator with active payout permission must resolve this attempt.":
    "此付款必須由仍有付款權限的原付款人完成。",
  "Claim type is outside the correction scope.": "報銷類型不在允許修改範圍內。",
  "Expense changes are outside the correction scope.": "開支修改超出允許範圍。",
  "Title is required.": "請填寫標題。",
  "At least one Ready attachment is required.":
    "至少需要一個已完成檢查的附件。",
  "Retry or remove all failed and unfinished uploads before submission.":
    "提交前請重試或移除所有失敗及未完成的上傳。",
  "No assigned review action is available.": "目前沒有指派給您的審批操作。",
  "Invalid review action.": "審批操作無效。",
  "Return requires a reason, permitted fields/lines and affected review nodes.":
    "退回必須填寫原因、可修改欄位／明細及受影響審批節點。",
  "Paid tickets are read-only.": "已付款報銷只供查閱。",
  "Comment must contain 1–4,000 characters.": "留言須包含 1 至 4,000 個字元。",
  "Accounting permission required.": "需要會計操作權限。",
  "Amount cannot be corrected in this state.": "此狀態不允許更正金額。",
  "A correction reason and reconfirmation are required.":
    "請填寫更正原因並重新確認金額。",
  "Signature verification permission required.": "需要紙本簽名核實權限。",
  "Verify paper signature for an awaiting-payment ticket.":
    "只可核實待付款報銷的紙本簽名。",
  "Valid signature date required.": "請輸入有效簽名日期。",
  "Paper acknowledgement reference is required.": "請填寫紙本簽收參考編號。",
  "Signature already verified for this payable revision.":
    "此應付版本已核實紙本簽名。",
  "Assigned payout permission required.": "需要相應付款角色權限。",
  "Ticket is not ready for a payment attempt.": "此報銷尚未可記錄付款嘗試。",
  "Verify the paper signature against the current payable revision first.":
    "請先核實目前應付版本的紙本簽名。",
  "Payment must equal the final approved total.":
    "付款金額必須等於最終核准總額。",
  "Payment method and reference required.": "請選擇付款方式並填寫參考編號。",
  "Valid payment date required.": "請輸入有效付款日期。",
  "Cash handover evidence/reference is required.":
    "請填寫現金交收證明或參考編號。",
  "Payout permission required.": "需要付款權限。",
  "No unresolved payment attempt.": "沒有待確認的付款嘗試。",
  "Outcome and settlement evidence/reference are required.":
    "請填寫結算結果及證明／參考編號。",
  "Administration permission required.": "需要管理權限。",
  "Username and department are required.": "請填寫使用者名稱及部門。",
  "Password must be text.": "密碼必須為文字。",
  "Enter a new password.": "請輸入新密碼。",
  "User not found.": "找不到使用者。",
  "Password is required for a new account.": "新帳號必須設定密碼。",
  "Username already exists.": "使用者名稱已存在。",
  "Invalid route configuration.": "審批路線設定無效。",
  "Configure the first reviewer, Accounting, Executive and Final Accounting.":
    "請設定首位審批人、會計、管理層及最終會計處理。",
  "Each node requires active assigned users.":
    "每個節點都必須指派已啟用的使用者。",
  "Invalid operational grant.": "操作權限設定無效。",
  "Reconcile unresolved payments before changing the payout threshold.":
    "變更付款門檻前，請先核對所有未完成付款。",
  "Batch permission required.": "需要每週批次操作權限。",
  "Only ready tickets can be allocated or rolled over.":
    "只有可付款報銷才能分配批次或順延。",
  "Valid week date required.": "請輸入有效週次日期。",
  "Choose an authorized payout operator for this amount and department.":
    "請選擇獲授權處理此金額及部門的付款人員。",
  "Ticket already belongs to this batch.": "此報銷已屬於該批次。",
  "Rollover must use the same or a later week.":
    "順延必須選擇同一週或之後的週次。",
  "Report not found.": "找不到報表。",
  "Invalid amount: use a positive finite decimal and at most two HKD decimal places.":
    "金額必須有效；港幣最多兩位小數，提交金額須大於零。",
  "Ticket not found.": "找不到報銷。",
  "This ticket changed. Reload and try again.":
    "報銷內容已更新，請重新載入後再試。",
  "This ticket is not editable.": "此報銷不可編輯。",
  "At least one expense line is required (maximum 200).":
    "至少需要一筆開支明細，最多 200 筆。",
  "Invalid expense line.": "開支明細無效。",
  "Invalid or duplicate expense line.": "開支明細無效或重複。",
  "Invalid expense text or currency.": "開支說明或貨幣代碼無效。",
  "Invalid expense date.": "開支日期無效。",
  "Every expense needs a date and description.": "每筆開支都需要日期及說明。",
  "Exchange-rate evidence/reference is required.": "請填寫匯率證明或參考資料。",
  "Foreign currency requires original amount, exchange rate and evidence/reference.":
    "外幣開支必須填寫原幣金額、匯率及證明／參考資料。",
  "Reviewer configuration is missing. Contact Accounting Admin.":
    "尚未設定審批人，請聯絡會計管理員。",
  "Evidence is read-only in this state.": "此狀態的證明附件只供查閱。",
  "Files are outside the correction scope.": "附件不在允許修改範圍內。",
  "Evidence permission required.": "需要證明附件操作權限。",
  "Maximum file size is 10,000,000 bytes; empty files are not accepted.":
    "每個檔案最多 10,000,000 位元組，不接受空白檔案。",
  "Maximum file size is 10,000,000 bytes.": "每個檔案最多 10,000,000 位元組。",
  "Image content does not match its extension or exceeds image dimensions.":
    "圖片內容與副檔名不符或尺寸過大。",
  "Image validation failed.": "圖片驗證失敗。",
  "Encrypted or empty PDFs are not accepted.": "不接受加密或空白 PDF。",
  "Active or embedded PDF content is not accepted.":
    "不接受含可執行或嵌入內容的 PDF。",
  "PDF object nesting exceeds the validation limit.": "PDF 結構超出驗證限制。",
  "Active PDF content is not accepted.": "不接受含可執行內容的 PDF。",
  "PDF validation failed.": "PDF 驗證失敗。",
  "Invalid DOCX package.": "DOCX 格式無效。",
  "Active or embedded DOCX content is not accepted.":
    "不接受含巨集或嵌入內容的 DOCX。",
  "Unsafe DOCX XML.": "DOCX 含不安全的 XML。",
  "DOCX validation failed.": "DOCX 驗證失敗。",
  "Supported formats: PDF, JPG, JPEG, PNG, BMP and DOCX.":
    "支援格式：PDF、JPG、JPEG、PNG、BMP 及 DOCX。",
  "Invalid filename.": "檔案名稱無效。",
  "Upload not found.": "找不到上傳記錄。",
  "Upload was cancelled.": "上傳已取消。",
  "Current revision required.": "請重新載入目前版本。",
  "Select a file.": "請選擇檔案。",
  "Invalid expense links.": "附件與開支的連結無效。",
  "Attachment links exceed the correction scope.": "附件連結超出允許修改範圍。",
  "Replacement target not found.": "找不到要替換的附件。",
  "Replacement exceeds correction scope.": "替換附件超出允許修改範圍。",
  "Maximum 20 active attachments per ticket.": "每個報銷最多 20 個有效附件。",
  "Attachment not found.": "找不到附件。",
  "Submitted originals are retained; upload a replacement instead.":
    "已提交原件會保留，請上傳新版本作替換。",
  "Links exceed correction scope.": "連結超出允許修改範圍。",
  "This record conflicts with an existing or immutable record. Reload and try again.":
    "此操作與現有或不可修改的記錄衝突，請重新載入後再試。",
};
export function localizeError(message: string) {
  if (typeof localStorage === "undefined") return message;
  if (localStorage.getItem("language") === "zh") {
    if (errors[message]) return errors[message];
    const prefixes: Record<string, string> = {
      "Missing or inactive reviewer configuration: ":
        "審批人尚未設定或已停用：",
      "A non-claimant reviewer is required: ": "必須指派申請人以外的審批人：",
      "An active non-claimant reviewer must be configured for ":
        "必須指派已啟用且非申請人的審批人：",
      "Invalid text field: ": "文字欄位無效：",
      "Invalid integer field: ": "整數欄位無效：",
      "Invalid list field: ": "清單欄位無效：",
    };
    for (const [prefix, translation] of Object.entries(prefixes))
      if (message.startsWith(prefix))
        return translation + message.slice(prefix.length);
  } else {
    const auth: Record<string, string> = {
      "請先登入。": "Please sign in.",
      "沒有操作權限。": "You do not have permission for this action.",
      "帳號或密碼不正確。": "Incorrect username or password.",
      "驗證已過期，請重新整理頁面。":
        "Your session verification expired. Refresh the page.",
      "嘗試次數過多，請五分鐘後再試。":
        "Too many attempts. Try again in five minutes.",
      "請輸入帳號及密碼。": "Enter your username and password.",
    };
    return auth[message] || message;
  }
  return message;
}
