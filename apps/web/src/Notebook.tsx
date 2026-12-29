import type {
  NotebookLink,
  NotebookPin,
  NotebookScope,
  NotebookTarget,
  NoteCapture,
  NoteRecord,
  NoteSource,
  NoteSummary,
  NotesPage,
  NoteWrite,
  SharedItem,
  SharedItemKind,
  SharedProject,
  TaskFields,
  TaskProjectsPage,
} from "@codex-web/shared";
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { AutoTextarea } from "./AutoTextarea";
import { accountLocalStorage as localStorage, pageWorkspace } from "./accountStorage.ts";
import { ApiError, api, messageOf } from "./api";
import { CaptureNote } from "./CaptureNote";
import { CollapsibleCode } from "./CollapsibleCode";
import { CopyButton } from "./CopyButton";
import { Icon } from "./icons";
import { MarkdownTable } from "./MarkdownTable";
import { NotebookEntry } from "./NotebookEntry";
import { notebookKey, notebookLinkKey, notebookProject } from "./notebookPresentation";
import { PanelDivider } from "./PanelDivider";
import { PinnedList } from "./PinnedList";
import { ProjectCorePanel } from "./ProjectCore";
import { ProjectWorkPanel } from "./ProjectWork";
import { sharedMutation } from "./sharedRequests";
import { useSharedResource } from "./sharedResources";
import { openSharedProjects } from "./TeamProjectsHost";
import { useWorkspaceDialog } from "./useWorkspaceDialog";
import { useWorkspaceAudience, WorkspaceAudience } from "./WorkspaceAudience";
import { WorkspaceProjectFilter } from "./WorkspaceProjectFilter";
import "./notebook.css";
import "./notebook-surface.css";
export type NotebookRequest = {
  scope: NotebookScope;
  target?: NotebookTarget;
  mode?: "notes" | "tasks" | "core" | "plans" | "reports" | "reviews" | "scheduled";
  itemId?: string;
  allProjects?: boolean;
  capture?: NoteCapture;
  personal?: boolean;
};
export type WorkspaceDestination = { target: NotebookLink; version: number };
export { notebookKey };
export function cleanTarget(t: NotebookTarget): NotebookTarget {
  const { client, kind, id, title, projectId, threadId, turnId, messageId } = t;
  return { client, kind, id, title, projectId, threadId, turnId, messageId };
}
type Draft = NoteWrite &
  Partial<TaskFields> & {
    source?: NoteSource;
    id: string;
    changedAt: number;
    createdAt?: number;
    savedAt?: number;
  };

// The keyboard can shrink the document after the browser has already scrolled to the field.
// Only move this pane on shrink. Typing, a user scroll or restoring a parked window must not jump.
function watchNotebookDocument(pane: HTMLDivElement | null) {
  if (!pane) return;
  let height = pane.clientHeight;
  const observer = new ResizeObserver(() => {
    const previous = height;
    height = pane.clientHeight;
    const field = document.activeElement;
    if (
      !height ||
      height >= previous ||
      document.documentElement.dataset.keyboard !== "true" ||
      !field?.matches("input, textarea, select") ||
      !pane.contains(field)
    )
      return;
    const view = pane.getBoundingClientRect();
    const box = field.getBoundingClientRect();
    if (box.top < view.top) pane.scrollTop += box.top - view.top - 4;
    else if (box.bottom > view.bottom) pane.scrollTop += box.bottom - view.bottom + 4;
  });
  observer.observe(pane);
  return () => observer.disconnect();
}

