import type {
  CasePreferences,
  NotebookLink,
  ResultCategory,
  ThemeVariantPreferences,
} from "@codex-web/shared";
import {
  type CSSProperties,
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { useLegacyLayout } from "./AppearanceSettings";
import {
  admitWorkspace,
  accountLocalStorage as localStorage,
  accountSessionStorage as sessionStorage,
} from "./accountStorage.ts";
import { ApiError, api, configureApi, messageOf } from "./api";
import { Chat } from "./Chat";
import { nextWorkspaceMode, type WorkspaceMode } from "./ClientPicker";
import { CodexScheduleButton, CodexScheduleWindow } from "./CodexSchedules";
import { CollaborationWindow, SpaceChatButton } from "./CollaborationSpaces";
import type { RecoveryOutcome } from "./ConnectionRecovery";
import { ContentSearch, type SearchRequest } from "./ContentSearch";
import type { ToolRequest } from "./ContextUsage";
import { openDevices } from "./DeviceWorkspaceHost";
import { type LibraryChange, libraryEvent } from "./EntityMenu";
import { GptLoadBoundary } from "./GptLoadBoundary";
import { Icon } from "./icons";
import { Login } from "./Login";
import { MachineHealthPanel } from "./MachineHealth";
import { MemberSetup } from "./MemberSetup";
import { NavigationDivider } from "./NavigationDivider";
import { NotebookPanel, type NotebookRequest, type WorkspaceDestination } from "./Notebook";
import { type NotificationTarget, useNotificationPresence } from "./Notifications";
import { PaneDivider } from "./PaneDivider";
import { PcRemote } from "./PcRemote";
import { hydratePersonalScale, type PersonalScale } from "./PersonalScale";
import { ProjectDialog } from "./ProjectDialog";
import { ProjectFiles } from "./ProjectFiles";
import { ProjectGit } from "./ProjectGit";
import { ProjectGptWindow } from "./ProjectGptWindow";
import { ProjectNavigation } from "./ProjectNavigation";
import { ProjectOverviewModal } from "./ProjectOverviewModal";
import { completePendingSend, pendingSendKey } from "./pendingSend";
import { Remote } from "./Remote";
import { ResultFeed } from "./ResultFeed";
import { ActivityPane } from "./Results";
import { applyTheme, cachedTheme, hydrateCaseColors, hydrateThemeVariants } from "./theme";
import type {
  Activity,
  Attachment,
  History,
  Machine,
  Project,
  Result,
  Session,
  Theme,
  Thread,
  TurnSettings,
  View,
} from "./types";
import { useCollaborationSpaces } from "./useCollaborationSpaces";
import { useNavigation } from "./useNavigation";
import { useProjectDrawer } from "./useProjectDrawer";
import { useProjectSwipe } from "./useProjectSwipe";
import { useViewport } from "./useViewport";
import { useWorkspace } from "./useWorkspace";
import { useWorkspacePanels } from "./useWorkspacePanels";
import {
  rememberDestination,
  useWorkspaceCommandSource,
  WorkspaceCommandHost,
} from "./WorkspaceCommands";
import { WorkspaceHelp } from "./WorkspaceHelp";
import { WorkspaceSettings } from "./WorkspaceSettings";
import { rememberWorkDevice, workDestination } from "./workDevice";
import { restoreWorkspaceWindow } from "./workspaceWindowRegistry";

const GptWorkspace = lazy(() =>
  import("./GptWorkspace").then((module) => ({ default: module.GptWorkspace })),
);

const readPreference = (name: string, fallback: string) => {
  try {
    return localStorage.getItem(`codex-${name}`) ?? fallback;
  } catch {
    return fallback;
  }
};
export default function App() {
  const [session, setSession] = useState<Session | null>(null),
    [loading, setLoading] = useState(true),
    [requiresSetup, setRequiresSetup] = useState(false),
    [team, setTeam] = useState(false),
    [recovering, setRecovering] = useState(() =>
      /(?:^|&)(?:recover|join)=/.test(location.hash.slice(1)),
    ),
    [error, setError] = useState("");
  useViewport();
  useEffect(() => {
    const receive = (event: MessageEvent) => {
      if (event.data?.type !== "notification.open" || !/^[a-f0-9]{32}$/.test(String(event.data.id)))
        return;
      history.replaceState(
        history.state,
        "",
        location.pathname + location.search + "#notification=" + event.data.id,
      );
      window.dispatchEvent(new Event("hashchange"));
    };
    navigator.serviceWorker?.addEventListener("message", receive);
    return () => navigator.serviceWorker?.removeEventListener("message", receive);
  }, []);
  useEffect(() => {
    const update = () => setRecovering(/(?:^|&)(?:recover|join)=/.test(location.hash.slice(1)));
    window.addEventListener("hashchange", update);
    update();
    return () => window.removeEventListener("hashchange", update);
  }, []);
  const login = useCallback((value: Session) => {
    if (!admitWorkspace(value)) {
      setLoading(true);
      return false;
    }
    configureApi(value.csrf, () => setSession(null));
    setSession(value);
    return true;
  }, []);
  useEffect(() => {
    void (async () => {
      let replacingPage = false;
      try {
        const status = await api<{ requiresSetup: boolean; team?: boolean }>("/auth/status");
        setRequiresSetup(status.requiresSetup);
        setTeam(!!status.team);
        if (!status.requiresSetup && !/(?:^|&)(?:recover|join)=/.test(location.hash.slice(1))) {
          try {
            replacingPage = !login(await api<Session>("/auth/session"));
          } catch (e) {
            // A failed read is not evidence that the user has signed out.
            if (!(e instanceof ApiError && e.status === 401)) throw e;
          }
        }
      } catch (e) {
        setError(messageOf(e));
      } finally {
        // Account admission reloads to bind private storage. Keep the boot screen
        // until that navigation completes instead of briefly mounting Login.
        if (!replacingPage) setLoading(false);
      }
    })();
  }, [login]);
  if (loading)
    return (
      <div className="boot-screen">
        <img src="/icon.svg" width="60" height="60" alt="AbyssDeck" />
        <span className="spinner" />
      </div>
    );
  if (error)
    return (
      <div className="boot-screen">
        <h1>Вернёмся к работе, когда появится связь.</h1>
        <p>{error}</p>
        <button type="button" className="primary" onClick={() => location.reload()}>
          <Icon name="refresh" />
          Попробовать снова
        </button>
      </div>
    );
  if (!session || recovering)
    return (
      <Login
        requiresSetup={requiresSetup}
        team={team}
        onLogin={(value) => {
          setRequiresSetup(false);
          setRecovering(false);
          login(value);
        }}
      />
    );
  return (
    <>
      <Workspace
        onSession={login}
        onLogout={() => {
          setSession(null);
          for (const key of Object.keys(sessionStorage))
            if (
              key.startsWith("codex-draft-") ||
              key.startsWith("gpt-draft-") ||
              key.startsWith("codex-pending-send:")
            )
              sessionStorage.removeItem(key);
        }}
      />
      {session.team && !session.originalOwner && <MemberSetup key={session.user?.id} />}
    </>
  );
}
function clearNotification(id: string) {
  if (new URLSearchParams(location.hash.slice(1)).get("notification") === id)
    history.replaceState(history.state, "", location.pathname + location.search);
}

function Workspace({
  onLogout,
  onSession,
}: {
  onLogout: () => void;
  onSession: (session: Session) => void;
}) {
  const [client, setClient] = useState<"codex" | "gpt">(
    readPreference("client", "codex") === "gpt" ? "gpt" : "codex",
  );
  useEffect(() => {
    try {
      localStorage.setItem("codex-client", client);
    } catch {}
  }, [client]);
  const navigationState = useNavigation();
  const spaceState = useCollaborationSpaces();
  const spaces = { ...spaceState, setMode: switchSpaceMode };
  const [spaceProjectCreated, setSpaceProjectCreated] = useState("");
  const spaceProjectCreation = useRef(false);
  const projectSetupGeneration = useRef(0);
  const [initialized, setInitialized] = useState(false),
    [wide, setWide] = useState(window.innerWidth >= 1100);
  const [projects, setProjects] = useState<Project[]>([]),
    [threads, setThreads] = useState<Thread[]>([]);
  const [threadGroups, setThreadGroups] = useState<Record<string, Thread[]>>({});
  const [sending, setSending] = useState(false),
    [sendError, setSendError] = useState("");
  const [writeBlocked, setWriteBlocked] = useState(false);
  const sendingRef = useRef(false);
  const [sharedProjectSeed, setSharedProjectSeed] = useState<{
    name: string;
    repository: string;
    scope: string;
  }>();
  const [machines, setMachines] = useState<Machine[]>([]),
    [createProject, setCreateProject] = useState<{ machineId?: string }>(),
    [syncing, setSyncing] = useState(false),
    [remoteImmersive, setRemoteImmersive] = useState(false),
    [resultOverlay, setResultOverlay] = useState(false);
  const threadRequest = useRef(0);
  const [toolRequest, setToolRequest] = useState<ToolRequest>();
  const consumeToolRequest = useCallback(() => setToolRequest(undefined), []);
  const [projectId, setProjectId] = useState(""),
    [threadId, setThreadId] = useState(""),
    [view, setView] = useState<View>("chat"),
    [theme, setTheme] = useState<Theme>(cachedTheme);
  const selectionRef = useRef({ projectId, threadId });
  const [sharedSelection, setSharedSelection] = useState<{
    entry: number;
    space: string;
    project: string;
  } | null>(null);
  const modeLocations = useRef<
    Partial<
      Record<
        "personal" | "spaces",
        {
          projectId: string;
          threadId: string;
          view: View;
          overviewId: string;
          sharedSelection: typeof sharedSelection;
        }
      >
    >
  >({});
  function switchSpaceMode(mode: "personal" | "spaces") {
    if (mode === spaceState.mode) return;
    modeLocations.current[spaceState.mode] = {
      projectId,
      threadId,
      view,
      overviewId,
      sharedSelection,
    };
    const previous = modeLocations.current[mode];
    // Invalidate an outstanding project load before it can overwrite the restored chat.
    ++threadRequest.current;
    if (
      previous &&
      (!previous.projectId ||
        projects.some((p) => p.id === previous.projectId && !p.archived && !p.deleted))
    ) {
      selectionRef.current = { projectId: previous.projectId, threadId: previous.threadId };
      setProjectId(previous.projectId);
      setThreadId(previous.threadId);
      setThreads(threadGroups[previous.projectId] ?? []);
      setView(previous.view);
      setOverviewId(previous.overviewId);
      setSharedSelection(
        previous.sharedSelection
          ? {
              ...previous.sharedSelection,
              entry: spaceState.entry + 1,
            }
          : null,
      );
    } else {
      setOverviewId("");
      setSharedSelection(null);
      if (mode === "personal") {
        setProjectId("");
        setThreadId("");
        setThreads([]);
        selectionRef.current = { projectId: "", threadId: "" };
      }
    }
    spaceState.setMode(mode);
  }
  function switchWorkspaceMode(mode: WorkspaceMode) {
    setDrawer(!wide);
    ++threadRequest.current;
    if (mode !== "gpt") switchSpaceMode(mode === "spaces" ? "spaces" : "personal");
    setClient(mode === "gpt" ? "gpt" : "codex");
  }
  const selectedSpace = spaces.catalog.spaces.find((s) => s.id === spaces.selectedId);
  const spaceHome =
    spaces.mode === "spaces" &&
    (!selectedSpace ||
      sharedSelection?.entry !== spaces.entry ||
      sharedSelection.space !== selectedSpace.id ||
      sharedSelection.project !== projectId ||
      !selectedSpace.projects.some((p) => p.personalProjectId === projectId));
  const chooseSharedProject = (id: string) => {
    if (spaces.mode === "spaces" && selectedSpace?.projects.some((p) => p.personalProjectId === id))
      setSharedSelection({ entry: spaces.entry, space: selectedSpace.id, project: id });
  };
  selectionRef.current = { projectId, threadId };
  const [drawer, setDrawer] = useState(false),
    [settings, changeSettings] = useState(false),
    [pcRemote, setPcRemote] = useState(false),
    [navCollapsed, setNavCollapsed] = useState(false),
    [rightHidden, setRightHidden] = useState(readPreference("right-hidden", "false") === "true"),
    [busy, setBusy] = useState(false),
    [notice, setNotice] = useState("");
  const setSettings = useCallback((open: boolean) => {
    if (open) restoreWorkspaceWindow("settings");
    changeSettings(open);
  }, []);
  useEffect(() => {
    try {
      localStorage.setItem("codex-right-hidden", String(rightHidden));
    } catch {
      /* Optional preference. */
    }
  }, [rightHidden]);
  const [results, setResults] = useState<Result[]>([]),
    [activity, setActivity] = useState<Activity[]>([]),
    [activityCursor, setActivityCursor] = useState<number | null>(null);
  const [notebook, setNotebook] = useState<NotebookRequest>();
  const [contentSearch, setContentSearch] = useState<SearchRequest | null>(null);
  useEffect(() => {
    const open = (event: Event) => {
      const detail = (event as CustomEvent<SearchRequest>).detail;
      if (detail && ["codex", "gpt"].includes(detail.client)) {
        setContentSearch(detail);
        setDrawer(false);
      }
    };
    window.addEventListener("workspace-content-search", open);
    return () => window.removeEventListener("workspace-content-search", open);
  }, []);
  const [workspaceDestination, setWorkspaceDestination] = useState<WorkspaceDestination>();
  useEffect(() => {
    const open = (event: Event) => {
      const request = (event as CustomEvent<NotebookRequest>).detail;
      if (request?.mode === "reviews" && request.scope) setNotebook(request);
    };
    window.addEventListener("open-work-review", open);
    const captured = (event: Event) => {
      const request = (event as CustomEvent<NotebookRequest>).detail;
      if (request && ["notes", "tasks"].includes(request.mode ?? "") && request.itemId)
        setNotebook(request);
    };
    window.addEventListener("open-captured-record", captured);
    const materials = (event: Event) => {
      const request = (event as CustomEvent<NotebookRequest>).detail;
      if (
        request?.scope &&
        ["codex", "gpt"].includes(request.scope.client) &&
        ["notes", "tasks", "plans", "reports", "core", "reviews"].includes(request.mode ?? "")
      ) {
        setNotebook(request);
        setDrawer(false);
      }
    };
    window.addEventListener("open-workspace-materials", materials);
    return () => {
      window.removeEventListener("open-work-review", open);
      window.removeEventListener("open-captured-record", captured);
      window.removeEventListener("open-workspace-materials", materials);
    };
  }, []);
  const [pendingNotebookResult, setPendingNotebookResult] = useState<{
    threadId: string;
    id: string;
  }>();
  const [machinePanel, setMachinePanel] = useState(false);
  const [fileFocus, setFileFocus] = useState({ path: "", version: 0, projectId: "" });
  const [toolWindows, setToolWindows] = useState<
    {
      projectId: string;
      projectName: string;
      threadId?: string;
      mode: "files" | "git";
    }[]
  >([]);
  const projectTool = toolWindows.findLast((item) => item.projectId === projectId)?.mode ?? null;
  const setProjectTool = (mode: "files" | "git" | null, target = projectId) => {
    if (!mode) {
      // Navigation may close a visible tool, but never discard parked work.
      setToolWindows((old) =>
        old.filter((item) =>
          [
            ...document.querySelectorAll<HTMLDialogElement>(
              '.project-tool-window[data-window-minimized="true"]',
            ),
          ].some(
            (dialog) =>
              dialog.dataset.windowSource === item.projectId && dialog.dataset.tool === item.mode,
          ),
        ),
      );
      return;
    }
    if (restoreWorkspaceWindow(`project-${mode}`, target)) return;
    const owner = projects.find((item) => item.id === target);
    if (!owner) return;
    setToolWindows((old) =>
      old.some((item) => item.projectId === target && item.mode === mode)
        ? old
        : [
            ...old,
            {
              projectId: target,
              projectName: owner.name,
              threadId: target === projectId ? threadId || undefined : undefined,
              mode,
            },
          ],
    );
  };
  const [libraryRevision, setLibraryRevision] = useState(0);
  const [pendingResultTurn, setPendingResultTurn] = useState<{
    threadId: string;
    turnId: string;
    messageId?: string;
  }>();
  useEffect(() => {
    if (!["results", "chat"].includes(view)) return;
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") setLibraryRevision((v) => v + 1);
    }, 5000);
    return () => clearInterval(timer);
  }, [view]);
  const [resultCount, setResultCount] = useState(0);
  const [resultCategory, setResultCategory] = useState<ResultCategory>("files");
  const [resultFocusVersion, setResultFocusVersion] = useState(0);
  const [artifactRequest, setArtifactRequest] = useState<
    import("./ArtifactMarkdown").ArtifactRequest | null
  >(null);
  const [focusResult, setFocusResult] = useState(""),
    [focusTurn, setFocusTurn] = useState("");
  const [focusMessage, setFocusMessage] = useState("");
  // biome-ignore lint/correctness/useExhaustiveDependencies: A new conversation clears its predecessor's result navigation.
  useEffect(() => {
    setFocusResult("");
    setArtifactRequest(null);
    setResultFocusVersion(0);
    setResultCategory("files");
  }, [threadId]);
  const [overviewId, setOverviewId] = useState("");
  const [projectGpt, setProjectGpt] = useState<{
    id: string;
    name: string;
    handoff?: import("@codex-web/shared").ActivityGptHandoff;
  } | null>(null);
  const overviewProject = projects.find((p) => p.id === overviewId);
  const legacyLayout = useLegacyLayout();
  const [rightWidth, setRightWidth] = useState(Number(readPreference("right-width", "0")));
  const root = useRef<HTMLDivElement>(null),
    drawerDialog = useProjectDrawer(drawer, client === "codex");
  useWorkspacePanels(root, navCollapsed, rightHidden, client === "codex");
  useProjectSwipe(drawerDialog, drawer, () => setDrawer(false), "close");
  useProjectSwipe(
    root,
    client === "codex" &&
      view !== "remote" &&
      !drawer &&
      !settings &&
      !pcRemote &&
      !createProject &&
      !overviewId &&
      !projectGpt &&
      !resultOverlay,
    () => setDrawer(true),
  );
  const {
    state,
    older,
    reconnect,
    refresh,
    sending: showSending,
    sent: settleSending,
  } = useWorkspace(threadId);
  useNotificationPresence(
    "codex",
    threadId,
    client === "codex" &&
      view === "chat" &&
      !overviewId &&
      !projectGpt &&
      !settings &&
      !pcRemote &&
      !drawer &&
      !machinePanel &&
      !notebook,
  );
  const [notificationTarget, setNotificationTarget] = useState<NotificationTarget | undefined>();
  const [scheduleNotice, setScheduleNotice] = useState<NotificationTarget["schedule"]>();
  const notificationHandled = useCallback((id: string) => {
    clearNotification(id);
    setNotificationTarget(undefined);
  }, []);
  const notificationSelection = useRef<
    { id: string; projectId: string; threadId: string } | undefined
  >(undefined);
  const selectionSave = useRef<Promise<unknown>>(Promise.resolve());
  const notificationVersion = useRef(0);
  useEffect(() => {
    if (!initialized) return;
    let disposed = false;
    const open = (id: string) => {
      if (!/^[a-f0-9]{32}$/.test(id)) return;
      const version = ++notificationVersion.current;
      void api<Omit<NotificationTarget, "id">>("/push/open/" + id, { timeoutMs: 10000 })
        .then((target) => {
          if (disposed || version !== notificationVersion.current) return;
          setDrawer(false);
          setSettings(false);
          setView("chat");
          setClient(target.client);
          if (target.schedule) {
            setScheduleNotice(target.schedule);
            clearNotification(id);
            return;
          }
          if (target.client === "gpt") setNotificationTarget({ ...target, id });
          else if (target.threadId && target.projectId) {
            // The target can be older than the first catalog page; do not replace it with page[0].
            notificationSelection.current = {
              id,
              projectId: target.projectId,
              threadId: target.threadId,
            };
            threadRequest.current++;
            setProjectId(target.projectId);
            setThreadId(target.threadId);
            setThreads([]);
          }
        })
        .catch((e) => {
          if (!disposed) setNotice(messageOf(e));
        });
    };
    const hash = () => open(new URLSearchParams(location.hash.slice(1)).get("notification") || "");
    hash();
    window.addEventListener("hashchange", hash);
    return () => {
      disposed = true;
      window.removeEventListener("hashchange", hash);
    };
  }, [initialized, setSettings]);
  const storedProject = projects.find((p) => p.id === projectId);
  const project = storedProject
    ? {
        ...storedProject,
        ...navigationState.state.library?.find((e) => e.kind === "project" && e.id === projectId),
      }
    : undefined;
  const selectedThread = threads.find((t) => t.id === threadId);
  const doctorSelected =
    navigationState.state.threads.find((t) => t.id === threadId)?.bridgeDoctor === true;
  const selectedThreadTitle =
    navigationState.state.threads.find((t) => t.id === threadId)?.title ?? selectedThread?.title;
  const action = async <T,>(fn: () => Promise<T>): Promise<T | undefined> => {
    if (busy) return;
    setBusy(true);
    setNotice("");
    try {
      return await fn();
    } catch (e) {
      setNotice(messageOf(e));
      return undefined;
    } finally {
      setBusy(false);
    }
  };
  const firstSnapshot = useRef(false);
  const loadThreads = useCallback(
    async (id: string, selected?: string | null, snapshot = false, forSwitch = false) => {
      const request = ++threadRequest.current;
      const data = await api<{ threads: Thread[]; warning?: string }>(
        `/projects/${id}/threads${snapshot ? "?snapshot=1" : ""}`,
      );
      if (request !== threadRequest.current) return;
      setThreads(data.threads);
      setThreadGroups((groups) => ({ ...groups, [id]: data.threads }));
      if (data.warning) setNotice(data.warning);
      const selectable = data.threads.filter(
        (t) => t.projectId === id && (!forSwitch || (t.historyMode !== "saved" && !t.bridgeDoctor)),
      );
      setThreadId((current) =>
        selected === null
          ? ""
          : selected && selectable.some((t) => t.id === selected)
            ? selected
            : selectable.some((t) => t.id === current)
              ? current
              : (selectable.find((t) => t.historyMode !== "saved")?.id ?? ""),
      );
    },
    [],
  );
  useEffect(() => {
    void (async () => {
      try {
        const [{ projects: list, snapshot }, prefs, machineList] = await Promise.all([
          api<{ projects: Project[]; snapshot?: boolean }>("/projects?snapshot=1"),
          api<
            CasePreferences &
              ThemeVariantPreferences &
              Partial<PersonalScale> & {
                projectId?: string;
                threadId?: string | null;
                theme?: Theme;
                view?: View;
              }
          >("/preferences"),
          api<{ machines: Machine[] }>("/machines?snapshot=1"),
        ]);
        firstSnapshot.current = !!snapshot;
        setMachines(machineList.machines);
        setProjects(list);
        if (prefs.theme) setTheme(prefs.theme);
        hydrateCaseColors(prefs);
        hydrateThemeVariants(prefs);
        hydratePersonalScale(prefs);
        if (prefs.view)
          setView(["remote", "overview", "files"].includes(prefs.view) ? "chat" : prefs.view);
        const visible = list.filter((p) => !p.archived && !p.deleted && !p.serverArchived);
        const id = visible.some((p) => p.id === prefs.projectId)
          ? (prefs.projectId ?? "")
          : (visible[0]?.id ?? "");
        setProjectId(id);
        if (id)
          await loadThreads(
            id,
            prefs.view === "overview" && !prefs.threadId ? null : (prefs.threadId ?? undefined),
            !!snapshot,
          );
        setInitialized(true);
      } catch (e) {
        setNotice(messageOf(e));
      }
    })();
  }, [loadThreads]);
  useEffect(() => {
    applyTheme(theme);
    try {
      localStorage.setItem("codex-theme", theme);
    } catch {
      /* Optional preference cache. */
    }
    if (initialized) void api("/preferences", { method: "PATCH", body: { theme } }).catch(() => {});
  }, [theme, initialized]);
  useEffect(() => {
    const query = matchMedia("(min-width:1100px)");
    const change = () => {
      setWide(query.matches);
      if (query.matches) setDrawer(false);
    };
    query.addEventListener("change", change);
    return () => query.removeEventListener("change", change);
  }, []);
  useEffect(() => {
    if (!projectId || view === "overview") return;
    let disposed = false;
    void api<{ available: boolean; code?: string }>(`/projects/${projectId}/status`)
      .then((s) => {
        if (!disposed) {
          if (!s.available && s.code === "CODEX_LOGIN_REQUIRED")
            setNotice("На машине выполнения нужен вход в Codex.");
          if (
            !s.available &&
            [
              "CODEX_METHOD_UNSUPPORTED",
              "INVALID_CODEX_PROTOCOL",
              "INVALID_CODEX_RESPONSE",
            ].includes(s.code ?? "")
          )
            setNotice(
              "Установленный Codex несовместим с этим подключением. Проверь диагностику сервера.",
            );
        }
      })
      .catch(() => {});
    return () => {
      disposed = true;
    };
  }, [projectId, view]);
  useEffect(() => {
    if (!initialized || !projectId) return;
    // Initial project metadata arrives before its selected thread. Do not persist that partial state.
    // Keep the notification URL recoverable until this selection is durable.
    // Serialize selection writes so a slow predecessor cannot replace the target.
    const target = notificationSelection.current;
    selectionSave.current = selectionSave.current
      .catch(() => {})
      .then(() =>
        api("/preferences", {
          method: "PATCH",
          body: { projectId, threadId: threadId || null, view },
        }),
      )
      .then(() => {
        if (
          target &&
          target === notificationSelection.current &&
          target.projectId === projectId &&
          target.threadId === threadId
        ) {
          clearNotification(target.id);
          notificationSelection.current = undefined;
        }
      })
      .catch(() => {});
  }, [initialized, projectId, threadId, view]);
  const resultRequest = useRef(0);
  const loadResults = useCallback(async () => {
    const request = ++resultRequest.current;
    if (!threadId) {
      setResults([]);
      return;
    }
    const data = await api<{ items: Result[]; nextBefore: number | null; counts: { all: number } }>(
      `/threads/${threadId}/results`,
    );
    if (request !== resultRequest.current || selectionRef.current.threadId !== threadId) return;
    setResults(data.items);
  }, [threadId]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: Result events invalidate the current page.
  useEffect(() => {
    void loadResults().catch((e) => setNotice(messageOf(e)));
  }, [loadResults, state.revision]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: Activity refreshes after a turn or result event.
  useEffect(() => {
    if (view !== "activity" || !threadId) return;
    let disposed = false;
    void api<{ items: Activity[]; nextBefore: number | null }>(`/threads/${threadId}/activity`)
      .then((data) => {
        if (!disposed) {
          setActivity(data.items);
          setActivityCursor(data.nextBefore);
        }
      })
      .catch((e) => {
        if (!disposed) setNotice(messageOf(e));
      });
    return () => {
      disposed = true;
    };
  }, [view, threadId, state.revision]);
  const selectThread = (id: string, owner = projectId) => {
    // Explicit navigation wins over a catalog read started by creation/send/refresh.
    ++threadRequest.current;
    rememberDestination({ client: "codex", kind: "thread", id });
    chooseSharedProject(owner);
    if (owner !== projectId) {
      setProjectId(owner);
      setThreads(threadGroups[owner] ?? []);
      void loadThreads(owner, id).catch((e) => setNotice(messageOf(e)));
    }
    setThreadId(id);
    setView("chat");
    setFocusTurn("");
    setDrawer(false);
  };
  const openMachineProject = (id: string, remote: boolean) => {
    ++threadRequest.current;
    if (!projects.some((p) => p.id === id))
      void api<{ projects: Project[] }>("/projects")
        .then((data) => setProjects(data.projects))
        .catch((e) => setNotice(messageOf(e)));
    setClient("codex");
    setMachinePanel(false);
    if (id !== projectId) setNotice("");
    if (id !== projectId) {
      setProjectId(id);
      setThreads(threadGroups[id] ?? []);
      setThreadId("");
      void loadThreads(id).catch((e) => {
        if (selectionRef.current.projectId === id) setNotice(messageOf(e));
      });
    }
    setView(remote ? "remote" : "chat");
    if (remote) setRightHidden(false);
  };
  const newThread = (owner = projectId) =>
    void action(async () => {
      const thread = await api<Thread>(`/projects/${owner}/threads`, {
        method: "POST",
        key: crypto.randomUUID(),
        body: { title: "Новый диалог" },
      });
      setProjectId(owner);
      setThreadId(thread.id);
      rememberDestination({ client: "codex", kind: "thread", id: thread.id });
      chooseSharedProject(owner);
      setThreads((list) => [thread, ...list.filter((item) => item.projectId === owner)]);
      setThreadGroups((groups) => ({ ...groups, [owner]: [thread, ...(groups[owner] ?? [])] }));
      void loadThreads(owner, thread.id).catch(() => {});
      setView("chat");
      setDrawer(false);
    });
  const send = async (
    text: string,
    settings: TurnSettings,
    attachments: string[],
    displayFiles: Attachment[] = [],
  ): Promise<boolean> => {
    if (busy || sendingRef.current) return false;
    sendingRef.current = true;
    setBusy(true);
    setSending(true);
    setSendError("");
    setWriteBlocked(false);
    setNotice("");
    const signature = JSON.stringify({ threadId, text, settings, attachments });
    const scope = "codex:" + threadId;
    let displayKey = "";
    try {
      const key = pendingSendKey(scope, signature);
      displayKey = "sending:" + key;
      showSending(threadId, displayKey, text, displayFiles);
      const accepted = await api<{ turnId: string }>(`/threads/${threadId}/turns`, {
        method: "POST",
        key,
        body: { text, settings, attachments },
      });
      completePendingSend(scope, key);
      settleSending(threadId, displayKey, accepted.turnId);
      // Metadata refresh cannot turn an acknowledged send into a failed send.
      void loadThreads(projectId, threadId).catch(() => {});
      return true;
    } catch (error) {
      if (displayKey) settleSending(threadId, displayKey);
      if (error instanceof ApiError && error.code === "MACHINE_RELEASED") throw error;
      setWriteBlocked(error instanceof ApiError && error.code === "THREAD_IN_USE");
      setSendError(messageOf(error));
      return false;
    } finally {
      sendingRef.current = false;
      setSending(false);
      setBusy(false);
    }
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: A different chat needs a fresh composer error.
  useEffect(() => {
    setSendError("");
    setWriteBlocked(false);
  }, [threadId]);
  useEffect(() => {
    if (!state.thread.id) return;
    const update = (list: Thread[]) =>
      list.map((t) =>
        t.id === state.thread.id
          ? { ...t, status: state.thread.status, activeTurnId: state.thread.activeTurnId }
          : t,
      );
    setThreads(update);
    setThreadGroups((groups) => ({
      ...groups,
      [state.thread.projectId]: update(groups[state.thread.projectId] ?? []),
    }));
  }, [state.thread.id, state.thread.projectId, state.thread.status, state.thread.activeTurnId]);
  const expandProject = useCallback(async (id: string) => {
    const data = await api<{ threads: Thread[]; warning?: string }>(`/projects/${id}/threads`);
    setThreadGroups((groups) => ({ ...groups, [id]: data.threads }));
    if (data.warning) setNotice(data.warning);
    return data.threads;
  }, []);
  const resume = async (): Promise<RecoveryOutcome> => {
    if (busy) return { ok: false, message: "Дождись завершения текущего действия." };
    setBusy(true);
    setNotice("");
    const selected = threadId;
    try {
      const restored = await api<Thread>(`/threads/${selected}/resume`, {
        method: "POST",
        timeoutMs: 60000,
      });
      if (selectionRef.current.threadId !== selected)
        return { ok: true, message: "Диалог восстановлен." };
      setSendError("");
      setWriteBlocked(false);
      // Recover access only: the owner decides when to send the preserved draft.
      await refresh().catch(() => {});
      reconnect();
      if (restored.status === "unknown")
        return { ok: false, message: "Состояние работы пока не подтверждено. Повтори проверку." };
      return {
        ok: true,
        message:
          restored.status === "running" || restored.status === "starting"
            ? "Связь восстановлена. Codex продолжает работу."
            : restored.status === "waiting_approval"
              ? "Связь восстановлена. Codex ждёт ответа."
              : "Диалог восстановлен. Чтобы продолжить задачу, отправь сообщение.",
      };
    } catch (error) {
      if (selectionRef.current.threadId === selected)
        setWriteBlocked(error instanceof ApiError && error.code === "THREAD_IN_USE");
      return { ok: false, message: messageOf(error) };
    } finally {
      setBusy(false);
    }
  };
  const showResult = (id: string, category: ResultCategory = "files") => {
    setArtifactRequest(null);
    setProjectTool(null);
    setResultCategory(category);
    setResultFocusVersion((v) => v + 1);
    setRightHidden(false);
    setFocusResult(id);
    setView("results");
  };
  const openProjectOverview = (id: string) => {
    rememberDestination({ client: "codex", kind: "project", id });
    setOverviewId(id);
    setDrawer(false);
  };
  const selectOverviewProject = () => {
    if (overviewProject) chooseSharedProject(overviewProject.id);
    if (!overviewProject || overviewProject.id === projectId) return;
    ++threadRequest.current;
    setProjectId(overviewProject.id);
    setThreadId("");
    setThreads(threadGroups[overviewProject.id] ?? []);
  };
  const openNotebookTarget = (target: NotebookLink) => {
    if (
      target.kind === "note" ||
      target.kind === "task" ||
      target.kind === "plan" ||
      target.kind === "report"
    ) {
      setNotebook({
        scope: target.projectId
          ? {
              client: target.client,
              projectId: target.projectId,
              name:
                projects.find((p) => p.id === target.projectId)?.name ??
                notebook?.scope?.name ??
                "Проект GPT",
            }
          : null,
        mode:
          target.kind === "task"
            ? "tasks"
            : target.kind === "plan"
              ? "plans"
              : target.kind === "report"
                ? "reports"
                : "notes",
        itemId: target.id,
      });
      return;
    }
    setNotebook(undefined);
    setProjectTool(null);
    setOverviewId("");
    if (target.client === "gpt") {
      setWorkspaceDestination({ target, version: Date.now() });
      setClient("gpt");
      return;
    }
    setClient("codex");
    if (target.kind === "project") {
      openMachineProject(target.id, false);
      return;
    }
    if (target.kind === "file" && target.projectId) {
      openMachineProject(target.projectId, false);
      setFileFocus({ path: target.id, projectId: target.projectId, version: Date.now() });
      setProjectTool("files", target.projectId);
      return;
    }
    if (target.threadId) {
      selectThread(target.threadId, target.projectId);
      if (target.kind === "result")
        setPendingNotebookResult({ threadId: target.threadId, id: target.id });
      else if (target.turnId || target.messageId)
        setPendingResultTurn({
          threadId: target.threadId,
          turnId: target.turnId ?? "",
          messageId: target.messageId,
        });
    }
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: Consume an explicit target once after its history mounts.
  useEffect(() => {
    if (
      !pendingNotebookResult ||
      state.loading ||
      state.thread.id !== pendingNotebookResult.threadId
    )
      return;
    showResult(pendingNotebookResult.id);
    setPendingNotebookResult(undefined);
  }, [pendingNotebookResult, state.loading, state.thread.id]);
  const deliveryNavigation = useRef(openNotebookTarget);
  deliveryNavigation.current = openNotebookTarget;
  useEffect(() => {
    const open = (event: Event) => {
      const target = (event as CustomEvent<NotebookLink>).detail;
      spaces.open(null);
      deliveryNavigation.current(target);
    };
    window.addEventListener("open-workspace-notice", open);
    return () => window.removeEventListener("open-workspace-notice", open);
  }, [spaces.open]);

  const previewRemote = useRef((id: string) => {
    openMachineProject(id, false);
    setRightHidden(false);
    setView("remote");
  });
  previewRemote.current = (id: string) => {
    setProjectTool(null);
    openMachineProject(id, false);
    setRightHidden(false);
    setView("remote");
  };
  useEffect(() => {
    const open = (e: Event) => deliveryNavigation.current((e as CustomEvent<NotebookLink>).detail);
    const remote = (e: Event) =>
      previewRemote.current((e as CustomEvent<{ projectId: string }>).detail.projectId);
    window.addEventListener("open-delivery-target", open);
    window.addEventListener("open-preview-remote", remote);
    return () => {
      window.removeEventListener("open-delivery-target", open);
      window.removeEventListener("open-preview-remote", remote);
    };
  }, []);
  const notebookPanel = (
    <NotebookPanel
      request={notebook}
      onClose={() => setNotebook(undefined)}
      onOpen={openNotebookTarget}
      onRequest={setNotebook}
    />
  );
  const openNotebook = (mode: "notes" | "tasks" | "plans" | "reports" = "notes") => {
    setDrawer(false);
    setSettings(false);
    setNotebook({
      mode,
      allProjects: true,
      scope:
        project && !project.unassigned
          ? { client: "codex", projectId: project.id, name: project.name }
          : null,
      target: threadId
        ? {
            client: "codex",
            kind: "thread",
            id: threadId,
            threadId,
            projectId,
            title: state.thread.title || "Диалог Codex",
          }
        : undefined,
    });
  };
  const showTurn = async (id: string, messageId?: string) => {
    const selected = threadId;
    if (!state.messages.some((m) => (messageId ? m.id === messageId : m.turnId === id))) {
      setNotice("Это сообщение выше в истории. Подгружаем нужный фрагмент…");
      // A bounded context request avoids downloading the whole conversation.
      const context = await api<History>(
        `/threads/${threadId}/history?${new URLSearchParams({ ...(id ? { turnId: id } : {}), ...(messageId ? { messageId } : {}) })}`,
      );
      if (selectionRef.current.threadId !== selected) return;
      window.dispatchEvent(
        new CustomEvent("codex-focus-history", { detail: { threadId, history: context } }),
      );
      setNotice("");
    }
    setFocusTurn("");
    setView("chat");
    setFocusMessage("");
    requestAnimationFrame(() => {
      setFocusTurn(id);
      setFocusMessage(messageId ?? "");
    });
  };
  // The destination history must mount before fetching an older result's turn context.
  // biome-ignore lint/correctness/useExhaustiveDependencies: This consumes each explicit navigation once after the selected history loads.
  useEffect(() => {
    if (!pendingResultTurn || state.loading || state.thread.id !== pendingResultTurn.threadId)
      return;
    const target = pendingResultTurn;
    setPendingResultTurn(undefined);
    void showTurn(target.turnId, target.messageId).catch((e) => setNotice(messageOf(e)));
  }, [pendingResultTurn, state.loading, state.thread.id]);
  const catalogWarning = useRef("");
  const catalogRefreshPending = useRef(new Set<string>());
  const currentProjects = useRef(projects);
  currentProjects.current = projects;
  const refreshCatalog = useCallback(
    async (force = false, targetMachine?: string) => {
      const refresh = async (machineId: string) => {
        if (catalogRefreshPending.current.has(machineId)) return;
        catalogRefreshPending.current.add(machineId);
        setSyncing(true);
        const currentMachine = () =>
          currentProjects.current.find((p) => p.id === selectionRef.current.projectId)?.machineId;
        try {
          const query = new URLSearchParams();
          if (force) query.set("refresh", "1");
          if (machineId) query.set("machineId", machineId);
          const data = await api<{
            projects: Project[];
            warnings?: string[];
            machineWarnings?: { machineId: string; message: string }[];
          }>("/projects" + (query.size ? "?" + query : ""));
          // Only merge rows from the machine which actually answered. A second
          // response may have left the gateway before the first one arrived.
          if (machineId) {
            setProjects((old) => {
              const pending = new Map(
                data.projects.filter((p) => p.machineId === machineId).map((p) => [p.id, p]),
              );
              const rows = old.flatMap((p) => {
                if (p.machineId !== machineId) return [p];
                const next = pending.get(p.id);
                pending.delete(p.id);
                return next ? [next] : [];
              });
              return [...rows, ...pending.values()];
            });
            if (currentMachine() !== machineId) return;
          } else setProjects(data.projects);
          const selected = selectionRef.current;
          const available = data.projects.filter(
            (p) => !p.archived && !p.deleted && (!machineId || p.machineId === machineId),
          );
          const project =
            available.find((p) => p.id === selected.projectId) ??
            available.find((p) => !p.serverArchived);
          const warning = data.machineWarnings
            ? (data.machineWarnings.find((w) => w.machineId === project?.machineId)?.message ?? "")
            : force
              ? (data.warnings?.[0] ?? "")
              : "";
          const previous = catalogWarning.current;
          catalogWarning.current = warning;
          if (warning && (force || warning !== previous)) setNotice(warning);
          else if (!warning && previous)
            setNotice((current) => (current === previous ? "" : current));
          if (project) {
            setProjectId(project.id);
            await loadThreads(project.id, selected.threadId);
          } else {
            setProjectId("");
            setThreadId("");
            setThreads([]);
          }
        } catch (e) {
          if (!machineId || currentMachine() === machineId) setNotice(messageOf(e));
        } finally {
          catalogRefreshPending.current.delete(machineId);
          if (!catalogRefreshPending.current.size) setSyncing(false);
        }
      };
      if (machines.some((m) => m.ownerServer))
        await Promise.all(
          machines
            .filter((m) => !targetMachine || m.id === targetMachine)
            .map((m) => refresh(m.id)),
        );
      else await refresh("");
    },
    [loadThreads, machines],
  );
  useEffect(() => {
    if (!initialized) return;
    const update = () => {
      if (document.visibilityState === "visible") void refreshCatalog();
    };
    if (firstSnapshot.current) {
      firstSnapshot.current = false;
      update();
    }
    const timer = setInterval(update, 60000);
    document.addEventListener("visibilitychange", update);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", update);
    };
  }, [initialized, refreshCatalog]);
  useEffect(() => {
    const changed = (event: Event) => {
      const detail = (event as CustomEvent<LibraryChange>).detail;
      if (detail.client !== "codex") return;
      if (detail.kind === "thread") {
        setThreadGroups((groups) =>
          Object.fromEntries(
            Object.entries(groups).map(([id, rows]) => [
              id,
              rows
                .filter(
                  (t) =>
                    t.id !== detail.id ||
                    !["archive", "delete"].includes(detail.action) ||
                    detail.value === false,
                )
                .map((t) =>
                  t.id === detail.id
                    ? {
                        ...t,
                        title: detail.action === "rename" ? detail.name : t.title,
                        pinned: detail.action === "pin" ? detail.value : t.pinned,
                      }
                    : t,
                ),
            ]),
          ),
        );
      }
      void refreshCatalog();
    };
    window.addEventListener(libraryEvent, changed);
    return () => window.removeEventListener(libraryEvent, changed);
  }, [refreshCatalog]);
  useEffect(() => {
    const library = navigationState.state.library ?? [];
    const selected = selectionRef.current;
    if (
      library.some(
        (e) =>
          (e.archived || e.deleted) &&
          ((e.kind === "thread" && e.id === selected.threadId) ||
            (e.kind === "project" && e.id === selected.projectId)),
      )
    )
      void refreshCatalog();
  }, [navigationState.state.library, refreshCatalog]);
  const personalServer = spaces.mode === "personal" && machines.some((m) => m.ownerServer);
  const sharedIds = new Set(
    spaces.catalog.spaces.flatMap((s) => s.projects.map((p) => p.personalProjectId)),
  );
  const hiddenProjects = new Set(
    navigationState.state.library
      ?.filter((e) => e.kind === "project" && (e.archived || e.deleted))
      .map((e) => e.id),
  );
  const personalChoices = personalServer
    ? projects.filter(
        (p) =>
          !sharedIds.has(p.id) &&
          machines.some((m) => m.id === p.machineId && !!m.ownerServer === !!p.ownerServer) &&
          !hiddenProjects.has(p.id),
      )
    : [];
  const onServer = !!project?.ownerServer;
  const serverHeader = onServer && !doctorSelected && !spaceHome;
  const serverChoice = personalChoices.some(
    (p) => p.ownerServer && !p.archived && !p.deleted && !p.serverArchived,
  );
  const canSwitch =
    serverChoice &&
    personalChoices.some((p) => !p.ownerServer && !p.archived && !p.deleted && !p.serverArchived);
  const switchingBlocked = !initialized || busy || sending;
  const selectedPersonal =
    initialized && !doctorSelected && personalChoices.some((p) => p.id === projectId);
  const currentDeviceId =
    selectedPersonal && !project?.archived && !project?.serverArchived && !project?.deleted
      ? project?.machineId
      : undefined;
  const currentChatId =
    selectedThread?.projectId === projectId &&
    selectedThread.historyMode !== "saved" &&
    !selectedThread.bridgeDoctor
      ? selectedThread.id
      : undefined;
  const emptyDestination = !threadId && threadGroups[projectId]?.length === 0;
  useEffect(() => {
    if (currentDeviceId && (currentChatId || emptyDestination))
      rememberWorkDevice(onServer, currentDeviceId, projectId, currentChatId ?? "");
  }, [onServer, currentDeviceId, projectId, currentChatId, emptyDestination]);
  const showWorkDevice = (server: boolean, remote = false) => {
    if (switchingBlocked) return;
    const destination = workDestination(personalChoices, server);
    if (!destination) return;
    const { project: next, thread: preferred } = destination;
    if (remote && !next.remoteAvailable) return;
    const list = threadGroups[next.id] ?? [];
    const cached = list.find(
      (t) =>
        t.projectId === next.id &&
        t.id === preferred &&
        t.historyMode !== "saved" &&
        !t.bridgeDoctor &&
        !navigationState.state.library?.some(
          (e) => e.kind === "thread" && e.id === t.id && (e.archived || e.deleted),
        ),
    );
    ++threadRequest.current;
    selectionRef.current = { projectId: next.id, threadId: cached?.id ?? "" };
    setClient("codex");
    setMachinePanel(false);
    setOverviewId("");
    setProjectGpt(null);
    setNotice("");
    setFocusTurn("");
    setProjectId(next.id);
    setThreads(list);
    setThreadId(cached?.id ?? "");
    setView(remote ? "remote" : "chat");
    if (remote) setRightHidden(false);
    // Validate the remembered thread against that project's saved list.
    // This must not wait on the last machine or implicitly resume a writer.
    void loadThreads(next.id, preferred, true, true).catch((e) => {
      if (selectionRef.current.projectId === next.id) setNotice(messageOf(e));
    });
  };
  // Keep the server target even if there is no computer to switch back to.
  const workDevice =
    canSwitch || (personalServer && onServer)
      ? {
          canSwitch,
          server: onServer,
          machineId: project?.machineId,
          disabled: switchingBlocked,
          toggle: () => showWorkDevice(!onServer),
        }
      : undefined;
  const goToWorkDevice = (server: boolean, remote = false) => {
    setDrawer(false);
    showWorkDevice(server, remote);
  };
  const canOpenTools =
    !spaceHome &&
    project &&
    !project.archived &&
    !project.serverArchived &&
    !project.deleted &&
    threadId &&
    state.thread.id === threadId &&
    state.thread.projectId === projectId &&
    !state.thread.bridgeDoctor &&
    state.thread.historyMode !== "saved";
  const openTool = (tab: ToolRequest["tab"]) => {
    if (!canOpenTools) return;
    setDrawer(false);
    setOverviewId("");
    setProjectGpt(null);
    setView("chat");
    setToolRequest({ threadId, projectId, tab });
  };
  useWorkspaceCommandSource("global", {
    client,
    actions: {
      "switch-client": () => {
        switchWorkspaceMode(
          nextWorkspaceMode(
            client === "gpt" ? "gpt" : spaces.mode === "spaces" ? "spaces" : "codex",
            spaces.enabled,
          ),
        );
      },
      devices: () => {
        setDrawer(false);
        openDevices(client === "codex" ? workDevice?.machineId : undefined);
      },
      ...(serverChoice && !switchingBlocked
        ? {
            ...(onServer && canSwitch ? { "computer-home": () => goToWorkDevice(false) } : {}),
            ...(!onServer || client !== "codex" || view !== "chat"
              ? { "server-home": () => goToWorkDevice(true) }
              : {}),
            ...(machines.some((m) => m.ownerServer && m.remoteAvailable)
              ? { "server-remote": () => goToWorkDevice(true, true) }
              : {}),
          }
        : {}),
      settings: () => {
        setDrawer(false);
        setSettings(true);
      },
      remote: () => {
        setDrawer(false);
        setPcRemote(true);
      },
      ...(spaces.enabled
        ? {
            communication: () => {
              setDrawer(false);
              window.dispatchEvent(new CustomEvent("open-human-conversation", { detail: "" }));
            },
            notifications: () => {
              setDrawer(false);
              spaces.open({ kind: "invitations" });
            },
          }
        : {}),
    },
    open: (item) => {
      const ref = item.ref;
      const ownerId =
        item.projectId ?? (ref.kind === "project" || ref.kind === "discuss" ? ref.id : "");
      const destinationSpace =
        ref.client === "codex"
          ? spaces.catalog.spaces.find((s) =>
              s.projects.some((p) => p.personalProjectId === ownerId),
            )
          : undefined;
      const nextMode = destinationSpace ? "spaces" : "personal";
      const nextEntry = spaces.entry + (spaces.mode === nextMode ? 0 : 1);
      if (ref.client === "codex") switchSpaceMode(nextMode);
      setDrawer(false);
      if (ref.client === "codex" && ref.kind === "discuss") {
        setClient("codex");
        setProjectGpt({ id: ref.id, name: item.title });
      } else if (ref.client === "codex" && ref.kind === "project") {
        setClient("codex");
        openProjectOverview(ref.id);
      } else if (ref.client !== "shared")
        openNotebookTarget({
          client: ref.client,
          kind: ref.kind === "project" ? "project" : "thread",
          id: ref.id,
          title: item.title,
          projectId: item.projectId,
          ...(ref.kind === "thread" ? { threadId: ref.id } : {}),
          availability: "available",
        });
      if (destinationSpace && ownerId) {
        spaces.select(destinationSpace.id);
        setSharedSelection({ entry: nextEntry, space: destinationSpace.id, project: ownerId });
      }
    },
  });
  useWorkspaceCommandSource(
    "codex",
    client === "codex"
      ? {
          client: "codex",
          projectId: spaceHome ? undefined : projectId,
          fileSearch:
            !spaceHome &&
            project?.fileSearchScope &&
            !project.unassigned &&
            !project.deleted &&
            !project.archived &&
            !project.serverArchived
              ? {
                  checkout: project.fileSearchScope,
                  name: project.name,
                  open: (path) => {
                    setDrawer(false);
                    setFileFocus((v) => ({ path, projectId: project.id, version: v.version + 1 }));
                    setProjectTool("files", project.id);
                  },
                }
              : undefined,
          actions: {
            ...(!spaceHome && project && !project.unassigned
              ? {
                  home: () => openProjectOverview(project.id),
                  work: () => {
                    setOverviewId("");
                    setProjectGpt(null);
                    setView("chat");
                    setDrawer(false);
                  },
                  discuss: () => {
                    rememberDestination({ client: "codex", kind: "discuss", id: project.id });
                    setProjectGpt({ id: project.id, name: project.name });
                    setDrawer(false);
                  },
                  files: () => {
                    setDrawer(false);
                    setProjectTool("files");
                  },
                  git: () => {
                    setDrawer(false);
                    setProjectTool("git");
                  },
                }
              : {}),
            ...(!spaceHome && projectId && !busy ? { "new-chat": () => newThread() } : {}),
            ...(!spaceHome && threadId
              ? {
                  results: () => {
                    setDrawer(false);
                    showResult("");
                  },
                }
              : {}),
            ...(canOpenTools
              ? {
                  "codex-tools": () => openTool("tools"),
                  "codex-goal": () => openTool("goal"),
                  "codex-review": () => openTool("review"),
                  "codex-compact": () => openTool("compact"),
                  "codex-overview": () => openTool("overview"),
                  "codex-related": () => openTool("related"),
                  "codex-sections": () => openTool("sections"),
                  "codex-processes": () => openTool("processes"),
                  "codex-skills": () => openTool("skills"),
                  "codex-memory": () => openTool("memory"),
                }
              : {}),
            reports: () => openNotebook("reports"),
            notes: () => openNotebook(),
            tasks: () => openNotebook("tasks"),
            plans: () => openNotebook("plans"),
            "content-search": () => {
              setDrawer(false);
              setContentSearch({
                client: "codex",
                threadId,
                projectId: spaceHome ? undefined : projectId,
              });
            },
          },
        }
      : null,
  );
  useWorkspaceCommandSource("shared", {
    client,
    actions: {},
    open: ({ ref }) => {
      if (ref.kind === "conversation") {
        window.dispatchEvent(new CustomEvent("open-human-conversation", { detail: ref.id }));
        return;
      }
      if (ref.kind === "brainstorm") {
        setClient("codex");
        setDrawer(false);
        spaces.open({ kind: "brainstorm", id: ref.id });
        return;
      }
      setClient("codex");
      setDrawer(false);
      spaces.setMode("spaces");
      spaces.select(ref.id);
      if (ref.kind === "activity") spaces.open({ kind: "activity", id: ref.id });
    },
  });
  const navigation = (
    <ProjectNavigation
      spaces={spaces}
      onClient={switchWorkspaceMode}
      projects={projects}
      activity={navigationState.state}
      threadGroups={threadGroups}
      projectId={projectId}
      threadId={threadId}
      busy={busy}
      loading={!initialized || syncing}
      workDevice={workDevice}
      onExpand={expandProject}
      onNotebook={() => openNotebook()}
      onPlan={() => openNotebook("tasks")}
      onPlans={() => openNotebook("plans")}
      onOverview={openProjectOverview}
      onThread={selectThread}
      onNewThread={newThread}
      onNewProject={() => {
        setDrawer(false);
        setCreateProject({ machineId: project?.machineId });
      }}
      onRefresh={() => void refreshCatalog(true)}
      onClose={() => setDrawer(false)}
      onRemote={() => {
        setDrawer(false);
        setPcRemote(true);
      }}
      onSettings={() => {
        setDrawer(false);
        setSettings(true);
      }}
    />
  );
  const tab = (name: View, label: string, icon: string) => (
    <button
      type="button"
      className={view === name ? "active" : ""}
      onClick={() => {
        if (name !== "chat") setRightHidden(false);
        setView(name);
      }}
      aria-current={view === name ? "page" : undefined}
    >
      <Icon name={icon} />
      <span>{label}</span>
      {name === "results" && resultCount > 0 && <span className="tab-count">{resultCount}</span>}
    </button>
  );
  const workspace =
    client === "gpt" ? (
      <>
        {contentSearch && (
          <ContentSearch
            request={contentSearch}
            onClose={() => setContentSearch(null)}
            onTarget={openNotebookTarget}
          />
        )}
        <GptLoadBoundary onCodex={() => switchWorkspaceMode("codex")}>
          <Suspense
            fallback={
              <div className="boot-screen">
                <span className="spinner" />
              </div>
            }
          >
            <GptWorkspace
              navigation={{ open: drawer, wide, onChange: setDrawer }}
              notificationTarget={notificationTarget}
              onNotificationHandled={notificationHandled}
              onCodex={() => switchWorkspaceMode("codex")}
              onSpaces={spaces.enabled ? () => switchWorkspaceMode("spaces") : undefined}
              onCodexProject={openMachineProject}
              onWorkspaceTarget={openNotebookTarget}
              onNotebook={setNotebook}
              notebookOpen={!!notebook}
              workspaceDestination={workspaceDestination}
              settings={settings}
              overlayOpen={machinePanel || pcRemote}
              onSettings={(open = true) => setSettings(open)}
              onRemote={() => setPcRemote(true)}
            />
          </Suspense>
        </GptLoadBoundary>
      </>
    ) : (
      <div
        className={`workspace ${navCollapsed ? "nav-collapsed" : ""}`}
        data-view={view}
        data-right-hidden={rightHidden}
        data-remote-immersive={!spaceHome && remoteImmersive}
        data-space-home={spaceHome}
        ref={root}
        style={{ "--right-width": rightWidth ? `${rightWidth}%` : undefined } as CSSProperties}
      >
        <aside className="desktop-nav">
          {navigation}
          <NavigationDivider />
        </aside>
        <header className="workspace-header">
          {scheduleNotice && (
            <CodexScheduleWindow
              key={scheduleNotice.projectId + scheduleNotice.chatRole + scheduleNotice.threadId}
              {...scheduleNotice}
              onClose={() => setScheduleNotice(undefined)}
            />
          )}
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
            data-server={serverHeader || undefined}
            aria-description={serverHeader ? "На сервере" : undefined}
            aria-label={spaceHome ? "Обзор пространства" : "Обзор текущего проекта"}
            disabled={doctorSelected || (!spaceHome && (!project || project.unassigned))}
            onClick={() =>
              spaceHome
                ? selectedSpace
                  ? spaces.open({ kind: "settings", id: selectedSpace.id })
                  : setDrawer(true)
                : project && openProjectOverview(project.id)
            }
          >
            <span>
              <Icon name={doctorSelected ? "chat" : serverHeader ? "server" : "folder"} size={17} />
              <b className="workspace-name">
                {doctorSelected
                  ? "Bridge Doctor"
                  : spaceHome
                    ? (selectedSpace?.title ?? "Общие пространства")
                    : (project?.name ?? "Рабочее пространство")}
              </b>
            </span>
            <small>
              {doctorSelected
                ? "Диагностика GPT"
                : spaceHome
                  ? "Выберите проект"
                  : view === "overview"
                    ? "Обзор проекта"
                    : (selectedThreadTitle ?? "Выбери диалог")}
            </small>
          </button>
          <div className="header-connection">
            <span
              className={
                sending || ["running", "starting"].includes(state.thread.status)
                  ? "spinner"
                  : `status-dot ${["waiting_approval", "failed", "interrupted"].includes(state.thread.status) ? "attention" : state.connection === "connected" ? "online" : ""}`
              }
              role="img"
              aria-label={
                state.thread.status === "waiting_approval"
                  ? "Codex ждёт ответа"
                  : state.thread.status === "failed"
                    ? "Ход завершился с ошибкой"
                    : state.thread.status === "interrupted"
                      ? "Ход остановлен"
                      : sending || ["running", "starting"].includes(state.thread.status)
                        ? "Codex работает"
                        : "Соединение"
              }
            />
            <span>
              {threadId
                ? state.thread.status === "failed"
                  ? "Ход завершился с ошибкой"
                  : state.thread.status === "interrupted"
                    ? "Ход остановлен"
                    : state.connection === "connected"
                      ? "На связи"
                      : "Подключение…"
                : "Личный Hub"}
            </span>
          </div>

          <button
            type="button"
            className="icon-button wide-pane-control"
            aria-label={rightHidden ? "Показать правую панель" : "Скрыть правую панель"}
            title={rightHidden ? "Показать правую панель" : "Скрыть правую панель"}
            aria-expanded={!rightHidden}
            aria-controls="support-panel"
            onClick={() => setRightHidden((value) => !value)}
          >
            <Icon name="panel-right" />
          </button>
          <button
            type="button"
            className="icon-button"
            onClick={() => newThread()}
            disabled={spaceHome || busy || !projectId}
            aria-label="Создать диалог"
          >
            <Icon name="plus" />
          </button>
          <SpaceChatButton spaces={spaces} projectId={projectId} />
          {!spaceHome && projectId && threadId && !project?.unassigned && (
            <CodexScheduleButton
              key={projectId + ":" + threadId}
              projectId={projectId}
              threadId={threadId}
            />
          )}
          <button
            type="button"
            className="icon-button header-files"
            aria-label="Файлы проекта"
            title={project ? `Файлы: ${project.name}` : "Выбери проект"}
            aria-expanded={projectTool === "files"}
            aria-haspopup="dialog"
            disabled={spaceHome || !project || project.unassigned}
            onClick={() => {
              setProjectTool("files");
            }}
          >
            <Icon name="folder" />
          </button>
          <button
            type="button"
            className="icon-button header-git"
            aria-label="Git проекта"
            title={project ? `Git: ${project.name}` : "Выбери проект"}
            aria-expanded={projectTool === "git"}
            aria-haspopup="dialog"
            disabled={spaceHome || !project || project.unassigned}
            onClick={() => setProjectTool("git")}
          >
            <Icon name="branch" />
          </button>
        </header>
        {notice && (
          <div className="global-notice" role="status">
            <span>{notice}</span>
            <button
              type="button"
              className="icon-button"
              onClick={() => setNotice("")}
              aria-label="Закрыть уведомление"
            >
              <Icon name="close" size={17} />
            </button>
          </div>
        )}
        {spaceHome && (
          <main className="space-home">
            <Icon name="people" size={42} />
            <h2>{selectedSpace ? "Выберите проект" : "Выберите пространство и проект"}</h2>
            <p>Откройте проект в левой панели, чтобы продолжить работу.</p>
            <button
              className="secondary"
              type="button"
              onClick={() => {
                setNavCollapsed(false);
                if (!wide) setDrawer(true);
              }}
            >
              Выбрать проект
            </button>
          </main>
        )}
        {overviewProject && !overviewProject.unassigned && (
          <ProjectOverviewModal
            key={`overview:${overviewId}`}
            onClose={() => setOverviewId("")}
            scope={{ client: "codex", projectId: overviewId, name: overviewProject.name }}
            onTarget={openNotebookTarget}
            onNotebook={setNotebook}
            onNew={() => newThread(overviewId)}
            onProjectGpt={() => {
              rememberDestination({ client: "codex", kind: "discuss", id: overviewId });
              setProjectGpt({ id: overviewId, name: overviewProject.name });
            }}
            onFiles={() => {
              selectOverviewProject();
              setProjectTool("files", overviewId);
            }}
            onGit={() => {
              selectOverviewProject();
              setProjectTool("git", overviewId);
            }}
            onResults={() => {
              selectOverviewProject();
              setFocusResult("");
              setView("results");
              setRightHidden(false);
            }}
            onMachines={() => setMachinePanel(true)}
            onRemote={() => {
              selectOverviewProject();
              setView("remote");
              setRightHidden(false);
            }}
          />
        )}
        <main className="workspace-content" hidden={spaceHome}>
          <Chat
            onRecent={(id) => void showTurn(id).catch((e) => setNotice(messageOf(e)))}
            onRelated={(id) => selectThread(id, projectId)}
            onSectionChange={(result) => {
              if (result.projectId !== projectId || result.threadId !== threadId || !project)
                return;
              const machineId = project.machineId;
              const update = (list: Thread[]) =>
                list.map((t) => {
                  if (t.historyMode === "saved") return t;
                  if (
                    result.kind === "move" &&
                    t.id === result.threadId &&
                    t.projectId === result.projectId
                  )
                    return { ...t, section: result.section ?? undefined };
                  if (
                    result.kind === "renameSection" &&
                    result.section &&
                    t.section?.id === result.section.id
                  )
                    return { ...t, section: result.section };
                  return t;
                });
              setThreads(update);
              setThreadGroups((groups) =>
                Object.fromEntries(
                  Object.entries(groups).map(([id, list]) => [
                    id,
                    projects.some((p) => p.id === id && p.machineId === machineId)
                      ? update(list)
                      : list,
                  ]),
                ),
              );
            }}
            toolRequest={toolRequest}
            consumeToolRequest={consumeToolRequest}
            onFiles={project && !project.unassigned ? () => setProjectTool("files") : undefined}
            onDesktop={
              project?.ownerServer
                ? () => {
                    setView("remote");
                    setRightHidden(false);
                  }
                : undefined
            }
            onFork={
              project && !project.archived && !project.serverArchived && !project.deleted
                ? (thread) => {
                    const owner = thread.projectId;
                    const add = (list: Thread[]) => [
                      thread,
                      ...list.filter((t) => t.id !== thread.id),
                    ];
                    setThreadGroups((groups) => ({ ...groups, [owner]: add(groups[owner] ?? []) }));
                    if (
                      selectionRef.current.threadId !== threadId ||
                      selectionRef.current.projectId !== owner
                    )
                      return;
                    setThreads(add);
                    selectThread(thread.id, owner);
                  }
                : undefined
            }
            onCapture={(message) =>
              setNotebook({
                mode: "notes",
                scope:
                  project && !project.unassigned
                    ? { client: "codex", projectId: project.id, name: project.name }
                    : null,
                capture: {
                  scope:
                    project && !project.unassigned
                      ? { client: "codex", projectId: project.id, name: project.name }
                      : null,
                  text: message.text,
                  role: message.role === "user" ? "user" : "assistant",
                  target: {
                    client: "codex",
                    kind: "thread",
                    id: threadId,
                    threadId,
                    projectId,
                    turnId: message.turnId ?? undefined,
                    messageId: message.id,
                    title: state.thread.title || "Чат Codex",
                  },
                },
              })
            }
            machineId={project?.machineId}
            machineName={project?.machineName}
            ownerServer={project?.ownerServer}
            projectId={projectId}
            threadId={threadId}
            state={state}
            sending={sending}
            sendError={sendError}
            writeBlocked={writeBlocked}
            visible={!spaceHome && view !== "overview" && (wide || view === "chat")}
            speechVisible={
              !overviewId &&
              !projectGpt &&
              !drawer &&
              !settings &&
              !pcRemote &&
              !machinePanel &&
              !notebook &&
              !createProject &&
              !remoteImmersive &&
              !resultOverlay
            }
            canMarkSeen={
              !overviewId &&
              !projectGpt &&
              view !== "overview" &&
              !pendingNotebookResult &&
              !drawer &&
              !settings &&
              !pcRemote &&
              !machinePanel &&
              !notebook &&
              !createProject &&
              !remoteImmersive &&
              !resultOverlay &&
              navigationState.connected
            }
            completion={navigationState.state.threads.find((t) => t.id === threadId)}
            busy={busy}
            results={results}
            focusTurn={focusTurn}
            focusMessage={focusMessage}
            onSend={send}
            onStop={() =>
              void action(() => api(`/threads/${threadId}/interrupt`, { method: "POST" }))
            }
            onOlder={older}
            onCreate={() => newThread()}
            onDecision={(id, decision) =>
              void action(() =>
                api(`/approvals/${id}`, {
                  method: "POST",
                  key: crypto.randomUUID(),
                  body: { decision },
                }),
              )
            }
            onAnswer={(id, answers) =>
              void action(() =>
                api(`/approvals/${id}/answers`, {
                  method: "POST",
                  key: crypto.randomUUID(),
                  body: { answers },
                }),
              )
            }
            onResult={showResult}
            onArtifact={(request) => {
              showResult("");
              setArtifactRequest(request);
            }}
            onReconnect={resume}
            onLatest={() => void refresh().catch((e) => setNotice(messageOf(e)))}
          />
          <PaneDivider
            value={rightWidth || (legacyLayout ? 38 : 34)}
            onChange={(value) => {
              setRightWidth(value);
              try {
                localStorage.setItem("codex-right-width", String(value));
              } catch {
                /* Optional preference. */
              }
            }}
          />
          <div className="support-pane" id="support-panel">
            <div className="support-tabs">
              {tab("results", "Результаты", "results")}
              {tab("activity", "Активность", "activity")}
            </div>
            <ResultFeed
              onCount={setResultCount}
              onSaveLink={(r) =>
                setNotebook({
                  scope: project
                    ? { client: "codex", projectId: project.id, name: project.name }
                    : null,
                  target: {
                    client: "codex",
                    kind: "result",
                    id: r.id,
                    title: r.title,
                    threadId: r.threadId ?? threadId,
                    projectId,
                    turnId: r.turnId ?? undefined,
                  },
                })
              }
              onFile={(raw) => {
                const root = (project?.workingDirectory ?? "")
                  .replaceAll("\\", "/")
                  .replace(/\/$/, "");
                let path = raw.replaceAll("\\", "/");
                const matches = /^[A-Za-z]:/.test(root)
                  ? path.toLowerCase().startsWith(root.toLowerCase() + "/")
                  : path.startsWith(root + "/");
                if (matches) path = path.slice(root.length + 1);
                if (/^(?:\/|[A-Za-z]:)/.test(path)) {
                  setNotice("Файл находится вне выбранного проекта.");
                  return;
                }
                setFileFocus((v) => ({ path, version: v.version + 1, projectId }));
                setProjectTool("files");
              }}
              key={`thread-results:${threadId}`}
              endpoint={threadId ? "/threads/" + encodeURIComponent(threadId) + "/results" : ""}
              revision={
                String(state.revision) +
                ":" +
                libraryRevision +
                ":" +
                results.map((r) => r.id).join(",")
              }
              onOverlayChange={setResultOverlay}
              visible={!spaceHome && (view === "results" || view === "chat")}
              focusId={focusResult}
              reveal={artifactRequest?.scope === threadId ? artifactRequest : null}
              focusCategory={resultCategory}
              focusVersion={resultFocusVersion}
              onTurn={(id, source) => {
                if (source && source !== threadId) {
                  threadRequest.current++;
                  setThreadId(source);
                  setView("chat");
                  setPendingResultTurn({ threadId: source, turnId: id });
                } else void showTurn(id).catch((e) => setNotice(messageOf(e)));
              }}
            />
            <ActivityPane
              threadId={threadId}
              items={activity}
              visible={!spaceHome && view === "activity"}
              hasMore={!!activityCursor}
              onOlder={() =>
                void action(async () => {
                  const data = await api<{ items: Activity[]; nextBefore: number | null }>(
                    `/threads/${threadId}/activity?before=${activityCursor}`,
                  );
                  setActivity((old) => [...old, ...data.items]);
                  setActivityCursor(data.nextBefore);
                })
              }
            />
            <Remote
              projectId={projectId}
              threadId={threadId}
              visible={!spaceHome && view === "remote" && (!wide || !rightHidden)}
              available={!!project?.remoteAvailable}
              onImmersiveChange={setRemoteImmersive}
              onBack={() => setView("chat")}
              onSnapshot={() => {
                setNotice("Снимок сохранён в результатах");
                void loadResults();
              }}
            />
          </div>
        </main>
        <nav className="mobile-tabs" aria-label="Разделы рабочего пространства">
          {tab("chat", "Чат", "chat")}
          {tab("results", "Результаты", "results")}
        </nav>
        {projectGpt && (
          <ProjectGptWindow
            key={`project-gpt:${projectGpt.id}`}
            projectId={projectGpt.id}
            name={projectGpt.name}
            initialHandoff={projectGpt.handoff}
            onPrepared={(target) => {
              setProjectGpt(null);
              setOverviewId("");
              openMachineProject(target.projectId!, false);
              openNotebookTarget(target);
            }}
            onClose={() => setProjectGpt(null)}
            onSettings={() => setSettings(true)}
            onRemote={() => setPcRemote(true)}
          />
        )}
        {spaces.window && (
          <CollaborationWindow
            onDiscuss={(handoff) =>
              setProjectGpt({ id: handoff.projectId, name: handoff.name, handoff })
            }
            spaces={spaces}
            projects={projects}
            createdProjectId={spaceProjectCreated}
            onProject={(id) => {
              spaces.open(null);
              setDrawer(false);
              openProjectOverview(id);
            }}
            onChat={(id, owner) => {
              spaces.open(null);
              selectThread(id, owner);
            }}
            onNewProject={(seed) => {
              setSharedProjectSeed(seed);
              spaceProjectCreation.current = true;
              setCreateProject({ machineId: project?.machineId });
            }}
          />
        )}
        <ProjectDialog
          open={!!createProject}
          seed={sharedProjectSeed}
          preferredMachineId={createProject?.machineId ?? project?.machineId}
          machines={machines}
          onClose={() => {
            projectSetupGeneration.current++;
            setCreateProject(undefined);
            setSharedProjectSeed(undefined);
            spaceProjectCreation.current = false;
          }}
          onCreated={async (p) => {
            const generation = projectSetupGeneration.current;
            const data = await api<{ projects: Project[] }>(
              `/projects?refresh=1${p.machineId ? `&machineId=${encodeURIComponent(p.machineId)}` : ""}`,
            );
            setProjects(data.projects);
            if (generation !== projectSetupGeneration.current) return;
            if (spaceProjectCreation.current) {
              setSpaceProjectCreated(p.id);
              return;
            }
            setProjectId(p.id);
            setThreads([]);
            setThreadId("");
            setView("chat");
            await loadThreads(p.id);
          }}
        />
        <dialog
          className="project-sheet"
          aria-label="Проекты и диалоги"
          ref={drawerDialog}
          onCancel={(event) => {
            event.preventDefault();
            setDrawer(false);
          }}
        >
          <div className="sheet-content">{navigation}</div>
        </dialog>
        {contentSearch && (
          <ContentSearch
            request={contentSearch}
            onClose={() => setContentSearch(null)}
            onTarget={openNotebookTarget}
          />
        )}
      </div>
    );
  return (
    <>
      {workspace}
      {notebookPanel}
      {toolWindows
        .filter((item) => projects.some((project) => project.id === item.projectId))
        .map((item) =>
          item.mode === "git" ? (
            <ProjectGit
              key={`git:${item.projectId}`}
              reviewThread={
                client === "codex" &&
                item.projectId === projectId &&
                threadId &&
                state.thread.id === threadId &&
                state.thread.projectId === item.projectId &&
                !state.thread.bridgeDoctor &&
                state.thread.historyMode !== "saved"
                  ? {
                      id: threadId,
                      title: state.thread.title,
                      blocked: writeBlocked || sending || state.loading,
                    }
                  : undefined
              }
              projectId={item.projectId}
              projectName={item.projectName}
              onBack={() => setToolWindows((old) => old.filter((other) => other !== item))}
              onOpenFiles={(path) => {
                setFileFocus((v) => ({ path, projectId: item.projectId, version: v.version + 1 }));
                setProjectTool("files", item.projectId);
              }}
            />
          ) : (
            <ProjectFiles
              key={`${item.mode}:${item.projectId}`}
              {...item}
              visible
              focus={fileFocus}
              onBack={() => setToolWindows((old) => old.filter((other) => other !== item))}
              onOpenFiles={(path) => {
                setFileFocus((v) => ({ path, projectId: item.projectId, version: v.version + 1 }));
                setProjectTool("files", item.projectId);
              }}
            />
          ),
        )}
      <WorkspaceCommandHost onTarget={openNotebookTarget} />
      <WorkspaceHelp topic={client === "gpt" ? "gpt" : "codex"} />
      <WorkspaceSettings
        client={client}
        open={settings}
        onClose={() => setSettings(false)}
        machines={machines}
        project={project}
        threadId={threadId}
        theme={theme}
        onTheme={setTheme}
        onSession={onSession}
        onLogout={onLogout}
        onMachines={() => {
          setSettings(false);
          setMachinePanel(true);
        }}
        onMachineProject={(id, remote) => {
          setSettings(false);
          openMachineProject(id, remote);
        }}
        onActivity={() => {
          setSettings(false);
          setClient("codex");
          setRightHidden(false);
          setView("activity");
        }}
        onTarget={(target) => {
          setSettings(false);
          openNotebookTarget(target);
        }}
        onRefreshCodex={(machineId) => refreshCatalog(true, machineId)}
      />
      {pcRemote && (
        <PcRemote
          projects={
            client === "codex" && personalServer && project?.machineId
              ? projects.filter((p) => p.machineId === project.machineId)
              : projects
          }
          machines={machines}
          projectId={projectId}
          threadId={client === "codex" ? threadId : ""}
          onClose={() => setPcRemote(false)}
          onSettings={() => {
            setPcRemote(false);
            setSettings(true);
          }}
          onSnapshot={() => {
            void loadResults();
          }}
        />
      )}
      <MachineHealthPanel
        open={machinePanel}
        onClose={() => setMachinePanel(false)}
        onMaintenance={() => {
          setMachinePanel(false);
          setSettings(true);
        }}
        onProject={openMachineProject}
      />
    </>
  );
}
