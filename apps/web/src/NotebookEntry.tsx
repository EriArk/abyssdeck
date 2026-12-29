import type { NoteSummary, TaskFields } from "@codex-web/shared";
import { Icon } from "./icons";
import { notebookDueLabel, notebookModifiedAt, type notebookProject } from "./notebookPresentation";

const statusNames = {
  todo: "Открыта",
  doing: "В работе",
  blocked: "Заблокировано",
  done: "Выполнено",
};

type Entry = Pick<NoteSummary, "scope" | "title" | "excerpt" | "updatedAt"> & Partial<TaskFields>;

export function NotebookEntry({
  entry,
  project,
  today,
  taskDay,
  draft = false,
  selected,
  disabled,
  onSelect,
  onComplete,
}: {
  entry: Entry;
  project: ReturnType<typeof notebookProject>;
  today: Date;
  taskDay?: string;
  draft?: boolean;
  selected: boolean;
  disabled: boolean;
  onSelect: () => void;
  onComplete?: () => void;
}) {
  const { title, excerpt, updatedAt, status, priority, dueAt } = entry;
  const done = status === "done";
  const modified = !taskDay || draft ? notebookModifiedAt(updatedAt, today) : "";
  return (
    <div className="notebook-row" data-selected={selected} data-task={!!taskDay}>
      {taskDay && !draft && (
        <button
          type="button"
          className="icon-button task-complete"
          aria-label={`${done ? "Вернуть в работу" : "Завершить"}: ${title}`}
          disabled={disabled || !onComplete}
          onClick={onComplete}
        >
          {done ? <Icon name="check" /> : <span className="task-circle" />}
        </button>
      )}
      <button
        type="button"
        className="notebook-entry"
        aria-current={selected || undefined}
        disabled={disabled}
        onClick={onSelect}
      >
        <span className="notebook-entry-title">
          <b title={title}>{title.trim() || "Без названия"}</b>
          {modified && <time title={new Date(updatedAt).toLocaleString("ru")}>{modified}</time>}
        </span>
        {taskDay ? (
          <span className="task-meta">
            <span data-status={status}>{statusNames[status ?? "todo"]}</span>
            {priority === 2 && <strong>Важно</strong>}
            {dueAt && (
              <time dateTime={dueAt} data-overdue={!done && dueAt < taskDay} title={dueAt}>
                <Icon name="schedule" size={14} />
                {notebookDueLabel(dueAt, taskDay)}
              </time>
            )}
          </span>
        ) : (
          excerpt && <span className="notebook-excerpt">{excerpt}</span>
        )}
        <span className="notebook-entry-project" title={project.label}>
          <span>{project.name}</span>
          {project.detail && <span>{project.detail}</span>}
        </span>
      </button>
    </div>
  );
}
