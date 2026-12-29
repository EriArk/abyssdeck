import type { ForkSource } from "@codex-web/shared";
import { useRef } from "react";
import { Icon } from "./icons";
import type { Thread } from "./types";
import { useCommandReceipt } from "./useCommandReceipt";
import { useWorkspaceDialog } from "./useWorkspaceDialog";
import "./chatFork.css";

export type ForkSelection = ForkSource & { threadId: string; excerpt: string; time: string };
export function ChatFork({
  source,
  title,
  onClose,
  onOpen,
  blocked,
}: {
  source: ForkSelection;
  title: string;
  onClose: () => void;
  onOpen: (thread: Thread) => void;
  blocked: boolean;
}) {
  const { threadId, projectId, turnId, messageId, excerpt } = source;
  const ref = useRef<HTMLDialogElement>(null);
  useWorkspaceDialog(ref);
  const command = useCommandReceipt<Thread>(
    "codex-fork-" + JSON.stringify([projectId, threadId, turnId, messageId]),
    "/threads/" + encodeURIComponent(threadId) + "/fork",
    { projectId },
    (t) => t?.projectId === projectId && !!t.id && t.id !== threadId,
  );
  const create = async () => {
    const child = await command.submit({ from: { projectId, turnId, messageId } });
    if (child) onOpen(child);
  };
  return (
    <dialog
      ref={ref}
      className="space-dialog workspace-window chat-fork"
      aria-label="Новая ветка"
      onCancel={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }}
    >
      <header className="branch-heading">
        <span aria-hidden="true">
          <Icon name="branch" size={20} />
        </span>
        <h2>{command.reply ? "Ветка создана" : "Ветка отсюда?"}</h2>
        <button type="button" className="icon-button" aria-label="Закрыть" onClick={onClose}>
          <Icon name="close" size={18} />
        </button>
      </header>
      <div className="branch-content">
        <figure className="branch-preview">
          <figcaption>
            <strong>{title}</strong>
            <time>{source.time}</time>
          </figcaption>
          <blockquote>{excerpt}</blockquote>
        </figure>
        <p className="branch-files">
          <Icon name="folder" size={16} />
          Файлы останутся общими
        </p>
        {command.error && (
          <p className="branch-state" role="alert">
            {command.error}
          </p>
        )}
        {command.reply && (
          <p className="branch-state" role="status">
            {command.reply.title}
          </p>
        )}
      </div>
      <footer className="branch-buttons">
        <button type="button" className="secondary" onClick={onClose}>
          {command.pending || command.busy ? "Позже" : "Отмена"}
        </button>
        {command.reply ? (
          <button
            type="button"
            className="primary"
            onClick={() => {
              if (command.reply) {
                command.clear();
                onOpen(command.reply);
              }
            }}
          >
            Открыть ветку
          </button>
        ) : command.pending ? (
          <button type="button" className="primary" disabled={command.busy} onClick={command.check}>
            Проверить
          </button>
        ) : (
          <button
            type="button"
            className="primary"
            disabled={blocked || command.busy}
            onClick={() => void create()}
          >
            {command.busy ? "Создаём…" : "Создать ветку"}
          </button>
        )}
      </footer>
    </dialog>
  );
}
