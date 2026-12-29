import { questionReplyDisplay } from "@codex-web/shared";
import { useCallback, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { AutoTextarea } from "./AutoTextarea";
import { workspaceMediaUrl } from "./accountStorage.ts";
import { ApiError, api, messageOf } from "./api";
import { Icon } from "./icons";
import type { Attachment } from "./types";
import "./queue.css";

interface QueuedMessage {
  id: string;
  text: string;
  revision: string;
  state: string;
  attachments: Attachment[];
  otherInputs: number;
}
interface QueueState {
  available: boolean;
  items: QueuedMessage[];
  canSteer: boolean;
  orderRevision?: string;
  message?: string;
}
type QueueAction = "send" | "change" | "reorder";
export function useMessageQueue(threadId: string) {
  const [state, setState] = useState<QueueState>({ available: false, items: [], canSteer: false });
  const [error, setError] = useState(""),
    [loadError, setLoadError] = useState(""),
    [operation, setOperation] = useState<QueueAction>();
  const readFailures = useRef(0);
  const reads = useRef(new Set<AbortController>());
  // An old action can finish even after leaving a chat and coming back to it.
  const scope = useMemo(() => ({ threadId }), [threadId]);
  const current = useRef<typeof scope | null>(scope);
  const request = useRef(0),
    pending = useRef<{ signature: string; id: string; expectedTurnId?: string | null } | undefined>(
      undefined,
    );
  const busyRef = useRef<QueueAction | undefined>(undefined);
  const refresh = useCallback(async () => {
    if (!threadId || current.current !== scope) return;
    const seq = ++request.current;
    const controller = new AbortController();
    reads.current.add(controller);
    try {
      const value = await api<QueueState>(`/threads/${threadId}/queue`, {
        signal: controller.signal,
      });
      if (current.current === scope && seq === request.current) {
        setState(value);
        readFailures.current = 0;
        setLoadError("");
      }
      return value;
    } catch (e) {
      if (controller.signal.aborted) throw e;
      if (current.current === scope && seq === request.current) {
        if (e instanceof ApiError && e.code === "MACHINE_RELEASED") {
          readFailures.current = 0;
          setLoadError("");
        } else if (++readFailures.current >= 3) {
          setLoadError("Не удалось обновить очередь. Повторяем подключение.");
        }
      }
      throw e;
    } finally {
      reads.current.delete(controller);
    }
  }, [threadId, scope]);
  useLayoutEffect(() => {
    current.current = scope;
    setState({ available: false, items: [], canSteer: false });
    setError("");
    setLoadError("");
    readFailures.current = 0;
    setOperation(undefined);
    busyRef.current = undefined;
    let disposed = false,
      checking = false;
    const check = () => {
      if (
        disposed ||
        checking ||
        busyRef.current === "reorder" ||
        document.visibilityState !== "visible"
      )
        return;
      checking = true;
      void refresh()
        .catch(() => {})
        .finally(() => {
          checking = false;
        });
    };
    const abortReads = () => {
      for (const controller of reads.current) controller.abort();
    };
    window.addEventListener("pagehide", abortReads);
    check();
    const timer = setInterval(check, 2500);
    const change = (e: Event) => {
      if ((e as CustomEvent<string>).detail === threadId) check();
    };
    window.addEventListener("codex-queue-changed", change);
    document.addEventListener("visibilitychange", check);
    return () => {
      current.current = null;
      disposed = true;
      request.current++;
      abortReads();
      window.removeEventListener("pagehide", abortReads);
      clearInterval(timer);
      window.removeEventListener("codex-queue-changed", change);
      document.removeEventListener("visibilitychange", check);
    };
  }, [scope, threadId, refresh]);
  const action = async (fn: () => Promise<unknown>, kind: QueueAction = "change") => {
    if (!threadId || busyRef.current || current.current !== scope) return false;
    busyRef.current = kind;
    if (kind === "reorder") ++request.current;
    setOperation(kind);
    setError("");
    try {
      await fn();
      return true;
    } catch (e) {
      if (kind === "send" && e instanceof ApiError && e.code === "MACHINE_RELEASED") throw e;
      if (current.current === scope) {
        const uncertainOrder =
          kind === "reorder" &&
          e instanceof ApiError &&
          [
            "CODEX_DISCONNECTED",
            "CODEX_CLOSED",
            "CODEX_WRITE_FAILED",
            "CODEX_REQUEST_TIMEOUT",
            "INVALID_CODEX_RESPONSE",
            "REQUEST_TIMEOUT",
            "COMMAND_OUTCOME_UNKNOWN",
            "INVALID_RESPONSE",
            "OFFLINE",
          ].includes(e.code);
        setError(
          uncertainOrder
            ? "Изменение порядка не подтверждено. Проверь очередь."
            : kind === "reorder" && e instanceof ApiError && e.code === "CODEX_RPC_ERROR"
              ? "Codex отклонил изменение порядка. Проверь очередь."
              : messageOf(e),
        );
      }
      return false;
    } finally {
      if (current.current === scope) {
        // Never couple send acknowledgement to a read. A reorder, however, must
        // get the native order back before enabling another move, even on error.
        const read = refresh().catch(() => {
          if (kind === "reorder" && current.current === scope) {
            setState((old) => ({ ...old, orderRevision: undefined }));
            setLoadError("Не удалось проверить порядок. Обновляем очередь.");
          }
        });
        if (kind === "reorder") await read;
        if (current.current === scope) {
          busyRef.current = undefined;
          setOperation(undefined);
        }
      }
    }
  };
  const add = (text: string, attachments: string[]) =>
    action(async () => {
      const signature = JSON.stringify({ threadId, text, attachments });
      if (pending.current?.signature !== signature)
        pending.current = { signature, id: crypto.randomUUID() };
      const attempt = pending.current;
      const accepted = await api<QueuedMessage>(`/threads/${threadId}/queue`, {
        method: "POST",
        body: { text, attachments, clientId: attempt.id },
      });
      if (current.current === scope) {
        ++request.current; // Discard reads started before this acknowledgement.
        setState((old) => {
          // Native may already have reported this entry at its actual position
          // or consumed it. An add ACK must not move it behind local receipts.
          const items = old.items.filter(
            (item) =>
              item.state !== "enqueue_pending" || item.id !== attempt.id || item.id === accepted.id,
          );
          const index = items.findIndex((item) => item.id === accepted.id);
          if (index < 0) {
            const end = items.findIndex((item) => item.state !== "queued");
            items.splice(end < 0 ? items.length : end, 0, accepted);
          } else if (items[index]?.state === "enqueue_pending") items[index] = accepted;
          return { ...old, available: true, orderRevision: undefined, items };
        });
      }
      if (pending.current === attempt) pending.current = undefined;
    }, "send");
  const reorder = (item: QueuedMessage, offset: -1 | 1) => {
    const { orderRevision, items } = state;
    const queuedSubmissionIds = items.filter((q) => q.state === "queued").map((q) => q.id);
    const index = queuedSubmissionIds.indexOf(item.id);
    if (
      !orderRevision ||
      item.state !== "queued" ||
      index < 0 ||
      !queuedSubmissionIds[index + offset]
    )
      return Promise.resolve(false);
    queuedSubmissionIds.splice(index, 1);
    queuedSubmissionIds.splice(index + offset, 0, item.id);
    return action(
      () =>
        api(`/threads/${threadId}/queue/reorder`, {
          method: "POST",
          key: crypto.randomUUID(),
          body: { orderRevision, queuedSubmissionIds },
        }),
      "reorder",
    );
  };
  const change = (
    item: QueuedMessage,
    kind: "edit" | "delete" | "steer" | "restore",
    text?: string,
    expectedTurnId?: string,
  ) =>
    action(() =>
      api(`/threads/${threadId}/queue/${encodeURIComponent(item.id)}`, {
        method: "POST",
        key: crypto.randomUUID(),
        body: { revision: item.revision, action: kind, text, expectedTurnId },
      }),
    );
  const reply = (text: string, expectedTurnId: string | null) =>
    action(async () => {
      const signature = JSON.stringify({ kind: "question-reply", threadId, text });
      if (pending.current?.signature !== signature)
        pending.current = { signature, id: crypto.randomUUID(), expectedTurnId };
      const attempt = pending.current;
      await api(`/threads/${threadId}/question-reply`, {
        method: "POST",
        body: {
          text,
          expectedTurnId: attempt.expectedTurnId ?? null,
          clientId: attempt.id,
        },
      });
      if (pending.current === attempt) pending.current = undefined;
    }, "send");
  return {
    state,
    error: error || loadError,
    busy: !!operation,
    operation,
    add,
    reply,
    change,
    reorder,
  };
}
type Queue = ReturnType<typeof useMessageQueue>;

function QueueText({ text }: { text: string }) {
  const preview = useRef<HTMLParagraphElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [clipped, setClipped] = useState(false);
  useLayoutEffect(() => {
    const el = preview.current;
    if (!el || expanded) return;
    const measure = () => {
      if (el.clientWidth) setClipped(el.scrollHeight > el.clientHeight + 1);
    };
    // The disclosure button changes the measured width. Resize on the next
    // frame to avoid a second layout during the observer's own delivery.
    let frame = 0;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    });
    measure();
    observer.observe(el);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [expanded]);
  const label = expanded ? "Свернуть текст" : "Показать сообщение целиком";
  return (
    <div className="queue-preview">
      <p className="queue-text" data-expanded={expanded} ref={preview}>
        {questionReplyDisplay(text) || "Вложения"}
      </p>
      {clipped && (
        <button
          type="button"
          className="icon-button queue-expand"
          onClick={() => setExpanded(!expanded)}
          aria-label={label}
          title={label}
          aria-expanded={expanded}
        >
          <Icon name="chevron" size={16} />
        </button>
      )}
    </div>
  );
}

