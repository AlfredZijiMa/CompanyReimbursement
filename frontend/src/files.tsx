import { useState, useEffect, useRef } from "react";
import { api, upload } from "./api";
import { ticketLabel, Ticket, translator } from "./types";
type Job = {
  id: string;
  file: File;
  status: string;
  error: string;
  controller?: AbortController;
  duplicate?: boolean;
  attachmentId?: number;
  percent?: number;
  cancelFailed?: boolean;
};
export function UploadQueue({
  ticket,
  lang,
  refresh,
  close,
  replaces,
  lineId,
  resume,
  initialFiles,
}: {
  initialFiles: File[];
  ticket: Ticket;
  lang: string;
  refresh: () => Promise<void>;
  close: (receiptId?: number) => void;
  replaces?: number;
  lineId?: string;
  resume?: {
    id: string;
    filename: string;
    line_ids?: string[];
    replaces_id?: number | null;
  };
}) {
  const tr = translator(lang),
    [jobs, setJobs] = useState<Job[]>([]),
    [confirm, setConfirm] = useState(false),
    [error, setError] = useState("");
  const running = useRef(false);
  const [queueError, setQueueError] = useState("");
  const [adding, setAdding] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const removing = useRef(new Set<string>());
  const [cancelling, setCancelling] = useState(false);
  const started = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
    heading.current?.scrollIntoView({ block: "nearest" });
  }, []);

  const update = (id: string, patch: Partial<Job>) =>
    setJobs((old) => old.map((j) => (j.id === id ? { ...j, ...patch } : j)));
  const refreshSafely = async () => {
    setRefreshing(true);
    try {
      await refresh();
      setError("");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setRefreshing(false);
    }
  };
  const run = async (job: Job) => {
    const controller = new AbortController();
    update(job.id, { status: "Uploading", controller, error: "" });
    try {
      const current = await api<Ticket>("/tickets/" + ticket.id);
      const form = new FormData();
      form.append("revision", String(current.revision));
      form.append(
        "line_ids",
        JSON.stringify(resume?.line_ids ?? (lineId ? [lineId] : [])),
      );
      form.append("file", job.file);
      if (resume?.replaces_id || replaces)
        form.append("replaces_id", String(resume?.replaces_id || replaces));
      const r = await upload(
        `/tickets/${ticket.id}/uploads/${job.id}`,
        form,
        controller.signal,
        () => {
          if (!controller.signal.aborted)
            update(job.id, { status: "Checking" });
        },
        (percent) => update(job.id, { percent }),
      );
      if (!controller.signal.aborted)
        update(job.id, {
          status: "Ready",
          duplicate: r.duplicate,
          attachmentId: r.attachment_id,
        });
    } catch (e) {
      if (!controller.signal.aborted)
        update(job.id, { status: "Failed", error: (e as Error).message });
    }
    await refreshSafely();
  };
  const add = async (files: File[]) => {
    if ((replaces || resume) && files.length !== 1) {
      setError(
        lang === "zh" ? "請選擇一個檔案。" : "Choose one file for this action.",
      );
      return;
    }
    setAdding(true);
    setError("");
    try {
      for (const file of Array.from(files)) {
        if (resume && (file.name !== resume.filename || jobs.length))
          throw new Error(
            lang === "zh"
              ? "請重新選擇原檔案；如需其他檔案，請先移除這項上傳。"
              : "Reselect the original file; remove this upload first to choose a different file.",
          );
        const current = await api<Ticket>("/tickets/" + ticket.id);
        const result =
          resume ||
          (await api<{ id: string }>(`/tickets/${ticket.id}/uploads`, {
            revision: current.revision,
            filename: file.name,
            line_ids: lineId ? [lineId] : [],
            replaces_id: replaces,
          }));
        const job = { id: result.id, file, status: "Queued", error: "" };
        setJobs((old) => [...old, job]);
      }
    } catch (e) {
      setQueueError((e as Error).message);
    } finally {
      setAdding(false);
    }
  };
  useEffect(() => {
    if (!started.current) {
      started.current = true;
      void add(initialFiles);
      return;
    }
    if (running.current || cancelling || adding) return;
    const next = jobs.find((j) => j.status === "Queued");
    if (next) {
      running.current = true;
      void run(next).finally(() => {
        running.current = false;
        setJobs((old) => [...old]);
      });
    }
  }, [jobs, cancelling, adding]);
  const unfinished = jobs.some(
    (j) =>
      ["Queued", "Uploading", "Checking", "Removing"].includes(j.status) ||
      j.cancelFailed,
  );

  useEffect(() => {
    if (
      adding ||
      refreshing ||
      cancelling ||
      running.current ||
      error ||
      queueError ||
      !jobs.length
    )
      return;
    if (
      jobs.every(
        (job) =>
          job.status === "Ready" &&
          ticket.attachments.some((a) => a.active && a.id === job.attachmentId),
      )
    ) {
      close(jobs[jobs.length - 1].attachmentId);
    }
  }, [
    jobs,
    ticket.attachments,
    adding,
    refreshing,
    cancelling,
    error,
    queueError,
    close,
  ]);
  const attemptClose = () => {
    if (cancelling || adding || refreshing) return;
    if (unfinished) setConfirm(true);
    else close();
  };
  const remove = async (job: Job) => {
    if (removing.current.has(job.id)) return false;
    removing.current.add(job.id);
    update(job.id, { status: "Removing", error: "" });
    job.controller?.abort();
    try {
      const current = await api<Ticket>("/tickets/" + ticket.id);
      await api(`/tickets/${ticket.id}/uploads/${job.id}/remove`, {
        revision: current.revision,
      });
      setJobs((old) => old.filter((j) => j.id !== job.id));
      await refreshSafely();
      return true;
    } catch (e) {
      update(job.id, {
        status: "Failed",
        cancelFailed: true,
        error: (e as Error).message,
      });
      return false;
    } finally {
      removing.current.delete(job.id);
    }
  };
  return (
    <section className="inline-upload" aria-label={tr("Upload files")}>
      <div className="upload-body">
        <p>
          {tr("Destination")}: {ticketLabel(ticket, tr("New ticket"))}
          {lineId
            ? " · " +
              tr("Expenses") +
              " #" +
              (ticket.lines.findIndex((l) => l.id === lineId) + 1)
            : ""}
        </p>
        {replaces && (
          <p>
            {tr("Replace")} #{replaces}
          </p>
        )}
        {queueError && <p role="alert">{queueError}</p>}
        {error && (
          <div>
            <p role="alert">{error}</p>
            <button onClick={() => void refreshSafely()}>
              {tr("Refresh")}
            </button>
          </div>
        )}
        <h3 ref={heading} tabIndex={-1}>
          {lang === "zh" ? "上傳清單" : "Upload queue"} ({jobs.length})
        </h3>
        {!jobs.length && (
          <p className="hint">
            {lang === "zh" ? "尚未選擇檔案。" : "No files selected."}
          </p>
        )}
        <ul className="file-list" aria-live="polite">
          {jobs.map((j) => (
            <li className="upload-item" key={j.id}>
              <strong>{j.file.name}</strong>
              <span>{tr(j.status)}</span>
              {j.status === "Uploading" && (
                <progress
                  aria-label={j.file.name}
                  max={100}
                  value={j.percent}
                />
              )}
              {j.duplicate && (
                <p>
                  {lang === "zh"
                    ? "相同檔案已存在，沿用原附件。"
                    : "Exact duplicate: existing attachment reused."}
                </p>
              )}
              {j.error && <p role="alert">{j.error}</p>}
              {j.status === "Failed" && !j.cancelFailed && !cancelling && (
                <button onClick={() => update(j.id, { status: "Queued" })}>
                  {tr("Retry")}
                </button>
              )}
              {j.status !== "Ready" && (
                <button
                  disabled={j.status === "Removing" || cancelling}
                  onClick={() => void remove(j)}
                >
                  {tr("Remove")}
                </button>
              )}
            </li>
          ))}
        </ul>
      </div>
      <footer className="upload-footer">
        {confirm ? (
          <div className="notice">
            <p>
              {lang === "zh"
                ? "上傳尚未完成。已完成的附件會保留。"
                : "Uploads are still running. Completed files will remain."}
            </p>
            <button disabled={cancelling} onClick={() => setConfirm(false)}>
              {tr("Keep uploading")}
            </button>
            <button
              disabled={cancelling}
              onClick={async () => {
                setCancelling(true);
                let removed = true;
                for (const j of jobs.filter((x) => x.status !== "Ready")) {
                  if (!(await remove(j))) removed = false;
                }
                setCancelling(false);
                if (removed) close();
              }}
            >
              {tr("Cancel unfinished uploads")}
            </button>
          </div>
        ) : (
          <button disabled={adding || refreshing} onClick={attemptClose}>
            {unfinished ? tr("Cancel unfinished uploads") : tr("Done")}
          </button>
        )}
      </footer>
    </section>
  );
}
