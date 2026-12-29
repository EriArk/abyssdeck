import type {
  GptConnection,
  GptConversation,
  GptFile,
  GptJob,
  GptModels,
  GptProject,
  NotebookLink,
  ProjectGpt,
  ResultCategory,
  ResultItem,
} from "@codex-web/shared";
import { isGptChatMessage, projectContextEnd, projectContextStart } from "@codex-web/shared";
import type { CSSProperties } from "react";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ActivityBadge } from "./ActivityBadge";
import type { ArtifactRequest } from "./ArtifactMarkdown";
import { AutoTextarea } from "./AutoTextarea";
import {
  accountLocalStorage as localStorage,
  accountSessionStorage as sessionStorage,
  workspaceMediaUrl,
} from "./accountStorage.ts";
import { api, messageOf } from "./api";
import { openContentSearch } from "./ContentSearch";
import { CopyButton } from "./CopyButton";
import { hasChatSelection } from "./chatSelection";
import { composerShortcut } from "./composerShortcut";
import { useDictation } from "./Dictation";
import { DownloadLink } from "./DownloadLink";
import { EntityMenu, type LibraryChange, libraryEvent } from "./EntityMenu";
import { GptImage } from "./GptImage";
import { GptMessageText as Text } from "./GptMessageText";
import { useGptNativeOperations } from "./GptNativeOperations";
import { GptProgress } from "./GptProgress";
import { GptProjectPending } from "./GptProjectContent";
import { GptResultHandoffs } from "./GptResultHandoffs";
import { beginGptHistory, gptCache, gptCacheEpoch, saveGptCache } from "./gptCache";
import { type GptCatalogPage, readGptNavigation } from "./gptCatalog";
import { gptLiveResults } from "./gptLiveResults";
import {
  currentGptProgress,
  gptJobUser,
  gptTurnProgress,
  historicalGptJob,
  mergeGptJobs,
  showGptJob,
  waitingGptJob,
} from "./gptState";
import { ImageGallery } from "./ImageGallery";
import { IssueCollect } from "./IssueDrawer";
import { Icon } from "./icons";
import { MessageNavigation } from "./MessageNavigation";
import { SpeechButton, useSpeechScope } from "./MessageSpeech";
import { NavigationDivider } from "./NavigationDivider";
import { NavigationFooter } from "./NavigationFooter";
import { NavigationHeader } from "./NavigationHeader";
import type { NotebookRequest, WorkspaceDestination } from "./Notebook";
import { type NotificationTarget, useNotificationPresence } from "./Notifications";
import { PaneDivider } from "./PaneDivider";
import { PinnedList } from "./PinnedList";
import { ProjectOverviewModal } from "./ProjectOverviewModal";
import { clearAcknowledgedSend, completePendingSend, pendingSendKey } from "./pendingSend";
import { ResultFeed } from "./ResultFeed";
import { uploadFile } from "./uploadFile";
import { useCompletionPosition } from "./useCompletionPosition";
import { useGptAttention } from "./useGptAttention";
import { useGptHistory } from "./useGptHistory";
import { useProjectDrawer } from "./useProjectDrawer";
import { useProjectSwipe } from "./useProjectSwipe";
import { useWorkspacePanels } from "./useWorkspacePanels";
import { useThreadReviews, WorkReviewLink } from "./WorkReviewLink";
import { rememberDestination, useWorkspaceCommandSource } from "./WorkspaceCommands";
import { WorkspaceLinks } from "./WorkspaceLinks";
import { gptSettingsChanged } from "./WorkspaceSettings";
import "./gpt.css";
import "./gpt-surface.css";