function QueueEditor({
  item,
  stale,
  queue,
  close,
}: {
  item: QueuedMessage;
  stale: boolean;
  queue: Queue;
  close: () => void;
}) {
  const [text, setText] = useState(item.text);
  const field = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    field.current?.focus();
  }, []);
  const disabled = queue.busy || stale || !text.trim();
  return (
    <form
      className="queue-editor"
      onSubmit={(e) => {
        e.preventDefault();
        if (!disabled)
          void queue.change(item, "edit", text).then((ok) => {
            if (ok) close();
          });
      }}
    >
      <AutoTextarea
        ref={field}
        aria-label="Изменить сообщение в очереди"
        value={text}
        readOnly={queue.busy}
        onChange={(e) => setText(e.target.value)}
        maxLength={32000}
      />
      {stale && (
        <p className="composer-error" role="alert">
          Сообщение изменилось или покинуло очередь. Скопируй правку перед закрытием.
        </p>
      )}
      <div className="queue-actions">
        <button type="button" className="text-button" onClick={close} disabled={queue.busy}>
          Отмена
        </button>
        <button type="submit" className="text-button queue-save" disabled={disabled}>
          Сохранить
        </button>
      </div>
    </form>
  );
}

function QueueRow({
  queue,
  item,
  position,
  count,
  turnId,
  edit,
}: {
  queue: Queue;
  item: QueuedMessage;
  position: number;
  count: number;
  turnId: string | null;
  edit?: () => void;
}) {
  const queued = item.state === "queued";
  const accepted = item.state === "steered" || item.state === "accepted";
  const uncertain = item.state === "unknown" || item.state === "enqueue_unknown";
  const blocked = queue.busy || (!queued && !uncertain);
  const move = useRef<{ button: HTMLButtonElement; keyboard: boolean } | null>(null);
  const [announcement, setAnnouncement] = useState("");
  useLayoutEffect(() => {
    if (queue.busy || !move.current) return;
    const { button, keyboard } = move.current;
    move.current = null;
    if (!queued || !button.isConnected || !queue.state.orderRevision) return;
    const target = button.disabled
      ? button.parentElement?.querySelector<HTMLButtonElement>("button:enabled")
      : button;
    if (!target?.getClientRects().length) return;
    setAnnouncement(`Позиция ${position} из ${count}`);
    if (document.activeElement !== document.body && document.activeElement !== button) return;
    // Only scroll the queue. Moving one row must not move the chat or the page.
    const row = target.closest(".queue-item");
    const list = target.closest(".queue-scroll");
    if (row && list) {
      const bounds = list.getBoundingClientRect();
      const visible = (row.clientHeight > list.clientHeight ? target : row).getBoundingClientRect();
      if (visible.top < bounds.top) list.scrollTop += visible.top - bounds.top;
      else if (visible.bottom > bounds.bottom) list.scrollTop += visible.bottom - bounds.bottom;
    }
    if (keyboard) target.focus({ preventScroll: true });
  }, [queue.busy, queue.state.orderRevision, position, count, queued]);
  const steerTitle = !turnId
    ? "Нет активного хода"
    : queue.state.canSteer
      ? "Направить текущую работу"
      : "Текущий ход открыт в другом клиенте";
  return (
    <>
      <div className="queue-copy">
        {queued && (
          <span className="queue-position" aria-hidden="true">
            {position}
          </span>
        )}
        <div className="queue-content">
          <QueueText key={item.revision} text={item.text} />
          {!!item.attachments.length && (
            <div className="queue-files">
              {item.attachments.map((file) => (
                <span key={file.id}>
                  {file.image ? (
                    <img src={workspaceMediaUrl(file.previewUrl)} alt="" />
                  ) : (
                    <Icon name="file" size={15} />
                  )}
                  {file.name}
                </span>
              ))}
            </div>
          )}
          {!!item.otherInputs && (
            <small className="queue-extra">Ещё вложений — {item.otherInputs}</small>
          )}
          {uncertain && (
            <p className="composer-error">
              Доставка не подтверждена. Проверь последний ответ, прежде чем вернуть сообщение в
              очередь.
            </p>
          )}
        </div>
      </div>
      {accepted ? (
        <span className="queue-receipt" role="status">
          <Icon name="check" size={16} />
          {item.state === "steered" ? "Передано текущему ходу" : "Принято Codex"}
        </span>
      ) : (
        <div className="queue-actions">
          {queued && !!queue.state.orderRevision && count > 1 && (
            <div className="queue-move">
              {([-1, 1] as const).map((offset) => {
                const up = offset === -1;
                const label = up ? "Переместить выше" : "Переместить ниже";
                return (
                  <button
                    key={offset}
                    type="button"
                    className="icon-button"
                    title={label}
                    aria-label={label}
                    disabled={queue.busy || (up ? position === 1 : position === count)}
                    onClick={(e) => {
                      move.current = { button: e.currentTarget, keyboard: e.detail === 0 };
                      setAnnouncement("");
                      void queue.reorder(item, offset);
                    }}
                  >
                    <Icon name={up ? "arrow-up" : "arrow-down"} size={18} />
                  </button>
                );
              })}
              <span className="queue-announcement" role="status">
                {announcement}
              </span>
            </div>
          )}
          {queued ? (
            <button
              type="button"
              className="text-button steer-button"
              disabled={queue.busy || !turnId || !queue.state.canSteer}
              title={steerTitle}
              onClick={() => void queue.change(item, "steer", undefined, turnId ?? undefined)}
            >
              <Icon name="compass" size={16} /> Steer
            </button>
          ) : (
            <button
              type="button"
              className="text-button queue-restore"
              disabled={blocked}
              onClick={() => void queue.change(item, "restore")}
            >
              {uncertain ? "Вернуть в очередь" : "Передаём…"}
            </button>
          )}
          <div className="queue-tools">
            <button
              type="button"
              className="icon-button"
              disabled={blocked || !edit}
              onClick={edit}
              title="Изменить сообщение"
              aria-label="Изменить сообщение"
            >
              <Icon name="edit" size={18} />
            </button>
            <button
              type="button"
              className="icon-button queue-delete"
              disabled={blocked}
              onClick={() => void queue.change(item, "delete")}
              title="Удалить сообщение из очереди"
              aria-label="Удалить сообщение из очереди"
            >
              <Icon name="trash" size={18} />
            </button>
          </div>
        </div>
      )}
    </>
  );
}