const drafts = (prefix: string): Draft[] => {
  const rows: Draft[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (!key?.startsWith(prefix)) continue;
    try {
      const d = JSON.parse(localStorage.getItem(key) ?? "");
      if (
        typeof d.id === "string" &&
        typeof d.title === "string" &&
        typeof d.body === "string" &&
        Array.isArray(d.links) &&
        Number.isInteger(d.revision)
      )
        rows.push(d);
    } catch {}
  }
  return rows.sort((a, b) => b.changedAt - a.changedAt);
};
const ScheduledPanel = lazy(() => import("./ScheduledPanel"));
const WorkReviewPanel = lazy(() => import("./WorkReview"));
const SharedPanel = lazy(() => import("./TeamProjectsPanel"));
type NotebookProps = {
  request: NotebookRequest | undefined;
  onClose: () => void;
  onOpen: (target: NotebookLink) => void;
  onRequest: (request: NotebookRequest) => void;
};
type ProjectNotebookProps = NotebookProps & {
  request: NotebookRequest & { scope: NonNullable<NotebookScope> };
};
function shouldCheckProject(props: NotebookProps): props is ProjectNotebookProps {
  const r = props.request;
  return (
    !!pageWorkspace &&
    r?.scope?.client === "codex" &&
    !r.personal &&
    !r.allProjects &&
    !r.itemId &&
    !r.capture &&
    !r.target &&
    r.mode !== "scheduled"
  );
}
export function NotebookPanel(props: NotebookProps) {
  return shouldCheckProject(props) ? (
    <SharedNotebookEntry
      key={`${props.request.scope.projectId}:${props.request.mode}`}
      {...props}
    />
  ) : (
    <PersonalNotebookPanel {...props} />
  );
}
function SharedNotebookEntry(props: ProjectNotebookProps) {
  const scope = props.request.scope,
    [revision, setRevision] = useState(0);
  const association = useSharedResource<{ project: SharedProject | null }>(
    `/team/project-association?personalProjectId=${encodeURIComponent(scope.projectId)}`,
    revision,
  );
  if (association.value?.project?.visibility === "shared") {
    const mode = props.request.mode ?? "notes",
      kind: SharedItemKind =
        mode === "notes"
          ? "note"
          : mode === "tasks"
            ? "task"
            : mode === "plans"
              ? "plan"
              : mode === "reports"
                ? "report"
                : mode === "reviews"
                  ? "review"
                  : "core";
    return (
      <Suspense fallback={<p role="status">Открываем общие материалы…</p>}>
        <SharedPanel
          target={{ projectId: association.value.project.id, scope, kind }}
          onClose={props.onClose}
          onPersonal={() => props.onRequest({ ...props.request, personal: true })}
        />
      </Suspense>
    );
  }
  if (association.value) return <PersonalNotebookPanel {...props} />;
  return (
    <SharedNotebookLoading
      error={association.error}
      onClose={props.onClose}
      onRetry={() => setRevision((v) => v + 1)}
    />
  );
}
function SharedNotebookLoading({
  error,
  onClose,
  onRetry,
}: {
  error?: string;
  onClose: () => void;
  onRetry: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useWorkspaceDialog(dialog);
  return (
    <dialog
      className="notebook-dialog workspace-window"
      ref={dialog}
      tabIndex={-1}
      aria-label="Материалы проекта"
      onCancel={onClose}
    >
      <header className="notebook-heading">
        <strong>Материалы проекта</strong>
        <button
          type="button"
          className="icon-button"
          aria-label="Закрыть материалы"
          onClick={onClose}
        >
          <Icon name="close" />
        </button>
      </header>
      <div className="shared-scroll">
        <p role={error ? "alert" : "status"}>{error ?? "Проверяем доступ к материалам проекта…"}</p>
        {error && (
          <button type="button" className="secondary" onClick={onRetry}>
            Повторить
          </button>
        )}
      </div>
    </dialog>
  );
}
function PersonalNotebookPanel(props: NotebookProps) {
  if (props.request?.mode === "scheduled")
    return (
      <Suspense fallback={<p role="status">Открываем расписания…</p>}>
        <ScheduledPanel onClose={props.onClose} onOpen={props.onOpen} onRequest={props.onRequest} />
      </Suspense>
    );
  if (props.request?.mode === "reviews")
    return (
      <Suspense fallback={<p role="status">Открываем приёмку…</p>}>
        <WorkReviewPanel
          key={
            props.request.scope?.client +
            ":" +
            props.request.scope?.projectId +
            ":" +
            props.request.itemId
          }
          request={props.request}
          onClose={props.onClose}
          onOpen={props.onOpen}
        />
      </Suspense>
    );
  if (props.request?.mode === "plans" || props.request?.mode === "reports")
    return <ProjectWorkPanel key={props.request.mode} {...props} request={props.request} />;
  return props.request?.mode === "core" && props.request.scope ? (
    <ProjectCorePanel
      key={`${props.request.scope.client}:${props.request.scope.projectId}`}
      request={props.request}
      onClose={props.onClose}
    />
  ) : props.request?.capture ? (
    <CaptureNote capture={props.request.capture} onClose={props.onClose} />
  ) : (
    // A slow task listing must never expose note rows with completion controls.
    <NotebookEditor key={props.request?.mode === "tasks" ? "tasks" : "notes"} {...props} />
  );
}
function NotebookEditor({ request, onClose, onOpen, onRequest }: NotebookProps) {
  const isTask = request?.mode === "tasks",
    base = `/workspace/${isTask ? "tasks" : "notes"}`,
    prefix = isTask ? "workspace-task-draft:" : "workspace-note-draft:";
  const labels = {
    title: isTask ? "Задачи" : "Заметки и ссылки",
    item: isTask ? "задача" : "заметка",
    back: isTask ? "К списку задач" : "К списку заметок",
    pin: isTask ? "Закрепить задачу" : "Закрепить заметку",
    remove: isTask ? "Удалить задачу" : "Удалить заметку",
    name: isTask ? "Название задачи" : "Название заметки",
  };
  const [filter, setFilter] = useState("open");
  const today = new Date(),
    day = [
      today.getFullYear(),
      String(today.getMonth() + 1).padStart(2, "0"),
      String(today.getDate()).padStart(2, "0"),
    ].join("-");
  const taskQuery = isTask ? `&filter=${filter}&today=${day}` : "";
  const payload = (d: NoteWrite & Partial<TaskFields>): NoteWrite & Partial<TaskFields> => ({
    scope: d.scope,
    title: d.title,
    body: d.body,
    links: d.links.map(cleanTarget),
    revision: d.revision,
    ...(isTask
      ? { status: d.status ?? "todo", priority: d.priority ?? 1, dueAt: d.dueAt ?? null }
      : {}),
  });
  const dialog = useRef<HTMLDialogElement>(null),
    [scope, setScope] = useState("all"),
    [query, setQuery] = useState(""),
    [projects, setProjects] = useState<TaskProjectsPage>({ items: [], nextOffset: null }),
    [page, setPage] = useState<{
      items: (NoteSummary & Partial<TaskFields>)[];
      nextOffset: number | null;
    }>({ items: [], nextOffset: null }),
    [pins, setPins] = useState<{ items: NotebookPin[]; nextOffset: number | null }>({
      items: [],
      nextOffset: null,
    }),
    [local, setLocal] = useState<Draft[]>([]),
    [edit, setEdit] = useState<Draft | null>(null),
    [dirty, setDirty] = useState(false),
    [preview, setPreview] = useState(false),
    [error, setError] = useState(""),
    [storageError, setStorageError] = useState(""),
    [busy, setBusy] = useState(false),
    [loading, setLoading] = useState(false),
    [revision, setRevision] = useState(0),
    [conflict, setConflict] = useState<NoteRecord | null>(null),
    [deleted, setDeleted] = useState(false),
    [confirmDelete, setConfirmDelete] = useState(false),
    [status, setStatus] = useState("");
  const recovery = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLElement>(null);
  useWorkspaceDialog(dialog, !!request, isTask ? "tasks" : "notes");
  const audience = useWorkspaceAudience(
    edit?.scope ?? null,
    edit?.id ?? "notebook-none",
    !!edit?.revision || !!edit?.source || !!request?.personal,
  );
  useEffect(() => {
    if (conflict || deleted) recovery.current?.scrollIntoView({ block: "nearest" });
  }, [conflict, deleted]);
  const generation = useRef(0),
    active = useRef(false);
  active.current = !!request;
  const refreshDrafts = useCallback(() => {
    try {
      setLocal(drafts(prefix));
    } catch {
      setStorageError("Не удалось прочитать черновики на этом устройстве.");
    }
  }, [prefix]);
  const keep = (d: Draft) => {
    setEdit(d);
    setDirty(true);
    setStatus("");
    try {
      if (!localStorage.getItem(prefix + d.id) && drafts(prefix).length >= 20)
        throw Error("Сохрани или удали один из 20 черновиков, чтобы освободить место.");
      localStorage.setItem(prefix + d.id, JSON.stringify(d));
      setStorageError("");
      refreshDrafts();
    } catch (e) {
      setStorageError(
        e instanceof Error && e.message.startsWith("Сохрани")
          ? e.message
          : "Браузер не сохранил черновик. Сохрани на сервер или скопируй текст перед закрытием.",
      );
    }
  };
  const forget = (id: string, expected?: Draft) => {
    try {
      if (expected) {
        const current = localStorage.getItem(prefix + id);
        if (current && current !== JSON.stringify(expected)) {
          refreshDrafts();
          return;
        }
      }
      localStorage.removeItem(prefix + id);
      refreshDrafts();
    } catch {
      setStorageError("Не удалось убрать сохранённый черновик.");
    }
  };
  const select = (d: Draft, isDirty: boolean) => {
    generation.current++;
    setEdit(d);
    setDirty(isDirty);
    setConflict(null);
    setDeleted(false);
    setConfirmDelete(false);
    setPreview(false);
    setError("");
    setStatus("");
  };
  useEffect(() => {
    const clear = () => {
      try {
        for (const key of ["workspace-note-draft:", "workspace-task-draft:"])
          for (const d of drafts(key)) localStorage.removeItem(key + d.id);
      } catch {}
      setEdit(null);
      setLocal([]);
      setProjects({ items: [], nextOffset: null });
    };
    window.addEventListener("private-session-ended", clear);
    return () => window.removeEventListener("private-session-ended", clear);
  }, []);
  // Opening a panel restores local drafts, never a native conversation or writer.
  useEffect(() => {
    if (!request) return;
    generation.current++;
    setBusy(false);
    setEdit(null);
    setConfirmDelete(false);
    setConflict(null);
    setDeleted(false);
    setScope(request.allProjects ? "all" : notebookKey(request.scope));
    setQuery("");
    setFilter("open");
    setError("");
    setStatus("");
    refreshDrafts();
    return () => {
      generation.current++;
    };
  }, [request, refreshDrafts]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: Explicit refresh polls only small Hub metadata.
  useEffect(() => {
    if (!request) return;
    const controller = new AbortController();
    setLoading(true);
    setError("");
    const timer = setTimeout(() => {
      void Promise.all([
        api<NotesPage>(
          `${base}?scope=${encodeURIComponent(scope)}&q=${encodeURIComponent(query)}${taskQuery}`,
          { signal: controller.signal },
        ),
        api<typeof pins>(`/workspace/pins?scope=${encodeURIComponent(scope)}`, {
          signal: controller.signal,
        }),
        api<TaskProjectsPage>("/workspace/projects", { signal: controller.signal }),
      ])
        .then(([notes, saved, catalog]) => {
          if (!controller.signal.aborted) {
            setPage(notes);
            setPins(saved);
            if (catalog)
              setProjects((old) => ({
                items: [
                  ...catalog.items,
                  ...old.items.filter(
                    (p) =>
                      !catalog.items.some((n) => notebookKey(n.scope) === notebookKey(p.scope)),
                  ),
                ],
                nextOffset: old.items.length > 100 ? old.nextOffset : catalog.nextOffset,
              }));
          }
        })
        .catch((e) => {
          if (!controller.signal.aborted) setError(messageOf(e));
        })
        .finally(() => {
          if (!controller.signal.aborted) setLoading(false);
        });
    }, 150);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [request, scope, query, revision, base, taskQuery]);
  useEffect(() => {
    if (!request) return;
    const refresh = () => {
      if (!document.hidden) {
        refreshDrafts();
        setRevision((v) => v + 1);
      }
    };
    const timer = setInterval(refresh, 30000);
    window.addEventListener("focus", refresh);
    window.addEventListener("online", refresh);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("online", refresh);
    };
  }, [request, refreshDrafts]);
  const operation = async (fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError("");
    const g = generation.current;
    try {
      await fn();
    } catch (e) {
      if (active.current && g === generation.current) setError(messageOf(e));
    } finally {
      if (active.current && g === generation.current) setBusy(false);
    }
  };
  const load = async (id: string) => {
    setError("");
    const g = ++generation.current;
    setLoading(true);
    try {
      let cached: Draft | undefined;
      try {
        cached = drafts(prefix).find((d) => d.id === id);
      } catch {
        /* Server notes remain readable without browser storage. */
      }
      if (cached) {
        select(cached, true);
        return;
      }
      const note = await api<NoteRecord>(`${base}/${id}`);
      if (g === generation.current && active.current)
        select(
          {
            ...payload(note),
            source: note.source,
            id: note.id,
            createdAt: note.createdAt,
            savedAt: note.updatedAt,
            changedAt: note.updatedAt,
          },
          false,
        );
    } catch (e) {
      if (g === generation.current && active.current) setError(messageOf(e));
    } finally {
      if (active.current) setLoading(false);
    }
  };
  const create = () => {
    const d: Draft = {
      id: crypto.randomUUID(),
      revision: 0,
      scope: scope === "global" || scope === "all" ? null : (scopes.get(scope) ?? null),
      title: "",
      body: "",
      links: request?.target ? [cleanTarget(request.target)] : [],
      changedAt: Date.now(),
      ...(isTask ? { status: "todo" as const, priority: 1, dueAt: null } : {}),
    };
    select(d, true);
    keep(d);
  };
  const save = async (overwrite?: number, asNew = false) => {
    if (!edit) return;
    let sharedProjectId: string | null;
    try {
      sharedProjectId = audience.freeze();
    } catch (error) {
      setError(messageOf(error));
      return;
    }
    const d = {
      ...edit,
      id: asNew ? crypto.randomUUID() : edit.id,
      revision: asNew ? 0 : (overwrite ?? edit.revision),
    };
    const g = generation.current;
    // Preserve the exact submission before sending. Retry uses the same UUID and content.
    keep(d);
    if (asNew) {
      setConflict(null);
      setDeleted(false);
    }
    await operation(async () => {
      try {
        if (sharedProjectId && !d.revision) {
          const common = {
            title:
              d.title.trim() ||
              d.body
                .split(/\r?\n/)
                .find((s) => s.trim())
                ?.trim()
                .slice(0, 120) ||
              "Запись",
            body: d.body,
          };
          const value = await sharedMutation<SharedItem>(
            `/team/projects/${sharedProjectId}/materials/${d.id}`,
            "PUT",
            {
              revision: 0,
              assigneeId: null,
              content: isTask
                ? {
                    ...common,
                    kind: "task",
                    status: d.status ?? "todo",
                    priority: d.priority ?? 1,
                    dueAt: d.dueAt ?? null,
                  }
                : { ...common, kind: "note" },
            },
          );
          forget(d.id, d);
          if (active.current && g === generation.current) {
            onClose();
            openSharedProjects({ projectId: sharedProjectId, itemId: value.id, kind: value.kind });
          }
          return;
        }
        const value = await api<NoteRecord>(`${base}/${d.id}`, {
          method: "PUT",
          body: payload(d),
        });
        forget(d.id, d);
        if (asNew) forget(edit.id, edit);
        if (!active.current || g !== generation.current) return;
        setEdit({
          ...payload(value),
          source: value.source,
          id: value.id,
          createdAt: value.createdAt,
          savedAt: value.updatedAt,
          changedAt: value.updatedAt,
        });
        setDirty(false);
        setConflict(null);
        setDeleted(false);
        setStatus("Сохранено");
        setRevision((v) => v + 1);
      } catch (e) {
        if (
          active.current &&
          g === generation.current &&
          e instanceof ApiError &&
          e.status === 409
        ) {
          setError(e.message);
          if (e.code === "NOTE_DELETED" || e.code === "TASK_DELETED") setDeleted(true);
          else if (e.code === "NOTE_CONFLICT" || e.code === "TASK_CONFLICT") {
            try {
              const current = await api<NoteRecord>(`${base}/${d.id}`);
              if (g === generation.current) setConflict(current);
            } catch (readError) {
              if (g === generation.current) {
                if (readError instanceof ApiError && readError.status === 404) setDeleted(true);
                else setError(messageOf(readError));
              }
            }
          }
        } else throw e;
      }
    });
  };
  const pin = async (target: NotebookTarget, pinScope: NotebookScope, value = true) =>
    operation(async () => {
      await api("/workspace/pins", {
        method: "PUT",
        body: { scope: pinScope, target: cleanTarget(target), value },
      });
      if (active.current) {
        setStatus(value ? "Ссылка сохранена" : "Ссылка убрана");
        setRevision((v) => v + 1);
      }
    });
  const open = async (t: NotebookTarget) => {
    if (t.kind === (isTask ? "task" : "note")) {
      await load(t.id);
      return;
    }
    await operation(async () => {
      const target = await api<NotebookLink>("/workspace/resolve", {
        method: "POST",
        body: cleanTarget(t),
      });
      if (!active.current) return;
      if (target.availability === "missing")
        throw Error("Источник удалён или недоступен. Ссылка остаётся в заметках.");
      onOpen(target);
    });
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: An explicit bookmarked item is opened once per panel request.
  useEffect(() => {
    if (request?.itemId) void load(request.itemId);
  }, [request]);
  const changeStatus = (n: NoteSummary & Partial<TaskFields>) =>
    operation(async () => {
      await api(`${base}/${n.id}/status`, {
        method: "PATCH",
        body: { revision: n.revision, status: n.status === "done" ? "todo" : "done" },
      });
      setRevision((v) => v + 1);
      if (edit?.id === n.id && !dirty) {
        const value = await api<NoteRecord>(`${base}/${n.id}`);
        setEdit({
          ...payload(value),
          source: value.source,
          id: value.id,
          changedAt: value.updatedAt,
          createdAt: value.createdAt,
          savedAt: value.updatedAt,
        });
      }
    });
  if (!request) return null;
  const scopes = new Map<string, NotebookScope>([["global", null]]);
  if (request.scope) scopes.set(notebookKey(request.scope), request.scope);
  for (const n of [...page.items, ...local, ...pins.items])
    if (n.scope) scopes.set(notebookKey(n.scope), n.scope);
  if (edit?.scope) scopes.set(notebookKey(edit.scope), edit.scope);
  for (const p of projects.items) scopes.set(notebookKey(p.scope), p.scope);
  const orderedScopes = [...scopes].sort(([ak, a], [bk, b]) => {
    if (!a || !b) return a ? 1 : b ? -1 : 0;
    return a.name.localeCompare(b.name, "ru") || ak.localeCompare(bk);
  });
  const catalog = new Map(projects.items.map((p) => [notebookKey(p.scope), p]));
  const projectChoices = orderedScopes.map(
    ([key, s]) => [key, notebookProject(s, catalog).label] as const,
  );
  const moreProjects =
    projects.nextOffset === null
      ? undefined
      : () =>
          void operation(async () => {
            const next = await api<TaskProjectsPage>(
              `/workspace/projects?offset=${projects.nextOffset}`,
            );
            setProjects((old) => ({
              items: [
                ...old.items,
                ...next.items.filter(
                  (p) => !old.items.some((n) => notebookKey(n.scope) === notebookKey(p.scope)),
                ),
              ],
              nextOffset: next.nextOffset,
            }));
          });
  const change = (next: Partial<Draft>) => {
    if (edit) keep({ ...edit, ...next, changedAt: Date.now() });
  };
  const filteredDrafts = local.filter(
    (d) =>
      (scope === "all" || notebookKey(d.scope) === scope) &&
      (!query || `${d.title} ${d.body}`.toLocaleLowerCase().includes(query.toLocaleLowerCase())),
  );
  const target = request.target;
  const source = edit?.source;
  const linkToAdd =
    edit &&
    target &&
    edit.links.length < 8 &&
    !edit.links.some((t) => notebookLinkKey(t) === notebookLinkKey(target))
      ? target
      : null;
  return createPortal(
    <dialog
      ref={dialog}
      className="notebook-dialog workspace-window personal-notebook"
      data-editing={!!edit}
      data-workspace-module={isTask ? "tasks" : "notes"}
      aria-label={labels.title}
      tabIndex={-1}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) onClose();
      }}
    >
      <header className="notebook-heading">
        <Icon name={isTask ? "check" : "file"} />
        {edit && (
          <button
            type="button"
            className="icon-button notebook-back"
            disabled={busy}
            aria-label={labels.back}
            title={labels.back}
            onClick={() => {
              generation.current++;
              setEdit(null);
              setConflict(null);
              setDeleted(false);
              setConfirmDelete(false);
              setError("");
              setStatus("");
              requestAnimationFrame(() => list.current?.focus({ preventScroll: true }));
            }}
          >
            <Icon name="back" />
          </button>
        )}
        <strong>{labels.title}</strong>
        {isTask && (
          <button
            type="button"
            className="notebook-schedule"
            aria-label="Расписания ChatGPT"
            title="Расписания ChatGPT"
            disabled={busy}
            onClick={() => onRequest({ mode: "scheduled", scope: null, allProjects: true })}
          >
            <Icon name="schedule" size={18} />
            <span>
              Расписания<span> ChatGPT</span>
            </span>
          </button>
        )}
        <button
          type="button"
          className="primary notebook-create"
          disabled={busy}
          aria-label={`Новая ${labels.item}`}
          title={`Новая ${labels.item}`}
          onClick={create}
        >
          <Icon name="plus" size={18} />
          <span>
            Новая<span> {labels.item}</span>
          </span>
        </button>
        <button
          type="button"
          className="icon-button"
          disabled={busy}
          aria-label={isTask ? "Закрыть задачи" : "Закрыть заметки"}
          onClick={onClose}
        >
          <Icon name="close" />
        </button>
      </header>
      {(error || storageError) && (
        <div className="notice" role="alert">
          {error}
          {storageError && <p>{storageError}</p>}
        </div>
      )}
      <div className="notebook-layout" data-editing={!!edit}>
        <PanelDivider
          target=".notebook-list"
          peer=".notebook-editor"
          storageKey={isTask ? "tasks" : "notes"}
          label="Ширина списка"
          min={220}
          max={480}
        />
        <aside
          ref={list}
          tabIndex={-1}
          className="notebook-list"
          aria-label={isTask ? "Список задач" : "Список заметок"}
        >
          <div className="notebook-task-controls">
            <WorkspaceProjectFilter
              label={isTask ? "Проекты задач" : "Проекты заметок"}
              value={scope}
              choices={[["all", "Все проекты"], ...projectChoices]}
              disabled={busy}
              onChange={setScope}
              onMore={moreProjects}
            />
            <div className="notebook-query">
              <label className="notebook-search">
                <Icon name="search" size={17} />
                <input
                  type="search"
                  aria-label={isTask ? "Найти задачу" : "Найти заметку"}
                  placeholder="Поиск"
                  maxLength={200}
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
              </label>
              {isTask && (
                <select
                  className="task-filter"
                  aria-label="Состояние задач"
                  value={filter}
                  disabled={busy}
                  onChange={(e) => setFilter(e.target.value)}
                >
                  <option value="open">Открытые</option>
                  <option value="today">На сегодня</option>
                  <option value="doing">В работе</option>
                  <option value="blocked">Заблокировано</option>
                  <option value="done">Выполнено</option>
                  <option value="all">Все</option>
                </select>
              )}
            </div>
          </div>
          {status && !edit && (
            <p className="notebook-status" role="status">
              {status}
            </p>
          )}
          {target && (
            <div className="notebook-context-actions">
              <button
                type="button"
                className="secondary notebook-context"
                disabled={busy}
                onClick={() => void pin(target, request.scope)}
              >
                <Icon name="link" size={17} />
                <span>
                  Сохранить ссылку<small title={target.title}>{target.title}</small>
                </span>
              </button>
              {!isTask && (
                <button
                  type="button"
                  className="secondary notebook-context"
                  disabled={busy}
                  onClick={() => onRequest({ ...request, mode: "tasks", itemId: undefined })}
                >
                  <Icon name="check" size={17} />
                  <span>Создать задачу по ссылке</span>
                </button>
              )}
            </div>
          )}
          <PinnedList
            items={pins.items}
            active={() => false}
            recent={(p) => p.createdAt}
            storageKey={`notebook:${scope}`}
            renderItem={(p) => (
              <div className="notebook-pin" key={p.id}>
                <button
                  type="button"
                  disabled={busy || p.target.availability === "missing"}
                  onClick={() => void open(p.target)}
                >
                  <Icon name="pin" size={15} />
                  <span>
                    <span className="notebook-pin-title" title={p.target.title}>
                      {p.target.title}
                    </span>
                    {p.target.availability === "missing" && <small>Источник недоступен</small>}
                  </span>
                </button>
                <button
                  type="button"
                  className="icon-button"
                  disabled={busy}
                  aria-label={`Убрать ссылку: ${p.target.title}`}
                  onClick={() => void pin(p.target, p.scope, false)}
                >
                  <Icon name="close" size={16} />
                </button>
              </div>
            )}
          />
          {pins.nextOffset !== null && (
            <button
              type="button"
              className="secondary"
              disabled={busy}
              onClick={() =>
                void operation(async () => {
                  const next = await api<typeof pins>(
                    `/workspace/pins?scope=${encodeURIComponent(scope)}&offset=${pins.nextOffset}`,
                  );
                  setPins((old) => ({
                    items: [...old.items, ...next.items],
                    nextOffset: next.nextOffset,
                  }));
                })
              }
            >
              Ещё ссылки
            </button>
          )}
          {filteredDrafts.length > 0 && (
            <section aria-label={isTask ? "Черновики задач" : "Черновики заметок"}>
              <h3>
                Черновики <span>На этом устройстве</span>
              </h3>
              {filteredDrafts.map((d) => (
                <NotebookEntry
                  key={d.id}
                  entry={{ ...d, excerpt: d.body.slice(0, 160), updatedAt: d.changedAt }}
                  project={notebookProject(d.scope, catalog)}
                  today={today}
                  taskDay={isTask ? day : undefined}
                  draft
                  selected={dirty && edit?.id === d.id}
                  disabled={busy}
                  onSelect={() => select(d, true)}
                />
              ))}
            </section>
          )}
          {page.items.length > 0 && <h3>{isTask ? "Задачи" : "Заметки"}</h3>}
          {page.items.map((n) => (
            <NotebookEntry
              key={n.id}
              entry={n}
              project={notebookProject(n.scope, catalog)}
              today={today}
              taskDay={isTask ? day : undefined}
              selected={!dirty && edit?.id === n.id}
              disabled={busy}
              onSelect={() => void load(n.id)}
              onComplete={edit?.id === n.id && dirty ? undefined : () => void changeStatus(n)}
            />
          ))}
          {loading && (
            <p className="notebook-hint" role="status">
              <span className="spinner" /> Загружаю…
            </p>
          )}
          {!loading && !error && !page.items.length && !filteredDrafts.length && (
            <p className="notebook-hint">
              {query
                ? "Ничего не найдено."
                : isTask
                  ? "В этом списке пока нет задач."
                  : "Пока нет заметок."}
            </p>
          )}
          {page.nextOffset !== null && (
            <button
              type="button"
              className="secondary"
              disabled={busy}
              onClick={() =>
                void operation(async () => {
                  const next = await api<NotesPage>(
                    `${base}?scope=${encodeURIComponent(scope)}&q=${encodeURIComponent(query)}&offset=${page.nextOffset}${taskQuery}`,
                  );
                  setPage((old) => ({
                    items: [...old.items, ...next.items],
                    nextOffset: next.nextOffset,
                  }));
                })
              }
            >
              {isTask ? "Ещё задачи" : "Ещё заметки"}
            </button>
          )}
        </aside>
        <section
          className="notebook-editor"
          aria-label={isTask ? "Редактор задачи" : "Редактор заметки"}
        >
          {!edit ? (
            <div className="notebook-empty">
              <Icon name={isTask ? "check" : "file"} size={32} />
              <h2>
                {page.items.length || filteredDrafts.length
                  ? isTask
                    ? "Выбери задачу"
                    : "Выбери заметку"
                  : isTask
                    ? "Что нужно сделать?"
                    : "Что важно запомнить?"}
              </h2>
              {target && <p>В новую запись добавится ссылка «{target.title}».</p>}
              <button type="button" className="primary" disabled={busy} onClick={create}>
                {isTask ? "Создать задачу" : "Создать заметку"}
              </button>
            </div>
          ) : (
            <>
              <div className="notebook-document" key={edit.id} ref={watchNotebookDocument}>
                <input
                  className="notebook-title"
                  aria-label={labels.name}
                  placeholder={labels.name}
                  required
                  maxLength={120}
                  value={edit.title}
                  disabled={busy}
                  onChange={(e) => change({ title: e.target.value })}
                />
                <div className="notebook-assignment">
                  <WorkspaceProjectFilter
                    label={isTask ? "Проект задачи" : "Проект заметки"}
                    value={notebookKey(edit.scope)}
                    choices={projectChoices}
                    disabled={busy}
                    onChange={(key) => change({ scope: scopes.get(key) ?? null })}
                    onMore={moreProjects}
                  />
                  {!edit.revision && <WorkspaceAudience value={audience} disabled={busy} />}
                </div>
                {isTask && (
                  <div className="task-fields">
                    <label>
                      Статус
                      <select
                        aria-label="Статус задачи"
                        value={edit.status ?? "todo"}
                        disabled={busy}
                        onChange={(e) => change({ status: e.target.value as TaskFields["status"] })}
                      >
                        <option value="todo">Открыта</option>
                        <option value="doing">В работе</option>
                        <option value="blocked">Заблокировано</option>
                        <option value="done">Выполнено</option>
                      </select>
                    </label>
                    <label>
                      Приоритет
                      <select
                        aria-label="Приоритет задачи"
                        value={edit.priority ?? 1}
                        disabled={busy}
                        onChange={(e) => change({ priority: Number(e.target.value) })}
                      >
                        <option value={0}>Низкий</option>
                        <option value={1}>Обычный</option>
                        <option value={2}>Высокий</option>
                      </select>
                    </label>
                    <label>
                      Срок
                      <input
                        type="date"
                        aria-label="Срок задачи"
                        value={edit.dueAt ?? ""}
                        disabled={busy}
                        onChange={(e) => change({ dueAt: e.target.value || null })}
                      />
                    </label>
                  </div>
                )}
                {!isTask && source && (
                  <details className="note-source-card">
                    <summary>
                      <Icon name="chat" size={16} />
                      <span>
                        Источник · {source.target.client === "gpt" ? "GPT" : "Codex"} ·{" "}
                        {source.role === "user" ? "Вы" : "Ответ"}
                      </span>
                      <time>{new Date(source.savedAt).toLocaleDateString("ru")}</time>
                      <Icon name="chevron" size={16} />
                    </summary>
                    <pre>{source.text}</pre>
                    <button
                      type="button"
                      className="secondary"
                      disabled={busy}
                      onClick={() => void open(source.target)}
                    >
                      Открыть источник
                    </button>
                  </details>
                )}
                <div className="notebook-mode">
                  <button type="button" aria-pressed={!preview} onClick={() => setPreview(false)}>
                    Текст
                  </button>
                  <button type="button" aria-pressed={preview} onClick={() => setPreview(true)}>
                    Просмотр
                  </button>
                  <CopyButton
                    text={edit.body}
                    label={isTask ? "Копировать задачу" : "Копировать заметку"}
                  />
                  <button
                    type="button"
                    className="icon-button"
                    disabled={busy || !edit.revision}
                    aria-label={labels.pin}
                    title={edit.revision ? labels.pin : "Сначала сохрани запись"}
                    onClick={() =>
                      void pin(
                        {
                          client: edit.scope?.client ?? "codex",
                          kind: isTask ? "task" : "note",
                          id: edit.id,
                          title: edit.title,
                        },
                        edit.scope,
                      )
                    }
                  >
                    <Icon name="pin" />
                  </button>
                </div>
                {preview && (
                  <div className="notebook-markdown">
                    <Markdown
                      remarkPlugins={[remarkGfm]}
                      components={{
                        pre: CollapsibleCode,
                        table: MarkdownTable,
                        img: ({ alt }) => <span>{alt || "Изображение"}</span>,
                        a: ({ href, children }) => (
                          <a href={href} target="_blank" rel="noopener noreferrer">
                            {children}
                          </a>
                        ),
                      }}
                    >
                      {edit.body || (isTask ? "*Без описания*" : "*Пустая заметка*")}
                    </Markdown>
                  </div>
                )}
                <AutoTextarea
                  hidden={preview}
                  className="notebook-body"
                  aria-label={isTask ? "Описание задачи" : "Текст заметки"}
                  placeholder={isTask ? "Что нужно сделать?" : "Текст заметки…"}
                  maxLength={65536}
                  value={edit.body}
                  disabled={busy}
                  onChange={(e) => change({ body: e.target.value })}
                />
                {(edit.links.length > 0 || linkToAdd) && (
                  <div className="notebook-links">
                    {edit.links.map((link, i) => (
                      <div key={notebookLinkKey(link)}>
                        <button type="button" disabled={busy} onClick={() => void open(link)}>
                          <Icon name="link" size={16} />
                          <span>{link.title}</span>
                        </button>
                        <button
                          type="button"
                          className="icon-button"
                          disabled={busy}
                          aria-label={`Убрать из ${isTask ? "задачи" : "заметки"}: ${link.title}`}
                          onClick={() => change({ links: edit.links.filter((_, n) => n !== i) })}
                        >
                          <Icon name="close" size={14} />
                        </button>
                      </div>
                    ))}
                    {linkToAdd && (
                      <button
                        type="button"
                        className="secondary notebook-context"
                        disabled={busy}
                        onClick={() => change({ links: [...edit.links, cleanTarget(linkToAdd)] })}
                      >
                        <Icon name="plus" size={17} />
                        <span>
                          Добавить ссылку<small title={linkToAdd.title}>{linkToAdd.title}</small>
                        </span>
                      </button>
                    )}
                  </div>
                )}
                {(conflict || deleted) && (
                  <div ref={recovery} className="notebook-recovery">
                    {conflict && (
                      <div className="notice notebook-conflict" role="alert">
                        <p>На сервере есть другая версия.</p>
                        <details>
                          <summary>Посмотреть версию с другого устройства</summary>
                          <strong>{conflict.title}</strong>
                          <pre>{conflict.body}</pre>
                        </details>
                        <button
                          type="button"
                          className="secondary"
                          disabled={busy}
                          onClick={() => void save(conflict.revision)}
                        >
                          Сохранить мой вариант
                        </button>
                        <button
                          type="button"
                          className="secondary"
                          disabled={busy}
                          onClick={() => void save(undefined, true)}
                        >
                          Сохранить как новую
                        </button>
                      </div>
                    )}
                    {deleted && (
                      <button
                        type="button"
                        className="primary"
                        disabled={busy}
                        onClick={() => void save(undefined, true)}
                      >
                        Сохранить как новую
                      </button>
                    )}
                  </div>
                )}
              </div>
              {confirmDelete ? (
                <div className="notice notebook-delete" role="alert">
                  <p>
                    Удалить {edit.revision ? (isTask ? "задачу" : "заметку") : "черновик"} «
                    {edit.title || "Без названия"}
                    »?
                  </p>
                  <div>
                    <button
                      type="button"
                      className="secondary"
                      disabled={busy}
                      onClick={() => setConfirmDelete(false)}
                    >
                      Отмена
                    </button>
                    <button
                      type="button"
                      className="danger"
                      disabled={busy}
                      onClick={() =>
                        void operation(async () => {
                          const id = edit.id;
                          if (edit.revision)
                            await api(`${base}/${id}`, {
                              method: "DELETE",
                              body: { revision: edit.revision, confirm: true },
                            });
                          forget(id);
                          setEdit(null);
                          setConfirmDelete(false);
                          setRevision((v) => v + 1);
                        })
                      }
                    >
                      Удалить
                    </button>
                  </div>
                </div>
              ) : (
                <footer className="notebook-save">
                  <button
                    type="button"
                    className="icon-button danger"
                    disabled={busy}
                    aria-label={labels.remove}
                    title={edit.revision ? labels.remove : "Удалить черновик"}
                    onClick={() => setConfirmDelete(true)}
                  >
                    <Icon name="trash" />
                  </button>
                  <div className="notebook-save-info">
                    <span className="notebook-status" role="status">
                      {status || (dirty ? "Черновик" : "Сохранено")}
                    </span>
                    {dirty && status ? (
                      <small>Черновик</small>
                    ) : (
                      edit.savedAt && (
                        <small
                          className="notebook-times"
                          title={`Создана: ${new Date(edit.createdAt ?? edit.savedAt).toLocaleString("ru")}`}
                        >
                          {new Date(edit.savedAt).toLocaleString("ru", {
                            day: "numeric",
                            month: "short",
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </small>
                      )
                    )}
                  </div>
                  <button
                    type="button"
                    className="primary"
                    disabled={busy || !edit.title.trim() || !!conflict || deleted}
                    onClick={() => void save()}
                  >
                    {busy ? <span className="spinner" /> : <Icon name="check" />}Сохранить
                  </button>
                </footer>
              )}
            </>
          )}
        </section>
      </div>
    </dialog>,
    document.body,
  );
}
