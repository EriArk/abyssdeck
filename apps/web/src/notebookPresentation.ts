import type { NotebookScope, NotebookTarget, TaskProject } from "@codex-web/shared";

export const notebookKey = (scope: NotebookScope) =>
  scope ? `${scope.client}:${scope.projectId}` : "global";

// A renamed target keeps its identity. Two messages in one thread can share both id and title.
export const notebookLinkKey = (target: NotebookTarget) =>
  JSON.stringify([
    target.client,
    target.kind,
    target.id,
    target.projectId,
    target.threadId,
    target.turnId,
    target.messageId,
  ]);

export function notebookProject(scope: NotebookScope, projects: ReadonlyMap<string, TaskProject>) {
  if (!scope) return { name: "Без проекта", detail: "", label: "Без проекта" };
  const project = projects.get(notebookKey(scope));
  const availability = project?.availability;
  const suffix =
    availability === "missing" ? " · Недоступен" : availability === "archived" ? " · Архив" : "";
  const name = project?.scope.name ?? scope.name;
  const detail = (scope.client === "gpt" ? "GPT" : "Codex") + suffix;
  return { name, detail, label: `${name} · ${detail}` };
}

const time = new Intl.DateTimeFormat("ru", { hour: "2-digit", minute: "2-digit" });
const shortDate = new Intl.DateTimeFormat("ru", { day: "numeric", month: "short" });
const fullDate = new Intl.DateTimeFormat("ru", { dateStyle: "short" });

export function notebookModifiedAt(timestamp: number, today: Date) {
  const date = new Date(timestamp);
  if (!Number.isFinite(date.getTime())) return "";
  if (date.toDateString() === today.toDateString()) return time.format(date);
  return (date.getFullYear() === today.getFullYear() ? shortDate : fullDate).format(date);
}

// Deadlines are calendar days in the user's local task filter, never UTC instants.
export function notebookDueLabel(due: string, day: string) {
  if (due === day) return "Сегодня";
  const [year, month, date] = due.split("-");
  return `${date}.${month}.${year}`;
}
