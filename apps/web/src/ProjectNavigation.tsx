import {
  compareActivity,
  compareThreadActivity,
  hasUnreadCompletion,
  type NavigationState,
  type ProjectActivity,
  type ThreadActivity,
} from "@codex-web/shared";
import { useEffect, useId, useRef, useState } from "react";
import { ActivityBadge } from "./ActivityBadge";
import { BrainstormCards } from "./Brainstorm";
import type { WorkspaceMode } from "./ClientPicker";
import { SpaceBell, SpaceCards } from "./CollaborationSpaces";
import { EntityMenu } from "./EntityMenu";
import { Icon } from "./icons";
import { NavigationFooter, type WorkDevice } from "./NavigationFooter";
import { NavigationHeader } from "./NavigationHeader";
import { PinnedList } from "./PinnedList";
import type { Project, Thread } from "./types";
import type { SpacesController } from "./useCollaborationSpaces";
import { WorkspaceLinks } from "./WorkspaceLinks";
import "./server-archive.css";

export function ProjectNavigation({
  spaces,
  projects,
  workDevice,
  activity,
  threadGroups,
  projectId,
  threadId,
  busy,
  loading,
  onExpand,
  onThread,
  onNewThread,
  onNewProject,
  onClose,
  onSettings,
  onNotebook,
  onPlans,
  onPlan,
  onOverview,
  onClient,
  onRemote,
}: {
  spaces: SpacesController;
  projects: Project[];
  activity: NavigationState;
  threadGroups: Record<string, Thread[]>;
  projectId: string;
  threadId: string;
  busy: boolean;
  loading: boolean;
  workDevice?: WorkDevice;
  onExpand: (id: string) => Promise<Thread[] | void>;
  onThread: (id: string, projectId: string) => void;
  onNewThread: (projectId: string) => void;
  onNewProject: () => void;
  onRefresh: () => void;
  onClose: () => void;
  onSettings: () => void;
  onNotebook?: () => void;
  onPlans?: () => void;
  onPlan?: () => void;
  onOverview?: (id: string) => void;
  onClient?: (value: WorkspaceMode) => void;
  onRemote?: () => void;
}) {
  const openRequest = useRef(0);
  const archiveId = useId();
  const [archiveOpen, setArchiveOpen] = useState(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: Mode changes invalidate outstanding navigation requests.
  useEffect(() => {
    // A delayed project expansion must not select its chat in the other mode.
    ++openRequest.current;
    return () => {
      ++openRequest.current;
    };
  }, [spaces.mode]);
  const [section, setSection] = useState<"projects" | "threads">("projects");
  const [sharedSection, setSharedSection] = useState<"spaces" | "brainstorm">("spaces");
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [pending, setPending] = useState<Set<string>>(new Set());
  const [errors, setErrors] = useState<Record<string, string>>({});
  const metadata = new Map((activity.library ?? []).map((e) => [e.kind + e.id, e]));
  projects = projects.map((p) => ({ ...p, ...metadata.get("project" + p.id) }));
  const selected = projects.find((p) => p.id === projectId);
  const projectActivity = new Map(activity.projects.map((p) => [p.id, p]));
  const threadActivity = new Map(activity.threads.map((t) => [t.id, t]));
  const doctorSelected = threadActivity.get(threadId)?.bridgeDoctor === true;
  useEffect(() => {
    if (doctorSelected) setSection("threads");
  }, [doctorSelected]);
  const summary = (p: Project): ProjectActivity =>
    projectActivity.get(p.id) ?? {
      id: p.id,
      active: 0,
      unread: 0,
      waiting: 0,
      updatedAt: "",
      activityAt: "",
    };
  const detail = (t: Thread): ThreadActivity =>
    threadActivity.get(t.id) ?? {
      ...t,
      updatedAt: "",
      activityAt: null,
      completedSeq: 0,
      seenSeq: 0,
      completedTurnId: null,
      completedStatus: null,
    };
  const groups = { ...threadGroups };
  for (const p of projects) {
    const list = new Map(
      (groups[p.id] ?? [])
        .filter(
          (t) =>
            !metadata.get("thread" + t.id)?.archived && !metadata.get("thread" + t.id)?.deleted,
        )
        .map((t) => [
          t.id,
          {
            ...t,
            pinned: metadata.has("thread" + t.id)
              ? metadata.get("thread" + t.id)?.pinned === true
              : t.pinned,
          },
        ]),
    );
    for (const t of activity.threads)
      if (
        t.projectId === p.id &&
        !metadata.get("thread" + t.id)?.archived &&
        !metadata.get("thread" + t.id)?.deleted
      )
        list.set(t.id, {
          ...list.get(t.id),
          ...t,
          pinned: metadata.has("thread" + t.id)
            ? metadata.get("thread" + t.id)?.pinned === true
            : list.get(t.id)?.pinned,
        });
    groups[p.id] = [...list.values()].sort(
      (a, b) =>
        Number(["running", "starting", "waiting_approval"].includes(detail(b).status)) -
          Number(["running", "starting", "waiting_approval"].includes(detail(a).status)) ||
        Number(!!b.pinned) - Number(!!a.pinned) ||
        compareThreadActivity(detail(a), detail(b)),
    );
  }
  const spaceMode = spaces.enabled && spaces.mode === "spaces";
  const archivedGroups = Object.fromEntries(
    projects.map((p) => [p.id, (groups[p.id] ?? []).filter((t) => t.historyMode === "saved")]),
  );
  for (const id of Object.keys(groups))
    groups[id] = groups[id]!.filter((t) => t.historyMode !== "saved");
  const archiveProjects = projects.filter(
    (p) => !p.deleted && !p.archived && (p.serverArchived || archivedGroups[p.id]?.length),
  );
  const selectedSaved = Object.values(archivedGroups).some((list) =>
    list.some((t) => t.id === threadId),
  );
  const visibleOnDevice = (p: Project) => !workDevice || !!p.ownerServer === workDevice.server;
  const doctorThreads = projects
    .filter(visibleOnDevice)
    .flatMap((p) => groups[p.id] ?? [])
    .filter((t) => t.bridgeDoctor);
  for (const id of Object.keys(groups)) groups[id] = groups[id]!.filter((t) => !t.bridgeDoctor);
  const selectedSpace = spaces.catalog.spaces.find((s) => s.id === spaces.selectedId);
  const sharedIds = new Set(
    spaces.catalog.spaces.flatMap((s) => s.projects.map((p) => p.personalProjectId)),
  );
  const selectedIds = new Set(selectedSpace?.projects.map((p) => p.personalProjectId));
  const folders = projects
    .filter(
      (p) =>
        visibleOnDevice(p) &&
        !p.unassigned &&
        !p.serverArchived &&
        !p.archived &&
        !p.deleted &&
        (spaceMode ? selectedIds.has(p.id) : !sharedIds.has(p.id)),
    )
    .sort(
      (a, b) =>
        Number(summary(b).active > 0) - Number(summary(a).active > 0) ||
        Number(!!b.pinned) - Number(!!a.pinned) ||
        compareActivity(summary(a), summary(b)),
    );
  const standalone = projects.filter((p) => p.unassigned && visibleOnDevice(p));
  const matches = (text: string) =>
    text.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase());
  const matchesThread = (t: Thread) => matches(t.title) || !!(t.section && matches(t.section.name));
  const matchesFolder = (p: Project) =>
    matches(p.name) || matches(p.machineName) || matches(p.workingDirectory ?? "");
  const load = async (id: string) => {
    setPending((old) => new Set(old).add(id));
    setErrors((old) => ({ ...old, [id]: "" }));
    try {
      return await onExpand(id);
    } catch {
      setErrors((old) => ({ ...old, [id]: "Не удалось обновить диалоги." }));
    } finally {
      setPending((old) => {
        const next = new Set(old);
        next.delete(id);
        return next;
      });
    }
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: A newer navigation invalidates an in-flight folder click.
  useEffect(
    () => () => {
      ++openRequest.current;
    },
    [projectId, threadId],
  );
  useEffect(() => {
    if (projectId)
      setExpanded((old) => new Set(old).add((selectedSaved ? "archive:" : "live:") + projectId));
  }, [projectId, selectedSaved]);
  const renderThread = (t: Thread, saved = false) => {
    const status = detail(t);
    const active = ["running", "starting", "waiting_approval"].includes(status.status);
    return (
      <div className={"entity-row " + (threadId === t.id ? "selected" : "")} key={t.id}>
        <button
          type="button"
          className={`nav-thread ${threadId === t.id ? "selected" : ""}`}
          disabled={busy}
          onClick={() => {
            ++openRequest.current;
            onThread(t.id, t.projectId);
          }}
          aria-current={threadId === t.id ? "page" : undefined}
          data-thread-id={t.id}
        >
          <Icon name={t.pinned ? "pin" : "chat"} size={17} />
          <span className="nav-item-name" title={t.title}>
            {t.title}
          </span>
          {!saved && (
            <ActivityBadge
              active={Number(active)}
              waiting={Number(status.status === "waiting_approval")}
              unread={Number(hasUnreadCompletion(status))}
              failed={status.completedStatus !== "completed"}
            />
          )}
        </button>
        {!saved && (
          <EntityMenu
            client="codex"
            entity={{
              id: t.id,
              kind: "thread",
              name: t.title,
              projectId: t.projectId,
              pinned: t.pinned,
            }}
            active={active}
          />
        )}
      </div>
    );
  };
  const threadActive = (t: Thread) =>
    ["running", "starting", "waiting_approval"].includes(detail(t).status);
  const bySection = (items: Thread[]) => {
    const grouped = new Map<string, Thread[]>();
    const ordinary: Thread[] = [];
    for (const t of items) {
      if (!t.section) {
        ordinary.push(t);
        continue;
      }
      // A section in another native profile can have the same name or
      // built-in ID. Standalone chats must stay tied to their own project.
      const key = t.projectId + "|" + t.section.id;
      const rows = grouped.get(key) ?? [];
      rows.push(t);
      grouped.set(key, rows);
    }
    if (!grouped.size) return ordinary.map((t) => renderThread(t));
    return (
      <>
        {[...grouped.entries()].map(([id, list]) => {
          const section = list[0]?.section;
          if (!section) return null;
          return (
            <section key={id} className="native-chat-group" aria-label={section.name}>
              <div>
                <Icon name={section.reserved ? "pin" : "layers"} size={14} />
                <strong>{section.name}</strong>
                <small>{list.length}</small>
              </div>
              {list.map((t) => renderThread(t))}
            </section>
          );
        })}
        {ordinary.map((t) => renderThread(t))}
      </>
    );
  };
  const threadList = (p: Project, saved = false) => {
    const list = (saved ? archivedGroups : groups)[p.id];
    return (
      <section className="project-thread-list" aria-label={`Диалоги: ${p.name}`}>
        {pending.has(p.id) && !list && (
          <p className="nav-empty" role="status">
            Загружаем диалоги…
          </p>
        )}
        {errors[p.id] && (
          <button type="button" className="nav-empty" onClick={() => void load(p.id)}>
            {errors[p.id]} Повторить
          </button>
        )}
        <PinnedList
          items={(list ?? []).filter(
            (t) => matchesFolder(p) || (saved ? matches(t.title) : matchesThread(t)),
          )}
          renderItem={(t) => renderThread(t, saved)}
          renderOthers={saved ? undefined : bySection}
          active={(t) => !saved && threadActive(t)}
          recent={(t) => Date.parse(detail(t).activityAt || detail(t).updatedAt) || 0}
          storageKey={(saved ? "codex-archive-project-" : "codex-project-") + p.id}
          searching={!!query.trim()}
        />
        {list?.length === 0 && !pending.has(p.id) && (
          <p className="nav-empty">
            {saved
              ? "Сохранённых диалогов нет."
              : p.unassigned
                ? "Пока нет чатов без проекта."
                : "В проекте пока нет диалогов."}
          </p>
        )}
        {!saved && (
          <button
            type="button"
            className="nav-new-thread"
            disabled={busy}
            onClick={() => onNewThread(p.id)}
          >
            <Icon name="plus" size={16} />
            Новый диалог
          </button>
        )}
      </section>
    );
  };
  const renderProject = (p: Project, saved = false) => {
    const list = (saved ? archivedGroups : groups)[p.id] ?? [];
    const key = (saved ? "archive:" : "live:") + p.id;
    const selectedProject = projectId === p.id && saved === selectedSaved;
    const single = list.length === 1 || (!saved && list.length === 0 && p.threadCount === 1);
    const open = !single && (expanded.has(key) || !!query.trim());
    return (
      <div className="nav-project-group" key={p.id}>
        <div className={"entity-row " + (selectedProject ? "selected" : "")}>
          <button
            type="button"
            className={`nav-project ${selectedProject ? "selected" : ""}`}
            disabled={busy || pending.has(p.id)}
            aria-expanded={single ? undefined : open}
            data-project-id={p.id}
            title={p.name}
            onClick={(event) => {
              const request = ++openRequest.current;
              const button = event.currentTarget;
              const sole = list.length === 1 ? list[0] : undefined;
              if (sole) {
                onThread(sole.id, p.id);
                return;
              }
              setExpanded((old) => {
                const next = new Set(old);
                if (next.has(key) && !single) next.delete(key);
                else next.add(key);
                return next;
              });
              if (!open)
                void load(p.id).then((loaded) => {
                  if (
                    request !== openRequest.current ||
                    !button.isConnected ||
                    !button.getClientRects().length
                  )
                    return;
                  const visible = loaded?.filter(
                    (t) =>
                      !metadata.get("thread" + t.id)?.archived &&
                      !metadata.get("thread" + t.id)?.deleted &&
                      (t.historyMode === "saved") === saved,
                  );
                  if (visible?.length === 1 && visible[0]) onThread(visible[0].id, p.id);
                });
            }}
          >
            <span
              className={`folder-icon folder-${projects.findIndex((item) => item.id === p.id) % 5}`}
            >
              <Icon name={p.pinned ? "pin" : p.ownerServer && !saved ? "server" : "folder"} />
            </span>
            <span>
              <span className="nav-item-name">{p.name}</span>
              <small>
                {saved
                  ? "Серверный архив"
                  : p.machineName +
                    (single && list[0]?.section ? " · " + list[0].section.name : "")}
              </small>
            </span>
            {!saved && (
              <ActivityBadge
                aggregate
                active={summary(p).active}
                unread={summary(p).unread}
                waiting={summary(p).waiting}
              />
            )}
            {pending.has(p.id) ? (
              <span className="spinner" role="img" aria-label="Загрузка диалогов" />
            ) : (
              !single && (
                <span className="project-chevron" data-open={open}>
                  <Icon name="chevron" size={15} />
                </span>
              )
            )}
          </button>
          {!saved && (
            <EntityMenu
              client="codex"
              entity={{ id: p.id, kind: "project", name: p.name, pinned: p.pinned }}
              active={summary(p).active > 0}
              relatedThread={
                list.length === 1 && list[0]
                  ? {
                      id: list[0].id,
                      kind: "thread",
                      name: list[0].title,
                      projectId: p.id,
                      pinned: list[0].pinned,
                    }
                  : undefined
              }
              newThreadDisabled={busy}
              onNewThread={() => {
                ++openRequest.current;
                setExpanded((old) => new Set(old).add(key));
                onNewThread(p.id);
              }}
            />
          )}
        </div>
        {single && errors[p.id] && (
          <button type="button" className="nav-empty" onClick={() => void load(p.id)}>
            {errors[p.id]} Повторить
          </button>
        )}
        {!saved && open && onOverview && (
          <button
            type="button"
            className="nav-new-thread overview-nav"
            onClick={() => {
              ++openRequest.current;
              onOverview(p.id);
            }}
          >
            <Icon name="folder" size={16} />
            Обзор проекта
          </button>
        )}
        {open && threadList(p, saved)}
      </div>
    );
  };
  return (
    <div className="navigation-inner" data-section={spaceMode ? "projects" : section}>
      <NavigationHeader onClose={onClose}>
        {spaceMode ? (
          <nav className="nav-mobile-switch" aria-label="Общая работа">
            <button
              type="button"
              className={sharedSection === "spaces" ? "selected" : ""}
              onClick={() => setSharedSection("spaces")}
            >
              <span className="nav-tab-title">Пространства</span>
            </button>
            <button
              type="button"
              className={sharedSection === "brainstorm" ? "selected" : ""}
              onClick={() => setSharedSection("brainstorm")}
            >
              <span className="nav-tab-title">Брейншторм</span>
            </button>
          </nav>
        ) : (
          <nav className="nav-mobile-switch" aria-label="Навигация по проектам">
            <button
              type="button"
              className={section === "projects" ? "selected" : ""}
              onClick={() => {
                setSection("projects");
                setQuery("");
              }}
            >
              <span className="nav-tab-title">
                Проекты <small>{folders.length}</small>
              </span>
              <ActivityBadge
                aggregate
                counts
                active={folders.filter((p) => summary(p).active > 0).length}
                waiting={
                  folders.filter(
                    (p) => summary(p).active > 0 && summary(p).active === summary(p).waiting,
                  ).length
                }
                unread={folders.filter((p) => summary(p).unread > 0).length}
              />
            </button>
            <button
              type="button"
              className={section === "threads" ? "selected" : ""}
              onClick={() => {
                setSection("threads");
                setQuery("");
                for (const p of standalone) void load(p.id);
              }}
            >
              <span className="nav-tab-title">
                Диалоги{" "}
                <small>
                  {standalone.reduce(
                    (sum, p) => sum + (groups[p.id]?.length ?? p.threadCount ?? 0),
                    doctorThreads.length,
                  )}
                </small>
              </span>
              <ActivityBadge
                aggregate
                counts
                active={standalone.reduce(
                  (sum, p) => sum + summary(p).active,
                  doctorThreads.filter(threadActive).length,
                )}
                waiting={standalone.reduce(
                  (sum, p) => sum + summary(p).waiting,
                  doctorThreads.filter((t) => detail(t).status === "waiting_approval").length,
                )}
                unread={standalone.reduce(
                  (sum, p) => sum + summary(p).unread,
                  doctorThreads.filter((t) => hasUnreadCompletion(detail(t))).length,
                )}
              />
            </button>
          </nav>
        )}
      </NavigationHeader>
      <div className="nav-scroll">
        {spaceMode && sharedSection === "spaces" && <SpaceCards spaces={spaces} query={query} />}
        {spaceMode && sharedSection === "brainstorm" && (
          <BrainstormCards spaces={spaces} query={query} />
        )}
        {(!spaceMode || (selectedSpace && sharedSection === "spaces")) && (
          <section className="nav-projects">
            <div className="nav-label">
              {spaceMode ? "Мои рабочие проекты" : "Проекты"}{" "}
              {!spaceMode && (
                <span className="nav-label-actions">
                  <button
                    type="button"
                    className="icon-button"
                    aria-label="Создать проект"
                    disabled={busy}
                    onClick={onNewProject}
                  >
                    <Icon name="plus" size={18} />
                  </button>
                </span>
              )}
            </div>
            {loading && !folders.length && (
              <p className="nav-empty" role="status">
                Подключаем твои проекты…
              </p>
            )}
            <PinnedList
              items={folders.filter((p) => matchesFolder(p) || groups[p.id]?.some(matchesThread))}
              active={(p) => summary(p).active > 0}
              recent={(p) => Date.parse(summary(p).activityAt || summary(p).updatedAt) || 0}
              storageKey={workDevice?.server ? "codex-server-projects" : "codex-projects"}
              searching={!!query.trim()}
              renderItem={(p) => renderProject(p)}
            />
            {query &&
              !folders.some((p) => matchesFolder(p) || groups[p.id]?.some(matchesThread)) && (
                <p className="nav-empty">Ничего не найдено</p>
              )}
            {!spaceMode && (
              <button
                type="button"
                className="nav-add-project"
                onClick={onNewProject}
                disabled={busy}
              >
                <Icon name="plus" size={16} />
                Новый проект
              </button>
            )}
          </section>
        )}
        {!spaceMode && (
          <section className="nav-threads">
            <div className="nav-label">Без проекта</div>
            <section className="standalone-thread-list" aria-label="Диалоги без проекта">
              <PinnedList
                items={[...doctorThreads, ...standalone.flatMap((p) => groups[p.id] ?? [])]
                  .filter(matchesThread)
                  .sort(
                    (a, b) =>
                      Number(
                        ["running", "starting", "waiting_approval"].includes(detail(b).status),
                      ) -
                        Number(
                          ["running", "starting", "waiting_approval"].includes(detail(a).status),
                        ) ||
                      Number(!!b.pinned) - Number(!!a.pinned) ||
                      compareThreadActivity(detail(a), detail(b)),
                  )}
                renderItem={renderThread}
                renderOthers={bySection}
                active={threadActive}
                recent={(t) => Date.parse(detail(t).activityAt || detail(t).updatedAt) || 0}
                storageKey={workDevice?.server ? "codex-server-threads" : "codex-threads"}
                searching={!!query.trim()}
              />
              {standalone.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className="nav-new-thread"
                  disabled={busy}
                  onClick={() => onNewThread(p.id)}
                >
                  <Icon name="plus" size={16} />
                  Новый диалог{standalone.length > 1 ? ` · ${p.machineName}` : ""}
                </button>
              ))}
            </section>
            {!standalone.length && !doctorThreads.length && (
              <p className="nav-empty">Чатов без проекта пока нет.</p>
            )}
          </section>
        )}
        {!spaceMode && archiveProjects.length > 0 && (
          <section className="server-archive" aria-label="Серверный архив">
            <button
              type="button"
              className="nav-new-thread server-archive-toggle"
              aria-expanded={archiveOpen}
              aria-controls={archiveId}
              onClick={() => {
                ++openRequest.current;
                setArchiveOpen((open) => !open);
              }}
            >
              <span className="project-chevron" data-open={archiveOpen}>
                <Icon name="chevron" size={16} />
              </span>
              Серверный архив
            </button>
            {archiveOpen && (
              <div id={archiveId}>
                {archiveProjects.filter((p) => !p.unassigned).map((p) => renderProject(p, true))}
                {archiveProjects
                  .filter((p) => p.unassigned)
                  .map((p) => (
                    <section
                      key={p.id}
                      className="standalone-thread-list"
                      aria-label="Архив: диалоги без проекта"
                    >
                      {archivedGroups[p.id]?.map((t) => renderThread(t, true))}
                    </section>
                  ))}
              </div>
            )}
          </section>
        )}
      </div>
      <div className="nav-bottom">
        <WorkspaceLinks onTasks={onPlan} onNotes={onNotebook} onPlans={onPlans}>
          <SpaceBell spaces={spaces} />
        </WorkspaceLinks>
        <NavigationFooter
          client={spaceMode ? "spaces" : "codex"}
          shared={spaces.enabled}
          workDevice={
            workDevice && {
              ...workDevice,
              toggle: () => {
                ++openRequest.current;
                setQuery("");
                setArchiveOpen(false);
                workDevice.toggle();
              },
            }
          }
          captureScope={
            selected && !selected.unassigned
              ? { client: "codex", projectId: selected.id, name: selected.name }
              : null
          }
          onClient={onClient}
          onSettings={onSettings}
          onRemote={onRemote}
        />
      </div>
    </div>
  );
}