export function MessageQueue({ queue, turnId }: { queue: Queue; turnId: string | null }) {
  const region = useId();
  const [editing, setEditing] = useState<QueuedMessage>();
  const [collapsed, setCollapsed] = useState(false);
  const { items } = queue.state;
  if (!items.length && !queue.error && !editing) return null;
  const positions = new Map(
    items.filter((v) => v.state === "queued").map((v, index) => [v.id, index + 1]),
  );
  const current = editing && items.find((v) => v.id === editing.id);
  // Keep an open edit mounted even if Codex consumes the original during a read.
  const visible = editing && !current ? [...items, editing] : items;
  const hint =
    queue.operation === "reorder"
      ? "Меняем порядок…"
      : items.some((v) => v.state === "unknown" || v.state === "enqueue_unknown")
        ? "Проверь доставку"
        : turnId && positions.size
          ? "После ответа"
          : "";
  return (
    <section className="message-queue" aria-label="Очередь сообщений">
      {!!visible.length && (
        <button
          type="button"
          className="queue-heading"
          aria-controls={region}
          aria-expanded={!collapsed}
          onClick={() => setCollapsed(!collapsed)}
        >
          <Icon name="layers" size={17} />
          <span>{positions.size ? "Очередь" : "Сообщения"}</span>
          <b>{positions.size || visible.length}</b>
          <small>{hint}</small>
          <Icon name="chevron" size={16} />
        </button>
      )}
      {queue.error && (
        <div className="composer-error" role="alert">
          {queue.error}
        </div>
      )}
      <div className="queue-scroll" id={region} hidden={collapsed}>
        {visible.map((item) => (
          <article
            key={item.id}
            className="queue-item"
            data-queue-id={item.id}
            aria-label={
              positions.has(item.id)
                ? `Позиция ${positions.get(item.id)} из ${positions.size}`
                : undefined
            }
          >
            {editing?.id === item.id ? (
              <QueueEditor
                item={editing}
                stale={
                  !current ||
                  current.revision !== editing.revision ||
                  current.state !== editing.state
                }
                close={() => setEditing(undefined)}
                queue={queue}
              />
            ) : (
              <QueueRow
                item={item}
                queue={queue}
                position={positions.get(item.id) ?? 0}
                count={positions.size}
                turnId={turnId}
                edit={editing ? undefined : () => setEditing(item)}
              />
            )}
          </article>
        ))}
      </div>
    </section>
  );
}
