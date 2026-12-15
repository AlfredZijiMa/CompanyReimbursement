let csrf = "";
import { localizeError } from "./errors";
import { newId } from "./id";
function invalidResponse() {
  return new Error(
    "Invalid server response. Please try again. / 伺服器回應無效，請重試。",
  );
}
async function readResponse(response: Response) {
  const result = await response.json().catch(() => null);
  if (!response.ok) {
    const message = result?.error?.message;
    throw new Error(
      typeof message === "string" && message
        ? localizeError(message)
        : `Request failed (${response.status}). Please try again. / 請求失敗，請重試。`,
    );
  }
  if (!result || typeof result !== "object" || Array.isArray(result))
    throw invalidResponse();
  return result;
}
export async function token() {
  if (!csrf) {
    const r = await fetch("/api/v1/auth/csrf");
    const result = await readResponse(r);
    if (typeof result.token !== "string" || !result.token)
      throw invalidResponse();
    csrf = result.token;
  }
  return csrf;
}
export async function api<T>(
  path: string,
  data?: unknown,
  key?: string,
  keepalive = false,
): Promise<T> {
  const response = await fetch("/api/v1" + path, {
    method: data === undefined ? "GET" : "POST",
    keepalive,
    headers: {
      ...(data instanceof FormData
        ? {}
        : { "Content-Type": "application/json" }),
      ...(data === undefined
        ? {}
        : {
            "X-CSRF-Token": await token(),
            "Idempotency-Key": key || newId(),
          }),
    },
    body:
      data instanceof FormData
        ? data
        : data === undefined
          ? undefined
          : JSON.stringify(data),
  });
  const result = await readResponse(response);
  if (
    data !== undefined &&
    path.startsWith("/tickets/") &&
    !path.endsWith("/trip-preview")
  )
    window.dispatchEvent(new Event("ticket-updated"));
  if (["/auth/logout", "/auth/logout-all", "/auth/password"].includes(path))
    csrf = "";
  if (typeof result.token === "string" && result.token) csrf = result.token;
  return result;
}
export async function upload(
  path: string,
  data: FormData,
  signal: AbortSignal,
  checking: () => void,
  progress?: (percent: number) => void,
): Promise<{ duplicate: boolean; attachment_id: number }> {
  const csrfToken = await token();
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/v1" + path);
    xhr.setRequestHeader("X-CSRF-Token", csrfToken);
    const abort = () => xhr.abort();
    signal.addEventListener("abort", abort, { once: true });
    xhr.upload.onload = checking;
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && e.total)
        progress?.(Math.round((100 * e.loaded) / e.total));
    };
    xhr.onloadend = () => signal.removeEventListener("abort", abort);
    xhr.onerror = () =>
      reject(new Error("Upload connection failed / 上傳連線失敗"));
    xhr.onabort = () => reject(new Error("Upload cancelled / 已取消上傳"));
    xhr.onload = () => {
      try {
        const result = JSON.parse(xhr.responseText);
        if (xhr.status < 200 || xhr.status >= 300)
          reject(
            new Error(localizeError(result.error?.message || "Upload failed")),
          );
        else resolve(result);
      } catch {
        reject(new Error("Invalid upload response / 上傳回應無效"));
      }
    };
    if (signal.aborted) {
      reject(new Error("Upload cancelled"));
      return;
    }
    xhr.send(data);
  });
}
