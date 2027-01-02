import { pageWorkspace } from "./accountStorage.ts";
import type { Session } from "./types";

let csrf = "";
let sessionRevision = 0;
let sessionRotation: Promise<void> | undefined;
let unauthorized = () => {};
export class ApiError extends Error {
  public status: number;
  public code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}
export function configureApi(token: string, onUnauthorized: () => void): void {
  csrf = token;
  sessionRevision++;
  unauthorized = onUnauthorized;
}
type ApiOptions = {
  method?: string;
  body?: unknown;
  key?: string;
  signal?: AbortSignal;
  raw?: Blob;
  timeoutMs?: number;
  fileCapability?: string;
  onRecord?: (value: unknown) => void;
};
export async function api<T>(path: string, options: ApiOptions = {}): Promise<T> {
  const controller = new AbortController();
  const write = !!options.method && options.method !== "GET";
  const slowGptRead =
    !write && /^\/gpt\/(?:status|models|catalog|projects|conversations)(?:[/?]|$)/.test(path);
  const timeout =
    options.timeoutMs ?? (options.raw ? 180000 : write ? 135000 : slowGptRead ? 90000 : 30000);
  let expired = false;
  const abort = () => controller.abort(options.signal?.reason);
  options.signal?.addEventListener("abort", abort, { once: true });
  if (options.signal?.aborted) abort();
  let rejectAbort: () => void = () => {};
  const cancelled = new Promise<never>((_, reject) => {
    rejectAbort = () =>
      reject(controller.signal.reason ?? new DOMException("Aborted", "AbortError"));
    if (controller.signal.aborted) rejectAbort();
    else controller.signal.addEventListener("abort", rejectAbort, { once: true });
  });
  const timer = setTimeout(() => {
    expired = true;
    controller.abort(new DOMException("Request timed out", "TimeoutError"));
  }, timeout);
  try {
    return await Promise.race([
      readWithRecovery<T>(path, { ...options, signal: controller.signal }),
      cancelled,
    ]);
  } catch (error) {
    if (expired)
      throw new ApiError(
        0,
        "REQUEST_TIMEOUT",
        write
          ? "Сервер не подтвердил действие вовремя. Черновик сохранён; проверь состояние перед повтором."
          : "Сервер долго не отвечает. Повторяем подключение.",
      );
    throw error;
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener("abort", abort);
    controller.signal.removeEventListener("abort", rejectAbort);
  }
}
// A short transport hiccup should not turn a read into a user task.
// Mutations, auth and application errors never enter this retry path.
async function readWithRecovery<T>(path: string, options: ApiOptions): Promise<T> {
  const revision = sessionRevision;
  try {
    return await request<T>(path, options);
  } catch (error) {
    if (
      (options.method && options.method !== "GET") ||
      path.startsWith("/auth/") ||
      !(error instanceof ApiError) ||
      ![0, 502, 503, 504].includes(error.status) ||
      !["OFFLINE", "INVALID_RESPONSE", "REQUEST_FAILED", "TRANSPORT_UNAVAILABLE"].includes(
        error.code,
      ) ||
      options.signal?.aborted ||
      revision !== sessionRevision
    )
      throw error;
    await new Promise<void>((resolve, reject) => {
      const abort = () => {
        clearTimeout(timer);
        reject(options.signal?.reason ?? new DOMException("Aborted", "AbortError"));
      };
      const timer = setTimeout(() => {
        options.signal?.removeEventListener("abort", abort);
        resolve();
      }, 800);
      options.signal?.addEventListener("abort", abort, { once: true });
      if (options.signal?.aborted) abort();
    });
    if (options.signal?.aborted || revision !== sessionRevision) throw error;
    return request<T>(path, options);
  }
}
async function request<T>(path: string, options: ApiOptions = {}): Promise<T> {
  if (sessionRotation && path !== "/auth/password") await sessionRotation;
  const requestSession = sessionRevision;
  // A relay can forward an empty POST as a chunked stream. Fastify then needs
  // a media type and a valid payload, even for actions with no parameters.
  const body =
    options.method === "POST" && options.body === undefined && !options.raw ? {} : options.body;
  const headers: Record<string, string> = {};
  if (pageWorkspace && !/^\/auth\/(?:status|login|join|invitation|recover|setup)$/.test(path))
    headers["X-Workspace-Id"] = pageWorkspace;
  if (options.raw) headers["Content-Type"] = "application/octet-stream";
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (options.method && options.method !== "GET") headers["X-CSRF-Token"] = csrf;
  if (options.key) headers["Idempotency-Key"] = options.key;
  if (options.fileCapability) headers["X-File-Capability"] = options.fileCapability;
  let response: Response;
  try {
    response = await fetch(`/api${path}`, {
      method: options.method ?? "GET",
      headers,
      body: options.raw ?? JSON.stringify(body),
      credentials: "same-origin",
      cache: "no-store",
      signal: options.signal,
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    throw new ApiError(0, "OFFLINE", "Нет связи с сервером. Проверь подключение.");
  }
  if (response.status === 401 && sessionRotation && path !== "/auth/password")
    await sessionRotation;
  if (response.status === 401 && path !== "/auth/login" && requestSession === sessionRevision) {
    if (typeof window !== "undefined") window.dispatchEvent(new Event("private-session-ended"));
    unauthorized();
  }
  if (response.ok && (path === "/auth/logout" || path === "/auth/logout-all"))
    if (typeof window !== "undefined") window.dispatchEvent(new Event("private-session-ended"));
  if (
    response.ok &&
    options.onRecord &&
    response.body &&
    response.headers.get("content-type")?.startsWith("application/x-ndjson")
  ) {
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (requestSession !== sessionRevision || options.signal?.aborted) break;
        buffer += decoder.decode(value, { stream: !done });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const line of lines) if (line) options.onRecord(JSON.parse(line));
        if (done) break;
      }
      return undefined as T;
    } finally {
      await reader.cancel().catch(() => {});
    }
  }
  let value: { error?: { code?: string; message?: string } };
  try {
    value = await response.json();
    if (!value || typeof value !== "object") throw new Error("Unexpected response shape");
  } catch {
    throw new ApiError(
      response.status,
      "INVALID_RESPONSE",
      options.method && options.method !== "GET"
        ? response.status >= 500
          ? "Сервер не подтвердил действие. Черновик сохранён. Проверь связь и состояние диалога."
          : "Не удалось прочитать ответ сервера. Обнови страницу; черновик сохранён."
        : "Не удалось получить данные от сервера. Попробуй ещё раз.",
    );
  }
  if (!response.ok) {
    throw new ApiError(
      response.status,
      value.error?.code ?? "REQUEST_FAILED",
      value.error?.message ?? "Не удалось выполнить действие",
    );
  }
  if (requestSession !== sessionRevision && !path.startsWith("/auth/"))
    throw new ApiError(401, "SESSION_CHANGED", "Сессия изменилась. Повтори действие после входа.");
  return value as T;
}
export const messageOf = (error: unknown): string =>
  error instanceof ApiError && error.code === "THREAD_IN_USE"
    ? "Этот чат открыт в другом клиенте Codex. Дождись завершения его работы и закрой приложение, в котором открыт чат, затем проверь доступ ещё раз. Фоновое подключение AbyssDeck к компьютеру оставь включённым. Черновик сохранён."
    : error instanceof Error
      ? error.message
      : "Не удалось выполнить действие";

export async function changePassword(
  currentPassword: string,
  password: string,
  onSession: (session: Session) => void,
) {
  if (sessionRotation) throw new ApiError(409, "PASSWORD_CHANGE_BUSY", "Пароль уже сохраняется");
  let release = () => {};
  sessionRotation = new Promise<void>((resolve) => {
    release = resolve;
  });
  try {
    const session = await api<Session>("/auth/password", {
      method: "POST",
      body: { currentPassword, password },
    });
    onSession(session);
  } finally {
    sessionRotation = undefined;
    release();
  }
}