const isActive = (job: GptJob) => ["queued", "preparing", "running"].includes(job.status);
const outboxTitle = (job: GptJob) => job.text.slice(0, 60) || "Новая отправка";
const titles: Record<GptJob["status"], string> = {
  queued: "В очереди",
  preparing: "Подготовка сообщения",
  running: "GPT работает",
  idle: "Сообщение доставлено",
  completed: "Готово",
  failed: "Не отправлено",
  unknown: "Нужна проверка",
  cancelled: "Остановлено",
};
const Files = memo(function Files({ files }: { files: GptFile[] }) {
  if (!files.length) return null;
  return (
    <div className="gpt-files">
      {files.map((file) => (
        <DownloadLink
          key={file.id}
          href={file.url}
          name={file.name}
          className={`gpt-file-download${file.image ? "" : " is-file"}`}
        >
          {file.image ? (
            <GptImage src={file.url} alt={file.name} />
          ) : (
            <>
              <Icon name="file" />
              <span>{file.name}</span>
            </>
          )}
        </DownloadLink>
      ))}
    </div>
  );
});
function ResponseResults({
  text,
  files,
  onOpen,
  onArtifact,
}: {
  text: string;
  files: GptFile[];
  onOpen: (category: ResultCategory) => void;
  onArtifact: (source: string) => void;
}) {
  const demo = /(?:^|\n)(?:\x60{3}|~{3})html[ \t]*\r?\n[\s\S]*?\r?\n(?:\x60{3}|~{3})(?=\s|$)/i.test(
    text,
  );
  if (!files.length && !demo) return null;
  const category = files.some((file) => !file.image) ? "files" : files.length ? "images" : "demos";
  return (
    <>
      <ImageGallery>
        {files
          .filter((file) => file.image && !text.includes(file.url))
          .map((file) => (
            <span className="message-generated-image" key={file.id}>
              <button type="button" onClick={() => onArtifact(file.url)} aria-label={file.name}>
                <GptImage src={file.url} alt={file.name} />
              </button>
            </span>
          ))}
      </ImageGallery>
      <div className="message-file-links">
        {files
          .filter((file) => !file.image && !text.includes(file.url))
          .map((file) => (
            <button
              type="button"
              key={file.id}
              className="result-chip"
              onClick={() => onArtifact(file.url)}
            >
              <Icon name="file" size={16} />
              {file.name}
              <Icon name="chevron" size={14} />
            </button>
          ))}
      </div>
      {demo && (
        <button type="button" className="result-chip" onClick={() => onOpen(category)}>
          <Icon name="results" size={16} />
          Результаты ответа
          <Icon name="chevron" size={14} />
        </button>
      )}
    </>
  );
}
function cachedId() {
  try {
    return localStorage.getItem("gpt-conversation") ?? "";
  } catch {
    return "";
  }
}
export function GptWorkspace({
  activityHandoff,
  onActivityClear,
  projectChat,
  roomEndpoint,
  onPublishToRoom,
  onProjectChatChange,
  notificationTarget,
  onNotificationHandled,
  onCodex,
  onSpaces,
  navigation: navigationState,
  onCodexProject,
  onWorkspaceTarget,
  onNotebook,
  notebookOpen = false,
  workspaceDestination,
  settings,
  overlayOpen,
  onSettings,
  onRemote,
}: {
  activityHandoff?: import("@codex-web/shared").ActivityGptHandoff;
  onActivityClear?: () => void;
  projectChat?: ProjectGpt;
  roomEndpoint?: string;
  onPublishToRoom?: (text: string) => void;
  onProjectChatChange?: (value: ProjectGpt) => void;
  onCodex: () => void;
  onSpaces?: () => void;
  navigation?: { open: boolean; wide: boolean; onChange: (open: boolean) => void };
  onCodexProject?: (id: string, remote: boolean) => void;
  onWorkspaceTarget?: (target: NotebookLink) => void;
  onNotebook?: (request: NotebookRequest) => void;
  notebookOpen?: boolean;
  workspaceDestination?: WorkspaceDestination;
  settings: boolean;
  overlayOpen: boolean;
  onSettings: (open?: boolean) => void;
  onRemote: () => void;
  notificationTarget?: NotificationTarget;
  onNotificationHandled: (id: string) => void;
}) {
  const [overviewProject, setOverviewProject] = useState<GptProject | null>(() =>
    projectChat || roomEndpoint
      ? null
      : (gptCache.projects.find((p) => p.id === gptCache.location.overviewId) ?? null),
  );
  const connectionRequest = useRef(0);
  const [connectionError, setConnectionError] = useState("");
  const connectionRead = useRef<Promise<GptConnection> | null>(null);
  const connectionAbort = useRef<AbortController | null>(null);
  const readConnection = useCallback(() => {
    if (connectionRead.current) return connectionRead.current;
    const request = ++connectionRequest.current;
    const controller = new AbortController();
    connectionAbort.current = controller;
    const task = api<GptConnection>("/gpt/status", { signal: controller.signal })
      .then((next) => {
        if (request === connectionRequest.current && !controller.signal.aborted) {
          setConnection(next);
          setReady(next.canSend);
          if (next.state === "healthy") setConnectionError("");
        }
        return next;
      })
      .finally(() => {
        if (connectionRead.current === task) {
          connectionRead.current = null;
          connectionAbort.current = null;
        }
      });
    connectionRead.current = task;
    return task;
  }, []);
  useEffect(
    () => () => {
      connectionRequest.current++;
      connectionAbort.current?.abort();
      connectionRead.current = null;
    },
    [],
  );
  const [connection, setConnection] = useState<GptConnection | null>(null);
  const [checkingConnection, setCheckingConnection] = useState(false);
  const checkConnection = async () => {
    if (checkingConnection) return;
    connectionAbort.current?.abort();
    connectionRead.current = null;
    setCheckingConnection(true);
    const request = ++connectionRequest.current;
    try {
      const next = await api<GptConnection>("/gpt/reconnect", { method: "POST" });
      if (request === connectionRequest.current) {
        setConnection(next);
        setReady(next.canSend);
        if (next.state === "healthy") setConnectionError("");
      }
      if (next.canSend) {
        const catalog = await api<GptModels>("/gpt/models");
        setModels(catalog);
        setModel((old) =>
          catalog.models.some((item) => item.id === old) ? old : catalog.currentModel,
        );
        setEffort((old) =>
          catalog.efforts.some((item) => item.id === old) ? old : catalog.currentEffort,
        );
        gptCache.models = catalog;
      }
    } catch (e) {
      setConnectionError(messageOf(e));
    } finally {
      setCheckingConnection(false);
    }
  };
  const [items, setItems] = useState<GptConversation[]>(gptCache.items),
    [projects, setProjects] = useState<GptProject[]>(gptCache.projects),
    [offset, setOffset] = useState<number | null>(gptCache.offset);
  const [createdJob, setCreatedJob] = useState(() => {
    if (projectChat) return projectChat.jobId ?? "";
    try {
      return sessionStorage.getItem("gpt-created-job") || "";
    } catch {
      return "";
    }
  });
  const [sendingMessage, setSendingMessage] = useState<{
    scope: string;
    id: string;
    navigation: number;
    text: string;
    files: GptFile[];
  } | null>(null);
  const [selected, setSelected] = useState(() =>
    projectChat ? (projectChat.nativeId ?? "") : cachedId(),
  );
  const reviews = useThreadReviews("gpt", selected);
  const [live, setLive] = useState<{
    jobId: string;
    items: NonNullable<GptJob["progress"]>;
  } | null>(null);
  const [jobs, setJobs] = useState<GptJob[]>(gptCache.jobs),
    [models, setModels] = useState<GptModels | null>(gptCache.models),
    [model, setModel] = useState(gptCache.model),
    [effort, setEffort] = useState(gptCache.effort);
  const modelEfforts = models?.effortsByModel?.[model] ?? models?.efforts ?? [];
  const modelLabel = models?.models.find((m) => m.id === model)?.label ?? "Модель";
  const effortLabel = modelEfforts.find((e) => e.id === effort)?.label ?? "Мощность";
  useEffect(() => {
    const choices = models?.effortsByModel?.[model];
    if (choices?.length && !choices.some((e) => e.id === effort)) setEffort(choices[0]!.id);
  }, [models, model, effort]);
  const [text, setText] = useState(""),
    [files, setFiles] = useState<GptFile[]>([]),
    [busy, setBusy] = useState(false),
    [uploading, setUploading] = useState(false),
    [uploadProgress, setUploadProgress] = useState("");
  const [loadNotice, setLoadNotice] = useState("");
  const [notice, setNotice] = useState(""),
    [localDrawer, setLocalDrawer] = useState(false),
    [view, setView] = useState<"chat" | "results" | "overview">(() =>
      projectChat || roomEndpoint ? "chat" : gptCache.location.view,
    );
  const drawer = navigationState?.open ?? localDrawer;
  const wide = navigationState?.wide ?? window.innerWidth >= 1100;
  const setDrawer = navigationState?.onChange ?? setLocalDrawer;
  useEffect(() => {
    if (projectChat || roomEndpoint) return;
    gptCache.location = { view, overviewId: overviewProject?.id ?? "" };
    saveGptCache();
  }, [view, overviewProject, projectChat, roomEndpoint]);
  const [search] = useState(""),
    [ready, setReady] = useState(false),
    [rightHidden, setRightHidden] = useState(false);
  const [navCollapsed, setNavCollapsed] = useState(false);
  const [rightWidth, setRightWidth] = useState(() => {
    try {
      const saved = Number(localStorage.getItem("gpt-right-width"));
      return saved >= 28 && saved <= 55 ? saved : 34;
    } catch {
      return 34;
    }
  });
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const root = useRef<HTMLDivElement>(null),
    drawerRef = useProjectDrawer(drawer),
    input = useRef<HTMLInputElement>(null),
    messageList = useRef<HTMLDivElement>(null),
    userScrollUntil = useRef(0);
  useWorkspacePanels(root, navCollapsed, rightHidden);
  const selectedRef = useRef(selected),
    sending = useRef(false),
    draftLoaded = useRef(""),
    skipDraftSave = useRef(false),
    navigationVersion = useRef(0);
  const draftScope = projectChat
    ? `${roomEndpoint ? "brainstorm" : "project"}:${projectChat.projectId}:${projectChat.revision}`
    : selected || (createdJob ? "job:" + createdJob : "");
  const draftScopeRef = useRef(draftScope);
  draftScopeRef.current = draftScope;
  const previousJobs = useRef<GptJob[]>(gptCache.jobs);
  const {
    messages,
    before,
    loading,
    ready: historyReady,
    stale: historyStale,
    revalidating,
    scroll,
    sticky,
    history,
    rememberScroll,
    contextMessage,
    hasNewer,
    error: historyNotice,
    revision: historyRevision,
  } = useGptHistory(selected);
  const nativeOperations = useGptNativeOperations(
    selected,
    { model, effort },
    (id) => {
      if (selectedRef.current === id) void history(id, undefined, true).catch(() => {});
    },
    (id) => {
      if (!roomEndpoint && projectChat && id !== selectedRef.current) {
        void api<ProjectGpt>(`/projects/${encodeURIComponent(projectChat.projectId)}/gpt`, {
          method: "PUT",
          body: { nativeId: id || null, revision: projectChat.revision },
        })
          .then((value) => onProjectChatChange?.(value))
          .catch((e) => setNotice(messageOf(e)));
        return;
      }
      choose(id);
      void catalog().catch(() => {});
    },
  );
  selectedRef.current = selected;
  useProjectSwipe(drawerRef, drawer, () => setDrawer(false), "close");
  useProjectSwipe(root, !projectChat && !drawer && !settings && !overlayOpen && !notebookOpen, () =>
    setDrawer(true),
  );
  const action = useCallback(async (fn: () => Promise<void>) => {
    const version = navigationVersion.current;
    try {
      await fn();
    } catch (e) {
      if (navigationVersion.current === version) setNotice(messageOf(e));
    }
  }, []);
  const catalogVersion = useRef(0);
  const catalogDepth = useRef(gptCache.catalogDepth);
  const catalogFlight = useRef<{ version: number; promise: Promise<void> } | null>(null);
  const catalogMounted = useRef(true);
  useEffect(() => {
    catalogMounted.current = true;
    return () => {
      catalogMounted.current = false;
      catalogVersion.current++;
    };
  }, []);
  const [catalogLoaded, setCatalogLoaded] = useState(gptCache.catalogAt > 0);
  const catalog = useCallback(async (append = false, next = 0, force = true) => {
    if (!catalogMounted.current) return;
    // Slow reads are shared, never replaced by the next polling tick. A local
    // mutation invalidates their result and gets a fresh read after they settle.
    while (catalogFlight.current) {
      const pending = catalogFlight.current;
      await pending.promise;
      if (!catalogMounted.current) return;
      if (pending.version === catalogVersion.current && (!append || next <= catalogDepth.current))
        return;
    }
    if (!append && !force && Date.now() - gptCache.catalogAt < 30000) return;
    const version = catalogVersion.current;
    const epoch = gptCacheEpoch();
    const promise = (async () => {
      const data = await readGptNavigation(
        (offset) => api<GptCatalogPage>("/gpt/conversations?offset=" + offset),
        () => api<{ items: GptProject[]; conversations: GptConversation[] }>("/gpt/projects"),
        Math.max(catalogDepth.current, append ? next : 0),
      );
      if (
        !catalogMounted.current ||
        version !== catalogVersion.current ||
        epoch !== gptCacheEpoch()
      )
        return;
      catalogDepth.current = data.lastOffset;
      gptCache.catalogDepth = data.lastOffset;
      gptCache.catalogAt = gptCache.projectsAt = Date.now();
      setCatalogLoaded(true);
      setLoadNotice("");
      setItems(data.items);
      setProjects(data.projects);
      setOffset(data.nextOffset);
    })();
    const flight = { version, promise };
    catalogFlight.current = flight;
    try {
      await promise;
    } finally {
      if (catalogFlight.current === flight) catalogFlight.current = null;
    }
  }, []);
  useEffect(() => {
    const refresh = () => catalog();
    const changed = (event: Event) => {
      const d = (event as CustomEvent<LibraryChange>).detail;
      if (d.client !== "gpt") return;
      catalogVersion.current++;
      const patch = {
        ...(d.action === "rename" ? { title: d.name, name: d.name } : {}),
        ...(d.action === "pin" ? { pinned: d.value } : {}),
        ...(d.action === "archive" ? { archived: d.value } : {}),
        ...(d.action === "delete" ? { deleted: true } : {}),
      };
      if (d.kind === "thread")
        setItems((old) => old.map((t) => (t.id === d.id ? { ...t, ...patch } : t)));
      else setProjects((old) => old.map((p) => (p.id === d.id ? { ...p, ...patch } : p)));
      if (
        (d.action === "delete" || (d.action === "archive" && d.value)) &&
        (d.id === selectedRef.current ||
          (d.kind === "project" &&
            items.some((t) => t.id === selectedRef.current && t.projectId === d.id)))
      )
        setSelected("");
      void refresh().catch(() => {});
    };
    const visible = () => {
      if (!document.hidden) void refresh().catch(() => {});
    };
    window.addEventListener(libraryEvent, changed);
    window.addEventListener(gptSettingsChanged, visible);
    document.addEventListener("visibilitychange", visible);
    window.addEventListener("pageshow", visible);
    window.addEventListener("online", visible);
    const timer = setInterval(visible, 30000);
    return () => {
      window.removeEventListener(libraryEvent, changed);
      window.removeEventListener(gptSettingsChanged, visible);
      document.removeEventListener("visibilitychange", visible);
      window.removeEventListener("pageshow", visible);
      window.removeEventListener("online", visible);
      clearInterval(timer);
    };
  }, [catalog, items]);
  useEffect(() => {
    let disposed = false,
      attempt = 0;
    let retry: ReturnType<typeof setTimeout>;
    const load = async () => {
      // Navigation failures belong to navigation, never to the active send.
      try {
        await catalog(false, 0, false);
        if (disposed) return;
        setLoadNotice("");
      } catch (error) {
        if (disposed) return;
        attempt++;
        if (attempt >= 3) {
          setLoadNotice("Не удалось обновить список диалогов.");
          return;
        }
        // Only read catalog/settings metadata again; never repeat an action or send.
        retry = setTimeout(() => void load(), Math.min(15000, attempt * 2000));
      }
    };
    void readConnection().catch(() => {});
    void load();
    return () => {
      disposed = true;
      clearTimeout(retry);
    };
  }, [catalog, readConnection]);
  const projectEmbedded = !!projectChat;
  useLayoutEffect(() => {
    try {
      if (!projectEmbedded) {
        if (selected) localStorage.setItem("gpt-conversation", selected);
        else localStorage.removeItem("gpt-conversation");
      }
      const draft = JSON.parse(sessionStorage.getItem("gpt-draft-" + draftScope) ?? "{}");
      setText(typeof draft.text === "string" ? draft.text : "");
      setFiles(Array.isArray(draft.files) ? draft.files : []);
    } catch {
      setText("");
      setFiles([]);
    }
    draftLoaded.current = draftScope;
    skipDraftSave.current = true;
    try {
      if (!projectEmbedded) {
        if (!selected && createdJob) sessionStorage.setItem("gpt-created-job", createdJob);
        else sessionStorage.removeItem("gpt-created-job");
      }
    } catch {}
  }, [selected, createdJob, draftScope, projectEmbedded]);
  useEffect(() => {
    if (skipDraftSave.current) {
      skipDraftSave.current = false;
      return;
    }
    if (draftLoaded.current === draftScope)
      try {
        sessionStorage.setItem("gpt-draft-" + draftScope, JSON.stringify({ text, files }));
        clearAcknowledgedSend("gpt:" + draftScope);
      } catch {
        /* Optional draft cache. */
      }
  }, [draftScope, text, files]);
  useEffect(() => {
    let disposed = false,
      timer: ReturnType<typeof setTimeout>;
    const controller = new AbortController();
    // A cursor belongs to this mounted scope, not the cached presentation.
    // Reopening must hydrate full jobs even if summaries arrived elsewhere.
    let polling = false,
      stamp = 0,
      snapshot = true;
    const poll = async () => {
      if (polling || disposed) return;
      clearTimeout(timer);
      polling = true;
      const full = snapshot;
      snapshot = false;
      let failed = false;
      try {
        const query = new URLSearchParams({ after: String(full ? 0 : stamp) });
        if (selected) query.set("nativeId", selected);
        if (createdJob) query.set("watch", createdJob);
        const data = await api<{ items: GptJob[]; stamp: number; live?: typeof live }>(
          "/gpt/jobs?" + query,
          {
            signal: controller.signal,
            timeoutMs: 15000,
          },
        );
        if (disposed) return;
        stamp = data.stamp;
        if (data.live?.items.length) setLive(data.live);
        const completed = data.items.some(
          (job) =>
            job.status === "completed" &&
            previousJobs.current.some(
              (old) => old.id === job.id && (isActive(old) || old.status === "unknown"),
            ),
        );
        setJobs((old) => mergeGptJobs(old, data.items));
        previousJobs.current = mergeGptJobs(previousJobs.current, data.items);
        if (completed) {
          void catalog().catch(() => {});
          if (selectedRef.current && !gptCache.chats[selectedRef.current]?.contextMessage)
            void history(selectedRef.current, undefined, true).catch(() => {});
        }
      } catch {
        /* The composer reports network errors; polling resumes after reconnect. */
        failed = true;
        snapshot ||= full;
      }
      polling = false;
      if (!disposed)
        timer = setTimeout(poll, snapshot && !failed ? 0 : document.hidden ? 5000 : 1200);
    };
    void poll();
    const resume = () => {
      if (!document.hidden) {
        // Coalesce recovery events without losing one during an in-flight read.
        snapshot = true;
        void poll();
      }
    };
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("focus", resume);
    window.addEventListener("pageshow", resume);
    window.addEventListener("online", resume);
    return () => {
      disposed = true;
      clearTimeout(timer);
      controller.abort();
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("focus", resume);
      window.removeEventListener("pageshow", resume);
      window.removeEventListener("online", resume);
    };
  }, [catalog, history, selected, createdJob]);
  useEffect(() => {
    Object.assign(gptCache, { jobs, items, projects, models, model, effort, offset });
    saveGptCache();
  }, [jobs, items, projects, models, model, effort, offset]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: Scroll refs returned by the history hook are stable.
  useEffect(() => {
    if (!messageList.current) return;
    const observer = new ResizeObserver(() => {
      if (sticky.current && scroll.current && !hasChatSelection(scroll.current))
        scroll.current.scrollTop = scroll.current.scrollHeight;
    });
    observer.observe(messageList.current);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    let disposed = false;
    const refresh = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const next = await readConnection();
        if (!disposed) return next;
      } catch {
        /* Current drafts remain editable through a transient Hub outage. */
      }
    };
    const changed = async () => {
      const next = await refresh();
      if (!next?.canSend || disposed) return;
      try {
        const value = await api<GptModels>("/gpt/models");
        if (disposed) return;
        setModels(value);
        gptCache.models = value;
        setModel((old) => (value.models.some((m) => m.id === old) ? old : value.currentModel));
        setEffort((old) => (value.efforts.some((e) => e.id === old) ? old : value.currentEffort));
      } catch {
        /* A later explicit check can refresh model availability. */
      }
    };
    const interval = setInterval(() => void refresh(), 10000);
    window.addEventListener(gptSettingsChanged, changed);
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("online", refresh);
    window.addEventListener("pageshow", refresh);
    return () => {
      disposed = true;
      clearInterval(interval);
      window.removeEventListener("online", refresh);
      window.removeEventListener("pageshow", refresh);
      window.removeEventListener(gptSettingsChanged, changed);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [readConnection]);
  useEffect(() => {
    let disposed = false;
    let retry: ReturnType<typeof setTimeout>;
    // Choices are independent of history, navigation and the slower connection probe.
    // Refresh saved choices quietly without replacing a still-valid user selection.
    let attempts = 0,
      loading = false,
      needsRetry = true;
    const load = () => {
      if (disposed || document.hidden || loading || !needsRetry) return;
      clearTimeout(retry);
      loading = true;
      void api<GptModels>("/gpt/models")
        .then((next) => {
          if (disposed) return;
          needsRetry = false;
          setModels(next);
          gptCache.models = next;
          setModel((old) =>
            next.models.some((item) => item.id === old) ? old : next.currentModel,
          );
          setEffort((old) =>
            [...next.efforts, ...Object.values(next.effortsByModel ?? {}).flat()].some(
              (item) => item.id === old,
            )
              ? old
              : next.currentEffort,
          );
        })
        .catch(() => {
          attempts++;
          if (!disposed && !document.hidden)
            retry = setTimeout(load, Math.min(60000, 5000 * 2 ** Math.min(attempts - 1, 4)));
        })
        .finally(() => {
          loading = false;
        });
    };
    const resume = () => {
      clearTimeout(retry);
      if (!document.hidden) load();
    };
    load();
    window.addEventListener("online", resume);
    window.addEventListener("pageshow", resume);
    document.addEventListener("visibilitychange", resume);
    return () => {
      disposed = true;
      clearTimeout(retry);
      window.removeEventListener("online", resume);
      window.removeEventListener("pageshow", resume);
      document.removeEventListener("visibilitychange", resume);
    };
  }, []);
  const currentJobs = jobs
    .filter((job) => !job.dismissed)
    .filter((job) => (selected ? job.nativeId === selected : job.id === createdJob))
    .sort((a, b) => a.createdAt - b.createdAt);
  const liveRequestResults = useMemo(
    () => gptLiveResults(selected, messages, jobs, live),
    [selected, messages, jobs, live],
  );
  const active = currentJobs.find(isActive);
  const awaitingReply = currentJobs.find((job) => job.status === "unknown" && !job.error);
  const progressJob = currentGptProgress(currentJobs);
  const turnProgress = gptTurnProgress(messages, progressJob, currentJobs);
  const externalReply =
    !contextMessage &&
    !hasNewer &&
    !historyStale &&
    !historyNotice &&
    turnProgress.external &&
    turnProgress.pending;
  const cachedProgress =
    liveRequestResults.find((item) => item.turnId === turnProgress.userId)?.payload.steps ??
    turnProgress.items;
  const historicalJobs = new Set(
    currentJobs
      .filter((job) =>
        historicalGptJob(
          job,
          messages,
          !historyReady || historyStale || !!historyNotice || !!contextMessage || !!hasNewer,
          currentJobs,
        ),
      )
      .map((job) => job.id),
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: New content scrolls only while the reader follows the latest reply.
  useLayoutEffect(() => {
    if (sticky.current && scroll.current && !hasChatSelection(scroll.current))
      scroll.current.scrollTop = scroll.current.scrollHeight;
  }, [messages, currentJobs.map((j) => j.answer + j.status).join("")]);
  const choose = (id: string, jobId = "") => {
    if (id && !projectChat && !roomEndpoint)
      rememberDestination({ client: "gpt", kind: "thread", id });
    navigationVersion.current++;
    rememberScroll();
    setCreatedJob(jobId);
    setSelected(id);
    setWorkspaceResult("");
    setDrawer(false);
    setView("chat");
    setNotice("");
  };
  useEffect(() => {
    if (!selected && createdJob && jobs.some((job) => job.id === createdJob && job.dismissed)) {
      try {
        sessionStorage.removeItem("gpt-draft-job:" + createdJob);
      } catch {}
      navigationVersion.current++;
      setCreatedJob("");
    }
  }, [selected, createdJob, jobs]);
  const handledWorkspace = useRef(0);
  const [workspaceResult, setWorkspaceResult] = useState("");
  const [artifactRequest, setArtifactRequest] = useState<ArtifactRequest | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: A new explicit destination navigates once and never reacquires a writer.
  useEffect(() => {
    if (!workspaceDestination || handledWorkspace.current === workspaceDestination.version) return;
    handledWorkspace.current = workspaceDestination.version;
    const t = workspaceDestination.target;
    const id = t.threadId ?? (t.kind === "thread" ? t.id : "");
    if (id) {
      choose(id);
      if (t.messageId) void history(id, undefined, true, t.messageId).catch(() => {});
      if (t.kind === "result") {
        setWorkspaceResult(t.id);
        setView("results");
        setRightHidden(false);
      }
    } else if (t.kind === "project") {
      setExpanded((old) => new Set([...old, t.id]));
      setDrawer(true);
    }
  }, [workspaceDestination]);
  useEffect(() => {
    if (!contextMessage || loading) return;
    const frame = requestAnimationFrame(() => {
      const target = scroll.current?.querySelector<HTMLElement>(
        `[data-message="${CSS.escape(contextMessage)}"]`,
      );
      target?.scrollIntoView({ block: "center" });
      target?.classList.add("message-focus");
    });
    return () => cancelAnimationFrame(frame);
  }, [contextMessage, loading, scroll]);
  const notebookContext = (): NotebookRequest => {
    const c = items.find((c) => c.id === selected),
      p = projects.find((p) => p.id === c?.projectId);
    return {
      scope: p ? { client: "gpt", projectId: p.id, name: p.name } : null,
      target: selected
        ? {
            client: "gpt",
            kind: "thread",
            id: selected,
            threadId: selected,
            title: c?.title || "Диалог GPT",
            projectId: p?.id,
          }
        : undefined,
    };
  };
  const openNotebook = (mode: "notes" | "tasks" | "plans" | "reports" = "notes") => {
    setDrawer(false);
    onSettings(false);
    onNotebook?.({ ...notebookContext(), mode, allProjects: true });
  };
  useWorkspaceCommandSource(
    "gpt",
    !projectChat && !roomEndpoint
      ? {
          client: "gpt",
          projectId: items.find((c) => c.id === selected)?.projectId,
          actions: {
            "new-chat": () => choose(""),
            ...(selected
              ? {
                  results: () => {
                    setView("results");
                    setRightHidden(false);
                    setDrawer(false);
                  },
                }
              : {}),
            notes: () => openNotebook(),
            tasks: () => openNotebook("tasks"),
            plans: () => openNotebook("plans"),
            "content-search": () => {
              setDrawer(false);
              openContentSearch({
                client: "gpt",
                threadId: selected,
                projectId: items.find((c) => c.id === selected)?.projectId,
              });
            },
          },
        }
      : null,
  );
  const composer = useRef<HTMLTextAreaElement>(null);
  // Enqueueing is durable on the Hub and does not depend on rendering history here.
  const sendReady = ready && !!model;
  const preparingSend =
    (!sendReady || (!!selected && !historyReady)) &&
    !loadNotice &&
    !historyNotice &&
    (!connection || connection.canSend || checkingConnection);
  const send = async (dictated?: string) => {
    const value =
      (dictated ?? text) ||
      (activityHandoff ? "Что изменилось и на что стоит обратить внимание в этом проекте?" : "");
    if (
      (dictation.locked && dictated === undefined) ||
      sending.current ||
      uploading ||
      !sendReady ||
      nativeOperations.sendBlocked ||
      (!value.trim() && !files.length)
    )
      return;
    const version = navigationVersion.current,
      sourceDraft = draftScope;
    sending.current = true;
    setBusy(true);
    setNotice("");
    const replaced = selected
      ? undefined
      : currentJobs.find(
          (job) =>
            job.id === createdJob &&
            !job.nativeId &&
            ["failed", "cancelled", "completed"].includes(job.status),
        );
    const body = {
        nativeId: selected || null,
        text: value,
        files: files.map((f) => f.id),
        model,
        effort,
        ...(replaced ? { replacesJobId: replaced.id } : {}),
        ...(projectChat ? { revision: projectChat.revision } : {}),
      },
      signature = JSON.stringify(activityHandoff ? { body, handoff: activityHandoff.id } : body);
    const receiptScope = "gpt:" + sourceDraft;
    try {
      const key = pendingSendKey(receiptScope, signature);
      setSendingMessage({
        scope: sourceDraft,
        id: key,
        navigation: version,
        text: value,
        files: [...files],
      });
      sticky.current = true;
      const data = await api<{ job: GptJob }>(
        activityHandoff
          ? `/team/activity-handoffs/${encodeURIComponent(activityHandoff.id)}/send`
          : projectChat
            ? `${roomEndpoint ?? `/projects/${encodeURIComponent(projectChat.projectId)}/gpt`}/send`
            : "/gpt/send",
        {
          method: "POST",
          body,
          key,
        },
      );
      completePendingSend(receiptScope, key);
      if (activityHandoff) onActivityClear?.();
      try {
        const key = "gpt-draft-" + sourceDraft;
        const saved = JSON.parse(sessionStorage.getItem(key) ?? "{}");
        if (
          saved.text === body.text &&
          JSON.stringify((saved.files ?? []).map((f: GptFile) => f.id)) ===
            JSON.stringify(body.files)
        ) {
          sessionStorage.removeItem(key);
          clearAcknowledgedSend(receiptScope);
        }
      } catch {}
      if (!selected && navigationVersion.current === version) setCreatedJob(data.job.id);
      setJobs((old) => [
        data.job,
        ...old
          .filter((j) => j.id !== data.job.id)
          .map((job) =>
            job.id === replaced?.id
              ? { ...job, dismissed: true, text: "", files: [], answer: "", assets: [] }
              : job,
          ),
      ]);
      if (navigationVersion.current === version) {
        setText("");
        setFiles([]);
        sticky.current = true;
        if (contextMessage && selected) void history(selected, undefined, true).catch(() => {});
      }
    } catch (e) {
      if (navigationVersion.current === version) setNotice(messageOf(e));
    } finally {
      setSendingMessage(null);
      sending.current = false;
      setBusy(false);
    }
  };
  const attach = async (list: FileList | null) => {
    if (!list) return;
    const sourceDraft = draftScope,
      version = navigationVersion.current;
    setUploading(true);
    setNotice("");
    try {
      if (files.length + list.length > 8) throw Error("До 8 файлов на сообщение.");
      for (const file of Array.from(list)) {
        const data = await uploadFile<GptFile>(file, { kind: "gpt" }, (bytes, total) => {
          if (navigationVersion.current === version)
            setUploadProgress(`${file.name}: ${Math.floor((bytes / total) * 100)}%`);
        });
        if (navigationVersion.current === version && draftScopeRef.current === sourceDraft)
          setFiles((old) => [...old, data.file]);
        else
          try {
            const key = "gpt-draft-" + sourceDraft,
              draft = JSON.parse(sessionStorage.getItem(key) ?? "{}");
            sessionStorage.setItem(
              key,
              JSON.stringify({ ...draft, files: [...(draft.files ?? []), data.file] }),
            );
          } catch {}
      }
    } catch (e) {
      setNotice(messageOf(e));
    } finally {
      setUploading(false);
      setUploadProgress("");
      if (input.current) input.current.value = "";
    }
  };

  useNotificationPresence(
    "gpt",
    selected || createdJob,
    view === "chat" &&
      !overviewProject &&
      !drawer &&
      !settings &&
      !overlayOpen &&
      !notebookOpen &&
      !contextMessage,
  );
  const handledNotification = useRef("");
  useEffect(() => {
    if (!notificationTarget || handledNotification.current === notificationTarget.id) return;
    handledNotification.current = notificationTarget.id;
    // Persist before consuming the URL; an immediate PWA reload must reopen this target.
    try {
      localStorage.setItem("codex-client", "gpt");
      if (notificationTarget.nativeId)
        localStorage.setItem("gpt-conversation", notificationTarget.nativeId);
      else localStorage.removeItem("gpt-conversation");
      if (!notificationTarget.nativeId && notificationTarget.jobId)
        sessionStorage.setItem("gpt-created-job", notificationTarget.jobId);
      else sessionStorage.removeItem("gpt-created-job");
      onNotificationHandled(notificationTarget.id);
    } catch {
      /* Keep the notification URL when browser storage is unavailable. */
    }
    navigationVersion.current++;
    rememberScroll();
    setCreatedJob(notificationTarget.nativeId ? "" : notificationTarget.jobId || "");
    setSelected(notificationTarget.nativeId || "");
    setDrawer(false);
    onSettings(false);
    setView("chat");
    setNotice("");
  }, [notificationTarget, rememberScroll, onNotificationHandled, onSettings, setDrawer]);
  const pendingNew = jobs.find((job) => !selected && job.nativeId && job.id === createdJob);
  // biome-ignore lint/correctness/useExhaustiveDependencies: Carry the current draft only when this job acquires its native chat.
  useEffect(() => {
    if (pendingNew?.nativeId) {
      try {
        if (!projectChat)
          sessionStorage.setItem(
            "gpt-draft-" + pendingNew.nativeId,
            JSON.stringify({ text, files }),
          );
      } catch {}
      // Keep the live completion scope through late native identity assignment.
      // Explicit navigation clears createdJob in choose(); reload restores the native id.
      setSelected(pendingNew.nativeId);
    }
  }, [pendingNew?.nativeId]);
  const [resultOverlay, setResultOverlay] = useState(false);
  const speechScope = `gpt:${selected || createdJob}`;
  const dictation = useDictation(
    "gpt:" + draftScope,
    view === "chat" &&
      !overviewProject &&
      !notebookOpen &&
      !settings &&
      !drawer &&
      !overlayOpen &&
      !resultOverlay &&
      !busy &&
      sendReady,
    text,
    setText,
    100000,
    (text) => send(text),
  );
  useSpeechScope(
    speechScope,
    view === "chat" &&
      !overviewProject &&
      !notebookOpen &&
      !settings &&
      !drawer &&
      !overlayOpen &&
      !resultOverlay,
  );
  const [resultCategory, setResultCategory] = useState<ResultCategory>("files");
  const [resultFocusVersion, setResultFocusVersion] = useState(0);
  const openResults = (category: ResultCategory = "files") => {
    setArtifactRequest(null);
    setWorkspaceResult("");
    setResultCategory(category);
    setResultFocusVersion((v) => v + 1);
    setRightHidden(false);
    setView("results");
  };
  const openArtifact = (source: string, files: GptFile[], messageId: string) => {
    const scope = selected || createdJob;
    const sourceMessage = messages.find((message) =>
      message.files.some((file) => file.url === source),
    );
    const file =
      files.find((item) => item.url === source) ??
      sourceMessage?.files.find((file) => file.url === source);
    openResults();
    setArtifactRequest(
      file
        ? {
            scope,
            result: {
              id: file.id,
              turnId: sourceMessage?.id ?? messageId,
              type: file.image ? "image" : "file",
              title: file.name,
              createdAt: new Date().toISOString(),
              payload: { url: file.url, mime: file.mime, bytes: file.bytes },
            },
          }
        : {
            scope,
            endpoint: `/gpt/conversations/${encodeURIComponent(selected)}/results/reveal`,
            reference: { source, messageId },
          },
    );
  };
  const citationFilesRef = useRef<GptFile[]>([]);
  const nextCitationFiles = messages.flatMap((message) => message.files);
  // Live text/history updates must not invalidate every message's Markdown cache.
  if (JSON.stringify(nextCitationFiles) !== JSON.stringify(citationFilesRef.current))
    citationFilesRef.current = nextCitationFiles;
  const citationFiles = citationFilesRef.current;
  const completionLocked = useCompletionPosition({
    scope: createdJob || selected,
    enabled:
      view === "chat" &&
      !drawer &&
      !settings &&
      !overviewProject &&
      !notebookOpen &&
      !overlayOpen &&
      !contextMessage &&
      !hasNewer,
    following: sticky,
    scroller: scroll,
    content: messageList,
    entries: currentJobs.map((job) => {
      const user = gptJobUser(job, messages);
      const subsequent = user >= 0 ? messages.slice(user + 1) : [];
      const nextUser = subsequent.findIndex((m) => m.role === "user");
      const answer = (nextUser >= 0 ? subsequent.slice(0, nextUser) : subsequent).findLast(
        (m) => m.role === "assistant",
      );
      return {
        id: job.id,
        active: job.status === "preparing" || job.status === "running",
        complete: job.status === "completed",
        target: answer?.id ?? "job:" + job.id,
      };
    }),
  });
  const [restoreConflict, setRestoreConflict] = useState("");
  const [recoveryBusy, setRecoveryBusy] = useState("");
  const dismissRecovery = async (job: GptJob) => {
    const data = await api<{ job: GptJob }>("/gpt/jobs/" + job.id + "/dismiss", {
      method: "POST",
      body: { confirm: true },
    });
    sticky.current = false;
    setJobs((old) => mergeGptJobs(old, [data.job]));
  };
  const recoverJob = async (job: GptJob, replace = false) => {
    if (recoveryBusy) return;
    const target = projectChat ? draftScope : (job.nativeId ?? "");
    const contextEnd =
      projectChat && job.text.startsWith(projectContextStart)
        ? job.text.indexOf(projectContextEnd)
        : -1;
    const restoredText =
      contextEnd >= 0 ? job.text.slice(contextEnd + projectContextEnd.length) : job.text;
    let draft = { text, files };
    if (target !== draftScope) {
      try {
        draft = JSON.parse(
          sessionStorage.getItem("gpt-draft-" + target) ?? '{"text":"","files":[]}',
        );
      } catch {
        setNotice("Не удалось прочитать черновик. Попробуй ещё раз.");
        return;
      }
    }
    const different = (value: { text: string; files: GptFile[] }) =>
      (!!value.text || !!value.files?.length) &&
      (value.text !== restoredText ||
        JSON.stringify((value.files ?? []).map((f) => f.id)) !==
          JSON.stringify(job.files.map((f) => f.id)));
    if (!replace && (different(draft) || (target !== draftScope && different({ text, files })))) {
      setRestoreConflict(job.id);
      return;
    }
    // Persist the exact draft before dismissing its recovery card. A late reply
    // only updates that card and never overwrites a newly selected chat/draft.
    try {
      sessionStorage.setItem(
        "gpt-draft-" + target,
        JSON.stringify({ text: restoredText, files: job.files }),
      );
    } catch {
      setNotice("Не удалось сохранить черновик. Сообщение осталось в чате.");
      return;
    }
    if (target !== draftScope) choose(target);
    setText(restoredText);
    setFiles(job.files);
    setRestoreConflict("");
    setRecoveryBusy(job.id);
    try {
      await dismissRecovery(job);
    } catch (e) {
      setNotice(messageOf(e));
    } finally {
      setRecoveryBusy("");
    }
  };
  const jobElements = currentJobs
    .filter((job) =>
      showGptJob(
        job,
        messages,
        Date.now(),
        currentJobs,
        !historyReady || historyStale || !!historyNotice,
      ),
    )
    .map((job) => {
      const issueSource = job.nativeId
        ? {
            client: "gpt" as const,
            threadId: job.nativeId,
            messageId: job.id,
            projectId: roomEndpoint ? undefined : projectChat?.projectId,
          }
        : undefined;
      const nativeUser = gptJobUser(job, messages) >= 0;
      const answerInHistory =
        !!job.answer &&
        !job.assets.length &&
        !!job.progress?.length &&
        messages
          .filter(
            (message) =>
              message.role === "assistant" && job.progress?.some((step) => step.id === message.id),
          )
          .map((message) => message.text)
          .join("\n\n") === job.answer;
      return (
        <section className="gpt-job" key={job.id}>
          {!nativeUser && (
            <article className="message user" data-chat-message={"job-user:" + job.id}>
              <div className="message-header">
                <span className="avatar" aria-hidden="true">
                  Я
                </span>
                <b>Вы</b>
                <small>
                  {job.status === "unknown" && !job.error
                    ? "Подтверждаем отправку"
                    : job.status === "queued" && !waitingGptJob(job, jobs)
                      ? "Отправляется"
                      : titles[job.status]}
                </small>
                <CopyButton text={job.text} />
              </div>
              <div className="message-body">
                <Text value={job.text} />
                <Files files={job.files} />
              </div>
            </article>
          )}
          {!answerInHistory &&
            job.status === "completed" &&
            (job.answer || job.assets.length > 0) && (
              <article
                className="message assistant"
                data-message={"job:" + job.id}
                data-chat-message={"job:" + job.id}
              >
                <div className="message-header">
                  <span className="avatar" aria-hidden="true">
                    G
                  </span>
                  <b>GPT</b>
                  <span className="message-actions">
                    <SpeechButton id={`${speechScope}:job-${job.id}`} text={job.answer} />
                    {issueSource && job.answer.trim() && (
                      <IssueCollect
                        text={job.answer}
                        source={issueSource}
                        targetId={roomEndpoint ? undefined : projectChat?.projectId}
                      />
                    )}
                    <CopyButton text={job.answer} />
                  </span>
                </div>
                <div className="message-body">
                  {(job.answerMessages ?? [{ id: job.id, text: job.answer }]).map((part) => (
                    <Text
                      key={part.id}
                      richReferences={part.richReferences}
                      value={part.text}
                      rich
                      citationFiles={citationFiles}
                      issueSource={issueSource}
                      onArtifact={(source) => openArtifact(source, job.assets, job.id)}
                    />
                  ))}
                  <ResponseResults
                    text={job.answer}
                    files={job.assets}
                    onOpen={openResults}
                    onArtifact={(source) => openArtifact(source, job.assets, job.id)}
                  />
                </div>
              </article>
            )}
          {job.error && (
            <div className="gpt-job-error" role="status">
              {["failed", "cancelled"].includes(job.status) && (
                <button
                  type="button"
                  className="icon-button gpt-recovery-dismiss"
                  aria-label="Скрыть неотправленное сообщение"
                  title="Скрыть неотправленное сообщение"
                  disabled={!!recoveryBusy}
                  onClick={() => {
                    setRecoveryBusy(job.id);
                    void dismissRecovery(job)
                      .catch((e) => setNotice(messageOf(e)))
                      .finally(() => setRecoveryBusy(""));
                  }}
                >
                  <Icon name="close" size={18} />
                </button>
              )}
              <p>
                {job.files.length === 0 &&
                job.error === "Не удалось подготовить вложения в ChatGPT. Текст и файлы сохранены."
                  ? "Не удалось подготовить поле ввода ChatGPT. Сообщение сохранено."
                  : job.error}
              </p>
              {job.status === "unknown" ? (
                <button
                  type="button"
                  onClick={() =>
                    void action(async () => {
                      if (job.nativeId) await history(job.nativeId, undefined, true);
                      const data = await api<{ job: GptJob }>("/gpt/jobs/" + job.id + "/resolve", {
                        method: "POST",
                      });
                      setJobs((old) => mergeGptJobs(old, [data.job]));
                    })
                  }
                >
                  Проверено
                </button>
              ) : (
                <button
                  type="button"
                  disabled={!!recoveryBusy}
                  onClick={() => void recoverJob(job)}
                >
                  Вернуть в черновик
                </button>
              )}
              {restoreConflict === job.id && (
                // biome-ignore lint/a11y/useSemanticElements: This confirmation groups actions, not form fields.
                <div className="gpt-recovery-conflict" role="group" aria-label="Заменить черновик?">
                  <p>В поле уже есть другой черновик. Заменить его сохранённым сообщением?</p>
                  <button
                    type="button"
                    disabled={!!recoveryBusy}
                    onClick={() => void recoverJob(job, true)}
                  >
                    Заменить черновик
                  </button>
                  <button type="button" onClick={() => setRestoreConflict("")}>
                    Отмена
                  </button>
                </div>
              )}
            </div>
          )}
          {["queued", "preparing"].includes(job.status) && (
            <button
              type="button"
              onClick={() =>
                void action(async () => {
                  await api("/gpt/jobs/" + job.id + "/cancel", { method: "POST" });
                })
              }
            >
              {waitingGptJob(job, jobs) ? "Убрать из очереди" : "Отменить отправку"}
            </button>
          )}
        </section>
      );
    });
  useEffect(() => {
    const current = items.find((t) => t.id === selected);
    if (
      current &&
      (current.deleted ||
        current.archived ||
        projects.some((p) => p.id === current.projectId && (p.deleted || p.archived)))
    )
      setSelected("");
    for (const row of items.filter(
      (t) => t.deleted || projects.some((p) => p.id === t.projectId && p.deleted),
    )) {
      delete gptCache.chats[row.id];
      beginGptHistory(row.id);
    }
  }, [items, projects, selected]);
  const unreadChats = useGptAttention(
    selected,
    messages.at(-1)?.id ?? "",
    view === "chat" &&
      !overviewProject &&
      !drawer &&
      !settings &&
      !overlayOpen &&
      !notebookOpen &&
      !contextMessage &&
      !hasNewer &&
      !loading,
    scroll,
  );
  const navThread = (item: GptConversation) => {
    const running = jobs.some((job) => job.nativeId === item.id && isActive(job));
    return (
      <div className={"entity-row " + (selected === item.id ? "selected" : "")} key={item.id}>
        <button
          className={"nav-thread " + (selected === item.id ? "selected" : "")}
          type="button"
          aria-current={selected === item.id ? "page" : undefined}
          onClick={() => choose(item.id)}
        >
          <Icon name={item.pinned ? "pin" : "chat"} size={17} />
          <span className="nav-item-name" title={item.title}>
            {item.title}
          </span>
          <ActivityBadge active={Number(running)} unread={Number(unreadChats.has(item.id))} />
        </button>
        <EntityMenu
          client="gpt"
          entity={{
            id: item.id,
            kind: "thread",
            name: item.title,
            projectId: item.projectId,
            pinned: item.pinned,
          }}
          active={running}
        />
      </div>
    );
  };
  const filtered = items
    .filter(
      (item) =>
        !item.archived &&
        !item.deleted &&
        !projects.some((p) => p.id === item.projectId && (p.archived || p.deleted)) &&
        item.title.toLocaleLowerCase().includes(search.toLocaleLowerCase()),
    )
    .sort(
      (a, b) =>
        Number(jobs.some((j) => j.nativeId === b.id && isActive(j))) -
          Number(jobs.some((j) => j.nativeId === a.id && isActive(j))) ||
        Number(!!b.pinned) - Number(!!a.pinned) ||
        b.updatedAt - a.updatedAt,
    );
  const threadActive = (item: GptConversation) =>
    jobs.some((job) => job.nativeId === item.id && isActive(job));
  const outboxNavigation = jobs
    .filter(
      (job) =>
        !job.dismissed &&
        !job.nativeId &&
        (job.status !== "cancelled" || !!job.answer || job.assets.length > 0),
    )
    .filter((job) => !search || job.text.toLocaleLowerCase().includes(search.toLocaleLowerCase()))
    .map((job) => (
      <div className="entity-row" key={job.id}>
        <button
          type="button"
          className={"nav-thread" + (!selected && createdJob === job.id ? " selected" : "")}
          aria-current={!selected && createdJob === job.id ? "page" : undefined}
          onClick={() => choose("", job.id)}
        >
          <Icon name="chat" />
          <span className="gpt-outbox-name">
            <span className="nav-item-name">{outboxTitle(job)}</span>
            <small>
              {job.status === "unknown" && !job.error
                ? "Подтверждаем отправку"
                : job.status === "queued" && !waitingGptJob(job, jobs)
                  ? "Отправляется"
                  : titles[job.status]}
            </small>
          </span>
          {isActive(job) && <span className="spinner" aria-hidden="true" />}
        </button>
        <EntityMenu
          client="gpt"
          outbox
          entity={{ id: job.id, kind: "thread", name: job.text.slice(0, 120) || "Отправка" }}
          active={isActive(job) || job.status === "unknown"}
          onDone={() => {
            setJobs((old) =>
              old.map((item) =>
                item.id === job.id
                  ? { ...item, dismissed: true, text: "", files: [], answer: "", assets: [] }
                  : item,
              ),
            );
            try {
              sessionStorage.removeItem("gpt-draft-job:" + job.id);
            } catch {}
            if (!selected && createdJob === job.id) choose("");
          }}
        />
      </div>
    ));
  const navigation = (
    <div className="navigation-inner">
      <NavigationHeader onClose={() => setDrawer(false)}>
        <strong className="navigation-header-title">Проекты и диалоги</strong>
      </NavigationHeader>
      <div className="gpt-nav-list">
        <PinnedList
          activeBeforePinned={false}
          items={projects
            .filter((p) => !p.archived && !p.deleted)
            .sort(
              (a, b) =>
                Number(
                  jobs.some(
                    (j) =>
                      isActive(j) && items.some((t) => t.id === j.nativeId && t.projectId === b.id),
                  ),
                ) -
                  Number(
                    jobs.some(
                      (j) =>
                        isActive(j) &&
                        items.some((t) => t.id === j.nativeId && t.projectId === a.id),
                    ),
                  ) ||
                Number(!!b.pinned) - Number(!!a.pinned) ||
                Math.max(0, ...items.filter((t) => t.projectId === b.id).map((t) => t.updatedAt)) -
                  Math.max(0, ...items.filter((t) => t.projectId === a.id).map((t) => t.updatedAt)),
            )}
          storageKey="gpt-projects"
          recent={(p) =>
            items.reduce(
              (last, t) => (t.projectId === p.id ? Math.max(last, t.updatedAt) : last),
              0,
            )
          }
          searching={!!search.trim()}
          active={(p) => items.some((t) => t.projectId === p.id && threadActive(t))}
          renderItem={(project) => (
            <section key={project.id} className="gpt-nav-project">
              <div className="entity-row">
                <button
                  type="button"
                  className="nav-thread"
                  aria-expanded={expanded.has(project.id)}
                  onClick={() =>
                    setExpanded((old) => {
                      const next = new Set(old);
                      if (next.has(project.id)) next.delete(project.id);
                      else next.add(project.id);
                      return next;
                    })
                  }
                >
                  <Icon name={project.pinned ? "pin" : "folder"} />
                  <span className="nav-item-name" title={project.name}>
                    {project.name}
                  </span>
                  <span className="project-chevron" data-open={expanded.has(project.id)}>
                    <Icon name="chevron" size={15} />
                  </span>
                </button>
                <EntityMenu
                  client="gpt"
                  entity={{
                    id: project.id,
                    kind: "project",
                    name: project.name,
                    pinned: project.pinned,
                  }}
                  active={jobs.some(
                    (j) =>
                      isActive(j) &&
                      items.some((t) => t.id === j.nativeId && t.projectId === project.id),
                  )}
                />
              </div>
              {expanded.has(project.id) && (
                <div className="project-thread-list">
                  <button
                    type="button"
                    className="nav-new-thread overview-nav"
                    onClick={() => {
                      rememberDestination({ client: "gpt", kind: "project", id: project.id });
                      setOverviewProject(project);
                      setDrawer(false);
                    }}
                  >
                    <Icon name="folder" size={16} />
                    Обзор проекта
                  </button>
                  <PinnedList
                    activeBeforePinned={false}
                    items={filtered.filter((c) => c.projectId === project.id)}
                    renderItem={navThread}
                    active={threadActive}
                    recent={(t) => t.updatedAt}
                    storageKey={"gpt-project-" + project.id}
                    searching={!!search.trim()}
                  />
                </div>
              )}
            </section>
          )}
        />
        <div className="nav-label">
          <span>Диалоги</span>
          <button
            type="button"
            className="icon-button"
            aria-label="Новый чат GPT"
            onClick={() => choose("")}
          >
            <Icon name="plus" />
          </button>
        </div>
        <PinnedList
          activeBeforePinned={false}
          items={filtered.filter((c) => c.pinned || !projects.some((p) => p.id === c.projectId))}
          renderItem={navThread}
          active={threadActive}
          recent={(t) => t.updatedAt}
          unpinnedPrefix={outboxNavigation}
          storageKey="gpt-threads"
          searching={!!search.trim()}
        />
        {(loadNotice || (!catalogLoaded && items.length === 0)) && (
          <p className="muted" role="status">
            {loadNotice || "Загружаются диалоги…"}
          </p>
        )}
        {offset !== null && (
          <button
            type="button"
            className="nav-new-thread"
            onClick={() => void action(() => catalog(true, offset))}
          >
            Загрузить ещё
          </button>
        )}
      </div>
      {onNotebook && (
        <WorkspaceLinks
          onTasks={() => openNotebook("tasks")}
          onNotes={() => openNotebook()}
          onPlans={() => openNotebook("plans")}
        />
      )}

      <NavigationFooter
        client="gpt"
        shared={!!onSpaces}
        captureScope={(() => {
          const p = projects.find((p) => p.id === items.find((t) => t.id === selected)?.projectId);
          return p ? { client: "gpt" as const, projectId: p.id, name: p.name } : null;
        })()}
        onClient={(mode) => {
          setDrawer(false);
          if (mode === "spaces" && onSpaces) onSpaces();
          else onCodex();
        }}
        onSettings={() => {
          setDrawer(false);
          onSettings();
        }}
        onRemote={() => {
          setDrawer(false);
          onRemote();
        }}
      />
    </div>
  );
  const selectedItem = items.find((item) => item.id === selected);
  const selectedProject = projects.find((project) => project.id === selectedItem?.projectId);
  const selectedOutbox =
    !selected && currentJobs.find((job) => job.id === createdJob && !job.nativeId);
  const selectedTitle = selectedOutbox
    ? outboxTitle(selectedOutbox)
    : selectedItem?.title || (selected ? "Разговор GPT" : "Новый чат");
  const submitLabel = active ? "Добавить в очередь GPT" : "Отправить GPT";
  const panelLabel = rightHidden ? "Показать правую панель" : "Скрыть правую панель";
  const resultExtras: ResultItem[] = [
    ...liveRequestResults,
    ...currentJobs
      .filter((job) =>
        showGptJob(
          job,
          messages,
          Date.now(),
          currentJobs,
          !historyReady || historyStale || !!historyNotice,
        ),
      )
      .flatMap((job) =>
        job.assets.map((file) => ({
          id: file.id,
          turnId: null,
          type: file.image ? "image" : "file",
          title: file.name,
          createdAt: new Date(job.updatedAt).toISOString(),
          payload: { url: file.url, mime: file.mime },
        })),
      ),
  ];
  return (
    <div
      className={
        "workspace gpt-workspace " +
        (projectChat ? "project-gpt-embedded " : "") +
        (navCollapsed ? "nav-collapsed" : "")
      }
      data-view={view}
      data-right-hidden={rightHidden}
      style={{ "--right-width": `${rightWidth}%` } as CSSProperties}
      ref={root}
    >
      {!projectChat && (
        <aside className="desktop-nav" aria-label="Проекты и диалоги GPT">
          {navigation}
          <NavigationDivider />
        </aside>
      )}
      {!projectChat && (
        <header className="workspace-header">
          <button
            type="button"
            className="icon-button menu-button"
            aria-label={wide && !navCollapsed ? "Скрыть проекты" : "Открыть проекты"}
            aria-expanded={wide ? !navCollapsed : drawer}
            onClick={() => {
              if (window.innerWidth >= 1100) setNavCollapsed((v) => !v);
              else setDrawer(true);
            }}
          >
            <Icon name="menu" />
          </button>
          <button
            type="button"
            className="header-project overview-trigger"
            disabled={!selectedProject}
            aria-label="Обзор проекта"
            title={selectedProject ? `${selectedProject.name} · ${selectedTitle}` : selectedTitle}
            onClick={() => {
              if (selectedProject) {
                rememberDestination({ client: "gpt", kind: "project", id: selectedProject.id });
                setOverviewProject(selectedProject);
              }
            }}
          >
            <span>
              <Icon name="chat" size={17} />
              <b className="workspace-name">{selectedProject?.name ?? "GPT"}</b>
            </span>
            <small>{selectedTitle}</small>
          </button>
          {(active || awaitingReply || busy || externalReply) && (
            <span className="spinner" role="img" aria-label="Ожидаем ответ GPT" />
          )}
          <button
            type="button"
            className="icon-button wide-pane-control"
            aria-label={panelLabel}
            title={panelLabel}
            aria-expanded={!rightHidden}
            onClick={() => setRightHidden((v) => !v)}
          >
            <Icon name="panel-right" />
          </button>
          <button
            type="button"
            className="icon-button"
            aria-label="Новый чат GPT"
            title="Новый чат GPT"
            onClick={() => choose("")}
          >
            <Icon name="plus" />
          </button>
        </header>
      )}
      {(notice || connectionError) && (
        <div className="global-notice" role="status">
          <span>{notice || connectionError}</span>
          <button
            type="button"
            className="icon-button"
            aria-label="Закрыть уведомление"
            onClick={() => {
              setNotice("");
              setConnectionError("");
            }}
          >
            <Icon name="close" />
          </button>
        </div>
      )}
      <main className="workspace-content">
        {overviewProject && (
          <ProjectOverviewModal
            key={overviewProject.id}
            onClose={() => setOverviewProject(null)}
            scope={{ client: "gpt", projectId: overviewProject.id, name: overviewProject.name }}
            cachedThreads={items
              .filter((t) => t.projectId === overviewProject.id && !t.archived && !t.deleted)
              .sort(
                (a, b) =>
                  Number(threadActive(b)) - Number(threadActive(a)) || b.updatedAt - a.updatedAt,
              )
              .slice(0, 4)
              .map((t) => ({
                id: t.id,
                title: t.title,
                active: threadActive(t),
                unread: unreadChats.has(t.id),
                status: threadActive(t) ? "running" : "idle",
                updatedAt: new Date(t.updatedAt * 1000).toISOString(),
              }))}
            onNotebook={(r) => onNotebook?.(r)}
            onTarget={(t) => {
              if (
                t.kind === "note" ||
                t.kind === "task" ||
                t.kind === "plan" ||
                t.kind === "report"
              ) {
                onNotebook?.({
                  scope: {
                    client: "gpt",
                    projectId: overviewProject.id,
                    name: overviewProject.name,
                  },
                  mode:
                    t.kind === "task"
                      ? "tasks"
                      : t.kind === "plan"
                        ? "plans"
                        : t.kind === "report"
                          ? "reports"
                          : "notes",
                  itemId: t.id,
                });
                return;
              }
              if (t.client === "codex") {
                if (onWorkspaceTarget) onWorkspaceTarget(t);
                else if (t.projectId) onCodexProject?.(t.projectId, false);
                return;
              }
              const id = t.threadId ?? t.id;
              choose(id);
              if (t.kind === "result") {
                setWorkspaceResult(t.id);
                setView("results");
                setRightHidden(false);
              }
            }}
          />
        )}
        <section className="gpt-chat" aria-label={selectedTitle} hidden={view !== "chat"}>
          {historyReady && historyNotice && (
            <div className="gpt-revalidating" role="status" aria-label="Обновление истории">
              {historyNotice}
            </div>
          )}
          <div className="chat-reading-area">
            <div
              className="gpt-message-scroll"
              ref={scroll}
              onWheel={() => {
                userScrollUntil.current = performance.now() + 1500;
              }}
              onTouchMove={() => {
                userScrollUntil.current = performance.now() + 1500;
              }}
              onPointerDown={() => {
                userScrollUntil.current = performance.now() + 1500;
              }}
              onScroll={() => {
                if (scroll.current && performance.now() < userScrollUntil.current) {
                  if (
                    !completionLocked.current &&
                    !scroll.current.dataset.messageNavigation &&
                    !hasChatSelection(scroll.current)
                  )
                    sticky.current =
                      scroll.current.scrollHeight -
                        scroll.current.scrollTop -
                        scroll.current.clientHeight <
                      120;
                  rememberScroll();
                }
              }}
            >
              <div className="gpt-message-list" ref={messageList}>
                {(contextMessage || hasNewer) && (
                  <div className="history-context">
                    <span>Фрагмент диалога</span>
                    <button
                      type="button"
                      className="secondary"
                      onClick={() => void history(selected, undefined, true).catch(() => {})}
                    >
                      <Icon name="to-bottom" size={16} />К последним сообщениям
                    </button>
                  </div>
                )}
                {before && (
                  <button
                    type="button"
                    className="history-more secondary"
                    disabled={loading}
                    onClick={() => {
                      sticky.current = false;
                      void history(selected, before).catch(() => {});
                    }}
                  >
                    <Icon name="history" size={16} />
                    {loading ? "Загружаем сообщения…" : "Загрузить ещё 20"}
                  </button>
                )}
                {selected && !historyReady && (
                  <div
                    className="gpt-history-state"
                    role="status"
                    aria-label="Состояние выбранного чата"
                  >
                    <Icon name="chat" size={32} />
                    <h2>{selectedTitle}</h2>
                    {historyNotice ? (
                      <>
                        <p>{historyNotice}</p>
                        <button
                          type="button"
                          className="secondary"
                          onClick={() => void history(selected, undefined, true).catch(() => {})}
                        >
                          <Icon name="refresh" />
                          Повторить загрузку
                        </button>
                      </>
                    ) : (
                      <p>
                        <span className="spinner" />
                        Загружаем разговор…
                      </p>
                    )}
                  </div>
                )}
                {!selected && !messages.length && !currentJobs.length && (
                  <div className="empty-state gpt-empty">
                    <span className="empty-symbol">
                      <Icon name="chat" size={27} />
                    </span>
                    <h2>Что обсудим?</h2>
                  </div>
                )}
                {!!historicalJobs.size && (
                  <details className="gpt-previous-sends">
                    <summary>Предыдущие отправки · {historicalJobs.size}</summary>
                    {jobElements.filter((element) => historicalJobs.has(String(element.key)))}
                  </details>
                )}
                {messages.filter(isGptChatMessage).map((message) => (
                  <article
                    className={"message " + message.role}
                    key={message.id}
                    data-message={message.id}
                    data-chat-message={message.id}
                  >
                    <div className="message-header">
                      <span className="avatar" aria-hidden="true">
                        {message.role === "user" ? "Я" : "G"}
                      </span>
                      <b>{message.role === "user" ? "Вы" : "GPT"}</b>
                      {message.incomplete && <small>Ответ не завершён</small>}
                      <span className="message-actions">
                        {!roomEndpoint && nativeOperations.button(message, !!active || busy)}
                        {onPublishToRoom && message.role === "assistant" && message.text.trim() && (
                          <button
                            type="button"
                            className="icon-button"
                            aria-label="Предложить на общую доску"
                            title="Предложить на общую доску"
                            onClick={() => onPublishToRoom(message.text)}
                          >
                            <Icon name="plus" size={17} />
                          </button>
                        )}
                        {message.role === "assistant" && (
                          <SpeechButton id={`${speechScope}:${message.id}`} text={message.text} />
                        )}
                        {onNotebook && message.text.trim() && (
                          <button
                            type="button"
                            className="icon-button"
                            aria-label="Сохранить в заметки"
                            title="Сохранить в заметки"
                            onClick={() => {
                              const context = notebookContext();
                              onNotebook({
                                ...context,
                                mode: "notes",
                                capture: {
                                  scope: context.scope,
                                  text: message.text,
                                  role: message.role,
                                  target: {
                                    client: "gpt",
                                    kind: "thread",
                                    id: selected,
                                    threadId: selected,
                                    messageId: message.id,
                                    title: items.find((c) => c.id === selected)?.title || "Чат GPT",
                                  },
                                },
                              });
                            }}
                          >
                            <Icon name="file" size={17} />
                          </button>
                        )}
                        {!roomEndpoint &&
                          message.role === "assistant" &&
                          message.complete !== false &&
                          message.phase !== "commentary" && (
                            <IssueCollect
                              text={message.text}
                              source={{
                                client: "gpt",
                                threadId: selected,
                                messageId: message.id,
                                projectId: roomEndpoint ? undefined : projectChat?.projectId,
                              }}
                              targetId={roomEndpoint ? undefined : projectChat?.projectId}
                            />
                          )}
                        <CopyButton text={message.text} />
                      </span>
                    </div>
                    <div className="message-body">
                      <Text
                        value={message.text}
                        richReferences={message.richReferences}
                        rich={message.role === "assistant"}
                        issueSource={
                          !roomEndpoint &&
                          message.role === "assistant" &&
                          message.complete !== false &&
                          message.phase !== "commentary"
                            ? {
                                client: "gpt",
                                threadId: selected,
                                messageId: message.id,
                                projectId: roomEndpoint ? undefined : projectChat?.projectId,
                              }
                            : undefined
                        }
                        complete={message.complete !== false && message.phase !== "commentary"}
                        resolveImage={async (source) =>
                          (
                            await api<ResultItem>(
                              `/gpt/conversations/${encodeURIComponent(selected)}/results/reveal`,
                              { method: "POST", body: { source, messageId: message.id } },
                            )
                          ).payload.url
                        }
                        onArtifact={
                          message.role === "assistant"
                            ? (source) => openArtifact(source, message.files, message.id)
                            : undefined
                        }
                        citationFiles={citationFiles}
                      />
                      {!!message.unsupported?.length && (
                        <aside className="native-content-notice">
                          <p>
                            {message.unsupported
                              .map(
                                (kind) =>
                                  ({
                                    audio: "Аудио",
                                    video: "Видео",
                                    interactive: "Интерактивное содержимое",
                                    other: "Дополнительное содержимое",
                                  })[kind],
                              )
                              .join(" · ")}{" "}
                            доступно в оригинале.
                          </p>
                          <a
                            href={`https://chatgpt.com/c/${encodeURIComponent(selected)}`}
                            target="_blank"
                            rel="noopener noreferrer"
                          >
                            Открыть этот диалог в ChatGPT
                          </a>
                        </aside>
                      )}
                      {message.role === "user" ? (
                        <Files
                          files={
                            message.files.length
                              ? message.files
                              : (currentJobs.find((job) => {
                                  const index = gptJobUser(job, messages);
                                  return index >= 0 && messages[index]?.id === message.id;
                                })?.files ?? [])
                          }
                        />
                      ) : (
                        <ResponseResults
                          text={message.text}
                          files={message.files}
                          onOpen={openResults}
                          onArtifact={(source) => openArtifact(source, message.files, message.id)}
                        />
                      )}
                    </div>
                    {reviews
                      .filter((r) => r.source?.messageId === message.id)
                      .map((r) => (
                        <WorkReviewLink key={r.id} scope={r.scope} id={r.id} state={r.state} />
                      ))}
                  </article>
                ))}
                {jobElements.filter((element) => !historicalJobs.has(String(element.key)))}
                {sendingMessage?.scope === draftScope &&
                  sendingMessage.navigation === navigationVersion.current &&
                  !currentJobs.some((job) => job.id === sendingMessage.id && !job.summaryOnly) && (
                    <article className="message user" data-sending-message>
                      <div className="message-header">
                        <span className="avatar" aria-hidden="true">
                          Я
                        </span>
                        <b>Вы</b>
                        <small role="status">Отправляется</small>
                        <CopyButton text={sendingMessage.text} />
                      </div>
                      <div className="message-body">
                        <Text value={sendingMessage.text} />
                        <Files files={sendingMessage.files} />
                      </div>
                    </article>
                  )}
                {reviews
                  .filter(
                    (r) =>
                      !r.source?.messageId || !messages.some((m) => m.id === r.source?.messageId),
                  )
                  .map((r) => (
                    <WorkReviewLink key={r.id} scope={r.scope} id={r.id} state={r.state} />
                  ))}
              </div>
            </div>
          </div>
          <div className="gpt-composer-wrap">
            <div className="gpt-notices">
              {nativeOperations.panel}
              <GptProjectPending />
              {connection && !connection.canSend && (
                <div className="gpt-connection-notice" role="status">
                  <span>{connection.message}</span>
                  {["login_required", "attention"].includes(connection.state) ? (
                    <a className="secondary" href={connection.connectUrl}>
                      {connection.state === "attention" ? "Открыть" : "Войти"}
                    </a>
                  ) : (
                    <button
                      type="button"
                      className="icon-button"
                      aria-label="Проверить подключение GPT"
                      disabled={checkingConnection}
                      onClick={() => void checkConnection()}
                    >
                      <Icon name="refresh" />
                    </button>
                  )}
                </div>
              )}
            </div>
            <div className="chat-status-row gpt-status-row">
              {(active || awaitingReply || busy || externalReply || cachedProgress.length > 0) && (
                <GptProgress
                  files={citationFiles}
                  onFile={(file, stepId) => openArtifact(file.url, [file], stepId)}
                  key={externalReply ? turnProgress.userId : (progressJob?.id ?? "sending")}
                  items={
                    externalReply || cachedProgress.length
                      ? cachedProgress
                      : progressJob?.status === "running"
                        ? (progressJob.progress ?? [])
                        : []
                  }
                  live={
                    !externalReply && live && live.jobId === progressJob?.id
                      ? live.items
                      : undefined
                  }
                  running={!!(active || awaitingReply || busy || externalReply)}
                  label={
                    externalReply
                      ? "Ответ GPT в другом клиенте"
                      : progressJob?.status === "running"
                        ? titles.running
                        : progressJob?.status === "unknown"
                          ? "Подтверждаем отправку"
                          : progressJob && waitingGptJob(progressJob, jobs)
                            ? titles.queued
                            : awaitingReply
                              ? "Подтверждаем отправку"
                              : "Отправляется"
                  }
                  onStop={
                    progressJob && isActive(progressJob) && !externalReply
                      ? () =>
                          void action(async () => {
                            await api("/gpt/jobs/" + progressJob.id + "/cancel", {
                              method: "POST",
                            });
                          })
                      : undefined
                  }
                />
              )}
              <MessageNavigation
                scope={"gpt:" + (selected || draftScope)}
                scroller={scroll}
                following={sticky}
                hasOlder={!!before}
                loading={loading}
                older={async () => {
                  if (before) await history(selected, before);
                }}
                latest={async () => {
                  completionLocked.current = false;
                  if (contextMessage || hasNewer) await history(selected, undefined, true);
                }}
              />
            </div>
            {dictation.panel}
            <form
              className="composer gpt-composer"
              onSubmit={(event) => {
                event.preventDefault();
                void send();
              }}
            >
              <div className="gpt-composer-context">
                <GptResultHandoffs
                  key={selected}
                  threadId={selected}
                  files={files}
                  disabled={busy || uploading || files.length >= 8}
                  onAttach={(file) =>
                    setFiles((old) => (old.some((v) => v.id === file.id) ? old : [...old, file]))
                  }
                />
                {activityHandoff && (
                  <fieldset className="activity-context" aria-label="Контекст Activity">
                    <Icon name="history" size={17} />
                    <div>
                      <strong>{activityHandoff.title}</strong>
                      <small>
                        Источников: {activityHandoff.sources}
                        {activityHandoff.truncated ? " · Фрагмент изменений" : ""}
                      </small>
                    </div>
                    <button
                      type="button"
                      className="icon-button"
                      aria-label="Убрать контекст Activity"
                      disabled={busy}
                      onClick={onActivityClear}
                    >
                      <Icon name="close" size={16} />
                    </button>
                  </fieldset>
                )}
                <div className="gpt-options">
                  <label className="composer-option" title={modelLabel}>
                    <span>{modelLabel}</span>
                    <select
                      aria-label="Модель GPT"
                      value={model}
                      disabled={!models}
                      onChange={(event) => {
                        const next = event.target.value;
                        setModel(next);
                        const choices = models?.effortsByModel?.[next];
                        if (choices?.length && !choices.some((e) => e.id === effort))
                          setEffort(choices[0]!.id);
                      }}
                    >
                      {models?.models.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="composer-option effort-option" title={effortLabel}>
                    <span>{effortLabel}</span>
                    <select
                      aria-label="Мощность GPT"
                      value={effort}
                      disabled={!models}
                      onChange={(event) => setEffort(event.target.value)}
                    >
                      {modelEfforts.map((e) => (
                        <option key={e.id} value={e.id}>
                          {e.label}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                {files.length > 0 && (
                  <div className="gpt-upload-list">
                    {files.map((file) => (
                      <div key={file.id}>
                        {file.image && <img src={workspaceMediaUrl(file.url)} alt="" />}
                        <span title={file.name}>{file.name}</span>
                        <button
                          type="button"
                          className="icon-button"
                          aria-label={"Убрать " + file.name}
                          onClick={() => setFiles((old) => old.filter((f) => f.id !== file.id))}
                        >
                          <Icon name="close" size={16} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
                {uploading && uploadProgress && (
                  <div className="muted" role="status">
                    {uploadProgress}
                  </div>
                )}
              </div>
              <div className="gpt-input-row">
                <div className="composer-tools">
                  <div className="composer-loading-slot">
                    {(preparingSend || busy || loading || revalidating) && (
                      <div
                        className="composer-loading"
                        role="status"
                        aria-label={
                          loading || revalidating ? "Загрузка истории GPT" : "Загрузка чата GPT"
                        }
                        title={
                          loading || revalidating ? "Загружаем сообщения…" : "Подготовка отправки…"
                        }
                      >
                        <span className="spinner" aria-hidden="true" />
                      </div>
                    )}
                  </div>
                  <button
                    type="button"
                    className="icon-button attach-button"
                    disabled={uploading}
                    aria-label="Добавить файлы"
                    title="Добавить файлы"
                    onClick={() => input.current?.click()}
                  >
                    {uploading ? <span className="spinner" /> : <Icon name="plus" />}
                  </button>
                </div>
                <AutoTextarea
                  ref={composer}
                  aria-label="Сообщение GPT"
                  onKeyDown={composerShortcut}
                  placeholder={
                    activityHandoff
                      ? "Что изменилось? Или задай свой вопрос…"
                      : "Что нужно сделать?"
                  }
                  value={text}
                  onChange={(event) => setText(event.target.value)}
                  rows={2}
                />
                <div className="composer-submit">
                  {dictation.button}
                  <button
                    type="submit"
                    className="send-button"
                    disabled={
                      nativeOperations.sendBlocked ||
                      dictation.locked ||
                      busy ||
                      uploading ||
                      !sendReady ||
                      (!text.trim() && !files.length && !activityHandoff)
                    }
                    aria-label={submitLabel}
                    title={submitLabel}
                    aria-busy={busy}
                  >
                    <Icon name="arrow-up" />
                  </button>
                </div>
              </div>
              <input
                ref={input}
                type="file"
                multiple
                hidden
                onChange={(event) => void attach(event.target.files)}
              />
            </form>
          </div>
        </section>
        <PaneDivider
          value={rightWidth}
          onChange={(value) => {
            setRightWidth(value);
            try {
              localStorage.setItem("gpt-right-width", String(value));
            } catch {
              /* Optional preference. */
            }
          }}
        />
        <div className="support-pane gpt-results">
          <ResultFeed
            focusId={workspaceResult}
            reveal={artifactRequest?.scope === (selected || createdJob) ? artifactRequest : null}
            onSaveLink={
              selected && onNotebook
                ? (r) =>
                    onNotebook?.({
                      ...notebookContext(),
                      target: {
                        client: "gpt",
                        kind: "result",
                        id: r.id,
                        title: r.title,
                        threadId: selected,
                        turnId: r.turnId ?? undefined,
                      },
                    })
                : undefined
            }
            key={selected || createdJob}
            endpoint={
              selected ? "/gpt/conversations/" + encodeURIComponent(selected) + "/results" : ""
            }
            revision={historyRevision + ":" + currentJobs.map((j) => j.updatedAt).join(",")}
            visible={view === "results" || view === "chat"}
            onOverlayChange={setResultOverlay}
            focusCategory={resultCategory}
            focusVersion={resultFocusVersion}
            extras={resultExtras}
          />
        </div>
      </main>
      <nav className="mobile-tabs" aria-label="Разделы рабочего пространства">
        <button
          type="button"
          className={view === "chat" ? "active" : ""}
          aria-current={view === "chat" ? "page" : undefined}
          onClick={() => setView("chat")}
        >
          <Icon name="chat" />
          <span>Чат</span>
        </button>
        <button
          type="button"
          className={view === "results" ? "active" : ""}
          aria-current={view === "results" ? "page" : undefined}
          onClick={() => {
            setRightHidden(false);
            setView("results");
          }}
        >
          <Icon name="results" />
          <span>Результаты</span>
        </button>
      </nav>
      <dialog
        className="project-sheet"
        aria-label="Проекты и диалоги"
        ref={drawerRef}
        onCancel={(event) => {
          event.preventDefault();
          setDrawer(false);
        }}
      >
        <div className="sheet-content">{navigation}</div>
      </dialog>
    </div>
  );
}
