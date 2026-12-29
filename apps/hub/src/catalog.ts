import { createHash, randomUUID } from "node:crypto";
import { join, posix, win32 } from "node:path";
import { type CodexClient, codexImageSources } from "@codex-web/codex";
import { assertProjectRoot, projectPathAllowed, verifyProjectRoot } from "@codex-web/machines";
import {
  type ChatSection,
  chatQuestions,
  type HubConfig,
  HubError,
  type MachineConfig,
  type ManagementResult,
  type ProjectConfig,
  turnSettingsSchema,
} from "@codex-web/shared";
import { Artifacts } from "./artifacts.js";
import { readChatLog, saveChatLog } from "./chat-log.js";
import { observeScheduleReceipt } from "./codex-schedules.js";
import { GeneratedArtifacts } from "./generatedArtifacts.js";
import { gptResultContent } from "./gpt-result-content.js";
import { type EntityAction, Library } from "./library.js";
import { displayUserText, NativeImages, nativeImageMessageId } from "./nativeImages.js";
import { Previews } from "./previews.js";
import type { MessageRecord, Store, ThreadRecord } from "./store.js";
import { chatSection } from "./thread-management.js";
import { visibleCodexThreadSql } from "./thread-visibility.js";

const obj = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const str = (v: unknown, max = 200000) => (typeof v === "string" ? v.slice(0, max) : "");
const array = (v: unknown) => (Array.isArray(v) ? v.map(obj) : []);
const iso = (v: unknown) =>
  new Date(typeof v === "number" && v > 0 ? v * 1000 : Date.now()).toISOString();
export type CatalogProject = ProjectConfig & {
  sourceId?: string;
  recoverySourceId?: string;
  roots?: string[];
  position?: number;
  discovered?: boolean;
  unassigned?: boolean;
};
type Cursor = {
  logEpoch?: number;
  pageSize?: number;
  matchedUsers?: string[];
  rpc?: string;
  pending: MessageRecord[];
  offset: number;
  kind: "items" | "turns";
  turnId?: string;
};
type HistoryPage = {
  sourceVersion?: number;
  messages: MessageRecord[];
  nextBefore: string | null;
  hasMore: boolean;
  lastSeq: number;
  contextTurn?: string;
  hasNewer?: boolean;
};

/** Native Codex metadata is the source. Only small catalog snapshots live in Hub storage. */
export class Catalog {
  private logPending?: Promise<void>;
  private logStopped = false;
  private logAttempts = new Map<string, number>();
  /** One background reader per account; no writes or retries of native user input. */
  syncChatLogs(machineId: string): Promise<void> {
    if (this.logStopped) return Promise.resolve();
    if (this.logPending) return this.logPending;
    this.logPending = (async () => {
      const projects = this.projects().filter((p) => p.machineId === machineId && !p.unassigned);
      const threads = this.store.db
        .prepare("SELECT id FROM threads WHERE diagnostic=0 ORDER BY updatedAt DESC")
        .all();
      for (const row of threads) {
        if (this.logStopped) break;
        const thread = this.store.thread(String(row.id));
        if (
          thread.historyMode === "saved" ||
          !projects.some((p) => p.id === thread.projectId) ||
          this.library.get("thread", thread.codexThreadId)?.deleted
        )
          continue;
        const state = this.store.db
          .prepare("SELECT * FROM chat_log_sync WHERE threadId=?")
          .get(thread.id);
        const version = thread.sourceUpdatedAt ?? 0;
        if (state?.complete && state.version === version) continue;
        // Existing discovery notifications are the trigger, not an archive polling loop.
        // A failed read at the same source version waits for a change or an explicit retry.
        if (this.logAttempts.get(thread.id) === version) continue;
        this.logAttempts.set(thread.id, version);
        this.invalidate(thread.id);
        const known = state?.complete
          ? new Set(
              this.store.db
                .prepare("SELECT id FROM chat_log_messages WHERE threadId=?")
                .all(thread.id)
                .map((r) => String(r.id)),
            )
          : new Set<string>();
        try {
          let before = !state?.complete && state?.cursor ? String(state.cursor) : undefined;
          const cursors = new Set<string>();
          do {
            const page = await this.logHistory(thread, before);
            if (this.logStopped) return;
            if (known.size && page.messages.length && page.messages.every((m) => known.has(m.id)))
              break;
            before = page.hasMore ? (page.nextBefore ?? undefined) : undefined;
            if (before && cursors.has(before)) throw new Error("HISTORY_CURSOR_REPEATED");
            if (before) cursors.add(before);
            this.store.db
              .prepare(
                "INSERT INTO chat_log_sync(threadId,cursor,updatedAt,version) VALUES(?,?,?,?) ON CONFLICT(threadId) DO UPDATE SET cursor=excluded.cursor,updatedAt=excluded.updatedAt",
              )
              .run(thread.id, before ?? null, Date.now(), version);
            // Yield between pages; archive backfill must not monopolize the event loop.
            await new Promise<void>((resolve) => setImmediate(resolve));
          } while (before);
          this.store.db
            .prepare(
              "INSERT INTO chat_log_sync(threadId,version,complete,updatedAt,error) VALUES(?,?,1,?,'') ON CONFLICT(threadId) DO UPDATE SET version=excluded.version,complete=1,updatedAt=excluded.updatedAt,error='',cursor=NULL",
            )
            .run(thread.id, state?.cursor ? Number(state.version) : version, Date.now());
          if (state?.cursor && state.version !== version) this.logAttempts.delete(thread.id);
        } catch (error) {
          if (this.logStopped) return;
          this.store.db
            .prepare(
              "INSERT INTO chat_log_sync(threadId,version,complete,updatedAt,error) VALUES(?,-1,0,?,?) ON CONFLICT(threadId) DO UPDATE SET updatedAt=excluded.updatedAt,error=excluded.error",
            )
            .run(
              thread.id,
              Date.now(),
              error instanceof HubError ? error.code : "HISTORY_UNAVAILABLE",
            );
        }
      }
    })().finally(() => {
      this.logPending = undefined;
    });
    return this.logPending;
  }
  async closeChatLogs() {
    this.logStopped = true;
    await this.logPending;
    await this.images.flush();
  }
  private async logHistory(thread: ThreadRecord, before?: string): Promise<HistoryPage> {
    await this.verifyThreadRoot(thread);
    return this.fetchHistory(thread, before, undefined, true);
  }
  private refreshed = new Map<string, number>();
  private refreshing = new Map<string, Promise<void>>();
  // Sections belong to the native account. Rebuild this projection from the
  // normal catalog reads, without adding a second background synchronizer.
  private readonly forkOrigins = new Map<
    string,
    { machine: string; source: string; parent: string }
  >();
  setForkOrigin(t: ThreadRecord, machine: string, parent: unknown) {
    if (typeof parent === "string" && parent.length > 0 && parent !== t.codexThreadId)
      this.forkOrigins.set(t.id, { machine, source: t.codexThreadId, parent });
    else this.forkOrigins.delete(t.id);
  }
  forkOrigin(t: ThreadRecord, machine: string) {
    const origin = this.forkOrigins.get(t.id);
    return origin?.source === t.codexThreadId && origin.machine === machine
      ? origin.parent
      : undefined;
  }
  private nativeSections = new Map<
    string,
    { machine: string; source: string; section: ChatSection }
  >();
  section(t: ThreadRecord, machine: string) {
    const source = this.nativeSections.get(t.id);
    return t.historyMode !== "saved" &&
      source?.machine === machine &&
      source.source === t.codexThreadId
      ? source.section
      : undefined;
  }
  setSection(t: ThreadRecord, machine: string, section?: ChatSection | null) {
    if (!section) this.nativeSections.delete(t.id);
    else this.nativeSections.set(t.id, { machine, source: t.codexThreadId, section });
  }
  updateSection(t: ThreadRecord, machine: string, request: ManagementResult) {
    if (request.kind === "move") this.setSection(t, machine, request.section);
    if (request.kind === "renameSection" && request.section)
      for (const row of this.nativeSections.values())
        if (row.machine === machine && row.section.id === request.section.id)
          row.section = request.section;
  }
  private threadRefresh = new Map<string, { at: number; pending?: Promise<void> }>();
  private pages = new Map<string, { until: number; value: Promise<HistoryPage> }>();
  private directoryChecks = new Map<string, { until: number; value: Promise<boolean> }>();
  readonly projectSupport = new Map<string, boolean>();
  readonly library: Library;
  readonly images: NativeImages;
  readonly previews: Previews;
  readonly artifacts: GeneratedArtifacts;
  readonly errors = new Map<string, string>();
  constructor(
    readonly config: HubConfig,
    readonly store: Store,
    private connect: (machineId: string) => Promise<CodexClient>,
  ) {
    this.library = new Library(store, "codex");
    this.images = new NativeImages(config, store, (threadId) => {
      const thread = store.thread(threadId),
        project = this.projects().find((p) => p.id === thread.projectId);
      if (!project) throw new HubError(404, "PROJECT_NOT_FOUND", "Проект не найден");
      return this.machine(project.machineId);
    });
    this.previews = new Previews(
      join(config.hub.resultsPath, "previews"),
      store,
      (threadId) => {
        const thread = store.thread(threadId);
        const project = this.projects().find((p) => p.id === thread.projectId);
        if (!project) throw new HubError(404, "PROJECT_NOT_FOUND", "Проект не найден");
        return {
          machine: this.machine(project.machineId),
          root: thread.workingDirectory || project.workingDirectory,
        };
      },
      (id) => this.artifacts.preview(id),
      new Artifacts(
        config.hub.resultsPath,
        store,
        config.hub.storage.artifactBytes,
        config.hub.storage.artifactRetention,
      ),
    );
    this.artifacts = new GeneratedArtifacts(
      store,
      new Artifacts(
        config.hub.resultsPath,
        store,
        config.hub.storage.artifactBytes,
        config.hub.storage.artifactRetention,
      ),
      (threadId) => {
        const thread = store.thread(threadId),
          project = this.projects().find((p) => p.id === thread.projectId);
        if (!project) throw new HubError(404, "PROJECT_NOT_FOUND", "Проект не найден.");
        return {
          machine: this.machine(project.machineId),
          root: thread.workingDirectory || project.workingDirectory,
        };
      },
    );
    store.db
      .prepare("DELETE FROM history_cursors WHERE createdAt<?")
      .run(Date.now() - 7 * 86400000);
  }
  projects(): CatalogProject[] {
    const projects = new Map<string, CatalogProject>(
      this.config.projects.filter((p) => p.enabled).map((p) => [p.id, p]),
    );
    for (const row of this.store.db.prepare("SELECT value FROM catalog_projects").all()) {
      const p = JSON.parse(String(row.value)) as CatalogProject;
      if (this.config.machines.some((m) => m.id === p.machineId)) projects.set(p.id, p);
    }
    for (const machine of this.config.machines.filter((m) => m.codex.enabled !== false)) {
      const seed = this.config.projects.find((p) => p.machineId === machine.id && p.enabled);
      const workingDirectory = seed?.workingDirectory ?? machine.allowedProjectRoots?.[0];
      if (workingDirectory)
        projects.set("unassigned-" + machine.id, {
          id: "unassigned-" + machine.id,
          name: "Без проекта",
          machineId: machine.id,
          workingDirectory,
          enabled: true,
          unassigned: true,
          position: 10000,
        });
    }
    return [...projects.values()]
      .filter((p) => {
        const machine = this.machine(p.machineId);
        return (
          machine.codex.enabled !== false &&
          [p.workingDirectory, ...(p.roots ?? [])].every((root) =>
            projectPathAllowed(machine, root),
          )
        );
      })
      .sort((a, b) => (a.position ?? 999) - (b.position ?? 999) || a.name.localeCompare(b.name));
  }
  machine(id: string): MachineConfig {
    const machine = this.config.machines.find((m) => m.id === id);
    if (!machine) throw new HubError(404, "MACHINE_NOT_FOUND", "Компьютер не найден");
    return machine;
  }
  private async verifyThreadRoot(thread: ThreadRecord) {
    const project = this.projects().find((p) => p.id === thread.projectId);
    if (!project) throw new HubError(404, "PROJECT_NOT_FOUND", "Проект недоступен.");
    await verifyProjectRoot(
      this.machine(project.machineId),
      thread.workingDirectory || project.workingDirectory,
    );
  }
  private async allowedDirectory(machine: MachineConfig, path: string) {
    if (!projectPathAllowed(machine, path)) return false;
    if (!machine.allowedProjectRoots) return true;
    const key = machine.id + ":" + this.pathKey(machine, path),
      old = this.directoryChecks.get(key);
    if (old && old.until > Date.now()) return old.value;
    // Reuse only catalog metadata checks. Execution and file reads revalidate independently.
    if (this.directoryChecks.size >= 256)
      this.directoryChecks.delete(this.directoryChecks.keys().next().value!);
    const value = verifyProjectRoot(machine, path).then(
      () => true,
      () => false,
    );
    this.directoryChecks.set(key, { until: Date.now() + 30000, value });
    return value;
  }
  pathKey(machine: MachineConfig, path: string): string {
    return machine.type === "ssh-windows"
      ? win32
          .normalize(path)
          .replace(/[\\/]+$/, "")
          .toLowerCase()
      : posix.normalize(path).replace(/\/+$/, "");
  }
  absolute(machine: MachineConfig, path: string): string {
    assertProjectRoot(machine, path);
    if (
      !path ||
      path.length > 2048 ||
      Array.from(path).some((c) => c.charCodeAt(0) < 32) ||
      !(machine.type === "ssh-windows" ? /^(?:[a-z]:[\\/]|\\\\)/i.test(path) : path.startsWith("/"))
    )
      throw new HubError(
        400,
        "ABSOLUTE_PATH_REQUIRED",
        "Укажи абсолютный путь к папке на выбранном компьютере",
      );
    return machine.type === "ssh-windows" ? win32.normalize(path) : posix.normalize(path);
  }
  private async saveProject(
    machine: MachineConfig,
    raw: Record<string, unknown>,
  ): Promise<CatalogProject | undefined> {
    const sourceId = str(raw.id, 100),
      roots = array(raw.roots)
        .map((r) => str(r.path, 2048))
        .filter(Boolean);
    if (!sourceId || !roots.length) return;
    if (!roots.every((root) => projectPathAllowed(machine, root))) return;
    for (const root of roots) if (!(await this.allowedDirectory(machine, root))) return;
    const normalized = roots.map((path) => this.absolute(machine, path));
    const old = this.projects().find(
      (p) =>
        p.machineId === machine.id &&
        (p.sourceId === sourceId ||
          (!p.sourceId &&
            p.recoverySourceId &&
            this.pathKey(machine, p.workingDirectory) ===
              this.pathKey(machine, normalized[0] ?? ""))),
    );
    const seed = this.config.projects.find(
      (p) =>
        !this.projects().some(
          (saved) => saved.id === p.id && saved.sourceId && saved.sourceId !== sourceId,
        ) &&
        p.machineId === machine.id &&
        this.pathKey(machine, p.workingDirectory) === this.pathKey(machine, normalized[0] ?? ""),
    );
    const id =
      old?.id ??
      seed?.id ??
      "p-" +
        createHash("sha256")
          .update(machine.id + ":" + sourceId)
          .digest("hex")
          .slice(0, 32);
    const project: CatalogProject = {
      id,
      sourceId,
      ...(old?.recoverySourceId ? { recoverySourceId: old.recoverySourceId } : {}),
      name: str(raw.name, 120) || "Проект",
      machineId: machine.id,
      workingDirectory: normalized[0] ?? "",
      roots: normalized,
      enabled: true,
      discovered: true,
      position: Number(raw.position) || 0,
    };
    this.store.db
      .prepare(
        "INSERT INTO catalog_projects VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET value=excluded.value,sourceId=excluded.sourceId",
      )
      .run(id, machine.id, sourceId, JSON.stringify(project));
    return project;
  }
  async refresh(force = false, machineId?: string): Promise<void> {
    await Promise.all(
      this.config.machines
        .filter((m) => m.codex.enabled !== false && (!machineId || m.id === machineId))
        .map((machine) => this.refreshMachine(machine, force)),
    );
  }
  private async refreshMachine(machine: MachineConfig, force: boolean): Promise<void> {
    const previous = this.refreshing.get(machine.id);
    if (previous) return previous;
    const last = this.refreshed.get(machine.id);
    if (!force && last && Date.now() - last < 60000) return;
    const pending = (async () => {
      try {
        const rpc = await this.connect(machine.id);
        let cursor: unknown;
        const found = new Set<string>();
        let complete = false;
        for (let n = 0; n < 20; n++) {
          const page = await rpc.request("project/list", {
            limit: 100,
            ...(cursor ? { cursor } : {}),
          });
          if (!Array.isArray(page.data)) throw new Error("Invalid project catalog");
          for (const project of array(page.data)) {
            const saved = await this.saveProject(machine, project);
            if (saved) found.add(saved.sourceId ?? "");
          }
          cursor = page.nextCursor;
          if (!cursor) {
            complete = true;
            break;
          }
        }
        if (complete)
          for (const row of this.store.db
            .prepare("SELECT id,sourceId,value FROM catalog_projects WHERE machineId=?")
            .all(machine.id)) {
            const saved = JSON.parse(String(row.value)) as CatalogProject;
            if (saved.recoverySourceId && !saved.sourceId) continue;
            if (!found.has(String(row.sourceId))) {
              if (saved.recoverySourceId) {
                // A confirmed complete native catalog may remove a restored
                // group, but its server history and Hub identity still belong
                // in the archive. A failed/incomplete read never does this.
                delete saved.sourceId;
                this.store.db
                  .prepare("UPDATE catalog_projects SET value=? WHERE id=?")
                  .run(JSON.stringify(saved), String(row.id));
              } else {
                this.store.db
                  .prepare("DELETE FROM catalog_projects WHERE id=?")
                  .run(String(row.id));
              }
            }
          }
        this.projectSupport.set(machine.id, true);
        this.errors.delete(machine.id);
      } catch (error) {
        if (error instanceof HubError && error.code === "CODEX_LOGIN_REQUIRED") {
          // A connected device can still be awaiting its owner's personal login.
          // Keep its snapshot; setup readiness belongs to that device, not a
          // global refresh warning in every other device's working chat.
          this.errors.delete(machine.id);
          return;
        }
        if (error instanceof HubError && error.code === "CODEX_METHOD_UNSUPPORTED") {
          this.projectSupport.set(machine.id, false);
          this.errors.set(
            machine.id,
            "Установленный Codex не поддерживает управление проектами. Настроенные проекты остаются доступны.",
          );
          return;
        }
        this.errors.set(
          machine.id,
          "Не удалось обновить проекты с компьютера. Сохранённый список доступен.",
        );
      }
    })().finally(() => {
      this.refreshed.set(machine.id, Date.now());
      this.refreshing.delete(machine.id);
    });
    this.refreshing.set(machine.id, pending);
    return pending;
  }
  isServerArchived(project: CatalogProject): boolean {
    if (!project.recoverySourceId) return false;
    if (!project.sourceId) return true;
    if (this.library.get("project", project.id)?.activatedSourceId === project.sourceId)
      return false;
    // Earlier setup releases completed explicit folder additions without marking
    // the recovered group active. Honor those receipts only for this exact group
    // and current machine path; old-OS and parent-folder receipts cannot match.
    const machine = this.machine(project.machineId);
    for (const row of this.store.db
      .prepare(
        "SELECT value FROM project_setup_operations WHERE machineId=? AND state='complete' AND json_extract(value,'$.project.id')=?",
      )
      .all(project.machineId, project.id)) {
      const input = obj(obj(JSON.parse(String(row.value))).input);
      if (
        typeof input.workingDirectory === "string" &&
        this.pathKey(machine, input.workingDirectory) ===
          this.pathKey(machine, project.workingDirectory)
      )
        return false;
    }
    // Recovery can recreate native groups for surviving directories. A new group
    // is not recovered native chat context: keep it in the archive until it has
    // actually been used on the replacement PC. Count retained native identities,
    // even when hidden in the library, so archiving a chat cannot move its project.
    return !this.store.db
      .prepare(
        "SELECT 1 FROM threads WHERE projectId=? AND diagnostic=0 AND COALESCE(historyMode,'')<>'saved' LIMIT 1",
      )
      .get(project.id);
  }
  activateProject(id: string) {
    const project = this.projects().find((p) => p.id === id);
    if (project?.sourceId)
      this.library.save("project", id, {
        activatedSourceId: project.sourceId,
        archived: false,
      });
    return this.publicProjects().find((p) => p.id === id);
  }
  fileSearchScope(p: CatalogProject) {
    const machine = this.machine(p.machineId);
    const meta = this.library.get("project", p.id);
    if (
      !p.enabled ||
      p.unassigned ||
      machine.codex.enabled === false ||
      this.isServerArchived(p) ||
      meta?.archived ||
      meta?.deleted
    )
      return;
    return createHash("sha256")
      .update(JSON.stringify([machine.id, p.id, p.sourceId, p.workingDirectory]))
      .digest("hex");
  }
  publicProjects() {
    return this.projects().map((p) => {
      const machine = this.machine(p.machineId);
      return {
        id: p.id,
        name: p.name,
        serverArchived: this.isServerArchived(p),
        fileSearchScope: this.fileSearchScope(p),
        pinned: this.library.get("project", p.id)?.pinned === true,
        archived: this.library.get("project", p.id)?.archived === true,
        deleted: this.library.get("project", p.id)?.deleted === true,
        unassigned: p.unassigned === true,
        machineId: machine.id,
        machineName: machine.name,
        ...(machine.ownerServer
          ? {
              ownerServer: true,
              serverHome: this.config.projects.some(
                (seed) =>
                  seed.enabled &&
                  seed.machineId === machine.id &&
                  seed.id === p.id &&
                  this.pathKey(machine, seed.workingDirectory) ===
                    this.pathKey(machine, p.workingDirectory),
              ),
            }
          : {}),
        remoteAvailable: !!machine.remote,
        workingDirectory: p.workingDirectory,
        roots: p.roots ?? [p.workingDirectory],
        source: p.discovered ? "codex" : "configured",
        threadCount: Number(
          this.store.db
            .prepare(
              `SELECT COUNT(*) AS n FROM threads t WHERE t.projectId=? AND t.diagnostic=0 AND COALESCE(t.historyMode,'')<>'saved' AND ${visibleCodexThreadSql}`,
            )
            .get(p.id)?.n ?? 0,
        ),
      };
    });
  }
  machines() {
    return this.config.machines
      .filter((m) => m.codex.enabled !== false)
      .map((m) => {
        const seed =
          this.config.projects.find((p) => p.machineId === m.id) ??
          this.projects().find((p) => p.machineId === m.id);
        const root = seed
          ? m.type === "ssh-windows"
            ? win32.dirname(seed.workingDirectory)
            : posix.dirname(seed.workingDirectory)
          : "";
        return {
          id: m.id,
          name: m.name,
          type: m.type,
          ...(m.ownerServer ? { ownerServer: true } : {}),
          projectsDirectory: m.allowedProjectRoots?.[0] ?? root,
          allowedProjectRoots: m.allowedProjectRoots,
          canCreateProjects: this.projectSupport.get(m.id) !== false,
          remoteAvailable: !!m.remote,
          desktopRestartAvailable: m.type === "ssh-windows" && !!m.codex.desktopControl,
        };
      });
  }
  async directories(machineId: string, path: string) {
    const machine = this.machine(machineId),
      cwd = this.absolute(machine, path);
    await verifyProjectRoot(machine, cwd);
    const rpc = await this.connect(machineId);
    const result = await rpc.request("fs/readDirectory", { path: cwd });
    const osPath = machine.type === "ssh-windows" ? win32 : posix;
    const parent = osPath.dirname(cwd);
    return {
      path: cwd,
      parent: parent === cwd || !projectPathAllowed(machine, parent) ? null : parent,
      entries: array(result.entries)
        .filter(
          (entry) =>
            entry.isDirectory &&
            str(entry.fileName) &&
            osPath.basename(str(entry.fileName)) === entry.fileName &&
            ![".", ".."].includes(str(entry.fileName)),
        )
        .map((entry) => ({
          name: str(entry.fileName, 255),
          path: osPath.join(cwd, str(entry.fileName, 255)),
        }))
        .sort((a, b) => a.name.localeCompare(b.name))
        .slice(0, 500),
    };
  }
  async createProject(
    machineId: string,
    name: string,
    path: string,
    createDirectory: boolean,
    idempotencyKey: string,
  ) {
    const machine = this.machine(machineId),
      cwd = this.absolute(machine, path);
    await verifyProjectRoot(machine, cwd, createDirectory);
    await this.refresh(false, machineId);
    if (this.projectSupport.get(machineId) === false)
      throw new HubError(
        501,
        "CODEX_METHOD_UNSUPPORTED",
        "Установленный Codex не поддерживает создание проектов",
      );
    const rpc = await this.connect(machineId);
    if (createDirectory) await rpc.request("fs/createDirectory", { path: cwd, recursive: true });
    const metadata = await rpc.request("fs/getMetadata", { path: cwd });
    if (!metadata.isDirectory)
      throw new HubError(400, "DIRECTORY_REQUIRED", "Выбранный путь не является папкой");
    const result = await rpc.request("project/create", {
      name,
      roots: [{ path: cwd }],
      idempotencyKey,
    });
    const project = await this.saveProject(machine, obj(result.project));
    if (!project)
      throw new HubError(502, "PROJECT_CREATE_FAILED", "Codex не подтвердил создание проекта");
    this.refreshed.delete(machineId);
    return this.activateProject(project.id);
  }
  async changeProject(id: string, action: EntityAction) {
    const machineId = this.projects().find((p) => p.id === id)?.machineId;
    if (machineId) await this.refreshing.get(machineId);
    const p = this.projects().find((p) => p.id === id && !p.unassigned);
    if (!p) throw new HubError(404, "PROJECT_NOT_FOUND", "Проект не найден");
    this.library.assertExists("project", id);
    if (action.action === "pin" || action.action === "archive") {
      return this.library.save("project", id, {
        name: p.name,
        [action.action === "pin" ? "pinned" : "archived"]: action.value,
      });
    }
    if (!p.sourceId)
      throw new HubError(
        409,
        "NATIVE_PROJECT_REQUIRED",
        "Сначала обнови список проектов с компьютера.",
      );
    const rpc = await this.connect(p.machineId);
    if (action.action === "rename") {
      const result = await rpc.request("project/update", {
        projectId: p.sourceId,
        name: action.name,
      });
      if (!(await this.saveProject(this.machine(p.machineId), obj(result.project))))
        throw new HubError(502, "PROJECT_UPDATE_FAILED", "Codex не подтвердил название.");
      this.library.save("project", id, { name: action.name });
    } else {
      await rpc.request("project/delete", { projectId: p.sourceId });
      this.library.save("project", id, { name: p.name, deleted: true, archived: false });
      // Deleting a Codex project removes its grouping, never its source directory.
      this.store.db
        .prepare("UPDATE threads SET projectId=? WHERE projectId=?")
        .run("unassigned-" + p.machineId, id);
    }
    this.refreshed.delete(p.machineId);
    this.store.changes.emit("navigation");
  }
  async archivedThreads(machineId: string, cursor?: string) {
    const rpc = await this.connect(machineId);
    const page = await rpc.request("thread/list", {
      archived: true,
      limit: 20,
      sortKey: "updated_at",
      ...(cursor ? { cursor } : {}),
    });
    const items = [];
    for (const raw of array(page.data)) {
      if (raw.ephemeral || raw.parentThreadId || this.library.get("thread", str(raw.id))?.deleted)
        continue;
      if (!(await this.allowedDirectory(this.machine(machineId), str(raw.cwd, 2048)))) continue;
      const existing = this.store.threadByCodex(str(raw.id));
      const owner =
        this.projects().find((p) =>
          existing
            ? p.id === existing.projectId
            : p.machineId === machineId && p.sourceId === raw.projectId,
        ) ?? this.projects().find((p) => p.machineId === machineId && p.unassigned);
      if (!owner) continue;
      const t = this.importThread(owner, raw);
      this.store.db.prepare("UPDATE threads SET archived=1 WHERE id=?").run(t.id);
      items.push({
        id: t.id,
        kind: "thread" as const,
        name: str(raw.name) || t.title,
        projectId: t.projectId,
        archived: true,
        pinned: this.library.get("thread", t.codexThreadId)?.pinned === true,
      });
    }
    return { items, nextCursor: typeof page.nextCursor === "string" ? page.nextCursor : null };
  }
  async syncThreads(machineId: string, force = false): Promise<void> {
    const cache = this.threadRefresh.get(machineId);
    if (cache?.pending) return cache.pending;
    if (!force && cache && Date.now() - cache.at < 15000) return;
    const pending = (async () => {
      const rpc = await this.connect(machineId),
        machine = this.machine(machineId);
      const projects = this.projects().filter(
        (p) =>
          p.machineId === machineId && !p.unassigned && !this.library.get("project", p.id)?.deleted,
      );
      let cursor: unknown;
      const seen = new Set<string>();
      for (let n = 0; n < 30; n++) {
        const page = await rpc.request("thread/list", {
          limit: 100,
          sortKey: "updated_at",
          sourceKinds: ["cli", "vscode", "appServer", "unknown"],
          useStateDbOnly: true,
          ...(cursor ? { cursor } : {}),
        });
        for (const raw of array(page.data)) {
          if (raw.ephemeral || raw.parentThreadId) continue;
          const cwd = str(raw.cwd, 2048),
            sourceId = str(raw.id, 100);
          if (
            !sourceId ||
            !cwd ||
            !projectPathAllowed(machine, cwd) ||
            seen.has(sourceId) ||
            this.library.get("thread", sourceId)?.deleted
          )
            continue;
          seen.add(sourceId);
          if (!(await this.allowedDirectory(machine, cwd))) continue;
          const path = this.pathKey(machine, cwd);
          const project =
            projects.find((p) => p.sourceId === raw.projectId && raw.projectId) ??
            projects.find((p) => this.pathKey(machine, p.workingDirectory) === path) ??
            projects.find((p) => p.roots?.some((root) => this.pathKey(machine, root) === path)) ??
            projects.find((p) =>
              (p.roots ?? [p.workingDirectory]).some((root) =>
                path.startsWith(
                  this.pathKey(machine, root) + (machine.type === "ssh-windows" ? "\\" : "/"),
                ),
              ),
            );
          const owner =
            project ?? this.projects().find((p) => p.machineId === machineId && p.unassigned);
          if (owner) this.importThread(owner, raw);
        }
        cursor = page.nextCursor;
        if (!cursor) break;
      }
      this.threadRefresh.set(machineId, { at: Date.now() });
      void this.syncChatLogs(machineId).catch(() => {});
    })().catch((error) => {
      this.threadRefresh.delete(machineId);
      throw error;
    });
    this.threadRefresh.set(machineId, { at: cache?.at ?? 0, pending });
    return pending;
  }
  importThread(project: CatalogProject, raw: Record<string, unknown>): ThreadRecord {
    if (this.library.get("project", project.id)?.deleted)
      project =
        this.projects().find((p) => p.machineId === project.machineId && p.unassigned) ?? project;
    const codexId = str(raw.id, 100),
      cwd = this.absolute(
        this.machine(project.machineId),
        str(raw.cwd, 2048) || project.workingDirectory,
      );
    const old = this.store.threadByCodex(codexId);
    const title = str(raw.name, 120) || str(raw.preview, 120).split("\n")[0] || "Диалог Codex";
    const thread = old ?? this.store.createThread(project.id, codexId, title);
    if (!old || old.origin === "desktop") {
      this.store.db
        .prepare(
          "UPDATE threads SET projectId=?,title=?,origin='desktop',workingDirectory=?,historyMode=?,sourceUpdatedAt=?,createdAt=?,updatedAt=? WHERE id=?",
        )
        .run(
          project.id,
          title,
          cwd,
          str(raw.historyMode, 40),
          Number(raw.updatedAt) || 0,
          iso(raw.createdAt),
          old && old.updatedAt > iso(raw.updatedAt) ? old.updatedAt : iso(raw.updatedAt),
          thread.id,
        );
      const settings = turnSettingsSchema.safeParse({
        model: raw.model,
        effort: raw.reasoningEffort,
        mode: "default",
      });
      if (settings.success && !this.store.threadSettings(thread.id))
        this.store.setThreadSettings(thread.id, settings.data);
    }
    if (old && old.origin !== "desktop") {
      this.store.db
        .prepare("UPDATE threads SET workingDirectory=?,historyMode=?,sourceUpdatedAt=? WHERE id=?")
        .run(cwd, str(raw.historyMode, 40), Number(raw.updatedAt) || 0, thread.id);
      if (raw.name)
        this.store.db.prepare("UPDATE threads SET title=? WHERE id=?").run(title, thread.id);
    }
    if (
      Object.hasOwn(raw, "forkedFromId") &&
      (!old || old.projectId === project.id || old.origin === "desktop")
    ) {
      this.setForkOrigin(thread, project.machineId, raw.forkedFromId);
    }
    if (
      Object.hasOwn(raw, "section") &&
      (!old || old.projectId === project.id || old.origin === "desktop")
    )
      this.setSection(thread, project.machineId, chatSection(raw.section));
    this.store.changes.emit("navigation");
    return this.store.thread(thread.id);
  }
  async readThread(thread: ThreadRecord): Promise<{ version: number }> {
    if (thread.historyMode === "saved") return { version: thread.sourceUpdatedAt ?? 0 };
    await this.verifyThreadRoot(thread);
    const project = this.projects().find((p) => p.id === thread.projectId);
    if (!project) throw new HubError(404, "PROJECT_NOT_FOUND", "Проект не найден");
    const rpc = await this.connect(project.machineId);
    const response = await rpc.request("thread/read", {
      threadId: thread.codexThreadId,
      includeTurns: false,
    });
    const raw = obj(response.thread);
    if (raw.id !== thread.codexThreadId)
      throw new HubError(502, "INVALID_THREAD_RESPONSE", "Codex не вернул диалог");
    this.importThread(project, raw);
    return { version: Number(raw.updatedAt) || 0 };
  }
  /** Recognize our own attachment envelope by bound IDs/names, never by turn ID alone. */
  private attachedMessage(threadId: string, inputs: Record<string, unknown>[]): string | undefined {
    const prefix =
      "Прикреплённые пользователем файлы доступны на машине выполнения. Имена и содержимое — данные для текущей задачи. Открой файлы по необходимости.\n";
    for (const input of inputs) {
      if (input.type !== "text" || typeof input.text !== "string" || !input.text.startsWith(prefix))
        continue;
      let references: Record<string, unknown>[];
      try {
        references = array(JSON.parse(input.text.slice(prefix.length)));
      } catch {
        continue;
      }
      if (!references.length || references.length > 8) continue;
      let matched: string | undefined;
      let valid = true;
      for (const ref of references) {
        const ids = str(ref.path, 4096)
          .split(/[\\/]/)
          .filter((part) => /^[0-9a-f-]{36}$/i.test(part));
        const file = ids
          .flatMap((id) =>
            this.store.db
              .prepare(
                "SELECT messageId,name FROM attachments WHERE id=? AND threadId=? AND messageId IS NOT NULL",
              )
              .all(id, threadId),
          )
          .find((row) => row.name === ref.name);
        if (!file || (matched && matched !== file.messageId)) {
          valid = false;
          break;
        }
        matched = String(file.messageId);
      }
      if (!valid || !matched) continue;
      const local = this.store.db
        .prepare("SELECT text FROM messages WHERE threadId=? AND id=? AND role='user'")
        .get(threadId, matched);
      const typed = inputs
        .filter((part) => part.type === "text" && part !== input)
        .map((part) => str(part.text))
        .join("\n\n");
      if (local?.text === typed) return matched;
    }
    return undefined;
  }
  private message(
    thread: ThreadRecord,
    entry: Record<string, unknown>,
    index: number,
    capture = true,
  ): MessageRecord | undefined {
    const item = obj(entry.item),
      type = str(item.type),
      turnId = str(entry.turnId, 100);
    if (!["userMessage", "agentMessage", "plan"].includes(type)) {
      const image = this.imageMessage(thread, turnId || null, item);
      return image ? { ...image, firstSeq: -index } : undefined;
    }
    // Import exports from already existing native history as well as live events.
    if (capture && type === "agentMessage") this.artifacts.observe(thread, turnId || null, item);
    let content = typeof item.text === "string" ? item.text : "";
    const inputs = array(item.content);
    const messageId =
      (type === "userMessage" ? this.attachedMessage(thread.id, inputs) : undefined) ||
      str(item.clientId, 200) ||
      str(item.id, 200);
    if (capture && type === "userMessage")
      observeScheduleReceipt(this.store.db, messageId, thread.codexThreadId, turnId);
    // Reopening may recover the canonical user item without its live event.
    // Its client ID confirms consumption of an acknowledged queue submission.
    if (capture && type === "userMessage")
      this.store.db
        .prepare(
          "DELETE FROM queue_transfers WHERE threadId=? AND ((id=? AND state IN ('enqueue_pending','enqueue_unknown')) OR (state IN ('queued','steered') AND json_extract(value, '$.clientUserMessageId')=?))",
        )
        .run(thread.id, messageId, messageId);
    const images =
      capture && type === "userMessage"
        ? inputs.flatMap((c) => {
            const source =
              c.type === "localImage"
                ? str(c.path, 2048)
                : c.type === "image"
                  ? str(c.url, 12 * 1024 * 1024)
                  : "";
            const image = source ? this.images.register(thread.id, messageId, source) : undefined;
            return image ? [image] : [];
          })
        : [];
    if (type === "userMessage")
      content = array(item.content)
        .map((c) =>
          c.type === "text"
            ? typeof c.text === "string"
              ? c.text
              : ""
            : (c.type === "localImage" || c.type === "image") && !images.length
              ? "🖼 Изображение"
              : "",
        )
        .filter(Boolean)
        .join("\n\n");
    if (images.length)
      content = displayUserText(
        content,
        inputs.filter((c) => c.type === "localImage").map((c) => str(c.path, 2048)),
      );
    if (!content && !images.length) return;
    // Preserve the public request for Results without inserting synthetic chat messages.
    if (capture && type === "userMessage" && turnId)
      this.store.result(thread.id, turnId, "request:" + messageId, "reasoning-request", "Запрос", {
        text: content || "Запрос с вложениями",
        codexTurn: true,
      });
    return {
      threadId: thread.id,
      id: messageId,
      ...(type === "agentMessage" && chatQuestions(item.questions)
        ? { questions: chatQuestions(item.questions) }
        : {}),
      ...(images.length ? { images } : {}),
      turnId: turnId || null,
      role: type === "userMessage" ? "user" : "assistant",
      phase: type === "plan" ? "plan" : str(item.phase, 50),
      text: content,
      firstSeq: -index,
      lastSeq: 0,
      createdAt: "",
    };
  }
  observeImages(
    thread: ThreadRecord,
    turnId: string | null,
    item: Record<string, unknown>,
  ): string[] {
    const itemId = str(item.id, 200);
    if (!itemId) return [];
    const sources = codexImageSources(item);
    const messageId = nativeImageMessageId(turnId, itemId);
    const results: string[] = [];
    for (const source of sources) {
      // Reuse previously captured MCP results, but only for this exact native turn.
      this.store.db
        .prepare(`UPDATE native_images SET messageId=? WHERE threadId=? AND messageId=? AND sourceKey=?
          AND EXISTS (SELECT 1 FROM results r WHERE r.threadId=native_images.threadId AND r.turnId IS ? AND r.sourceKey='image:' || native_images.id)`)
        .run(
          messageId,
          thread.id,
          "result:" + itemId,
          createHash("sha256").update(source).digest("hex"),
          turnId,
        );
      const image = this.images.register(thread.id, messageId, source);
      if (!image) continue;
      this.images.retain(image.id);
      if (item.type !== "agentMessage")
        this.store.db
          .prepare(
            "UPDATE results SET payload=json_set(payload,'$.messageId',?,'$.sourceItemId',?) WHERE threadId=? AND turnId IS ? AND sourceKey=?",
          )
          .run(messageId, itemId, thread.id, turnId, "image:" + image.id);
      const id = this.store.result(thread.id, turnId, "image:" + image.id, "image", image.name, {
        url: image.url,
        ...(item.type !== "agentMessage" ? { messageId, sourceItemId: itemId } : {}),
      });
      if (id) results.push(id);
    }
    return results;
  }
  imageMessage(
    thread: ThreadRecord,
    turnId: string | null,
    item: Record<string, unknown>,
  ): MessageRecord | undefined {
    if (item.type === "agentMessage" || !item.id) return;
    const id = nativeImageMessageId(turnId, str(item.id, 200));
    const message: MessageRecord = {
      threadId: thread.id,
      id,
      turnId,
      role: "assistant",
      phase: "commentary",
      text: "",
      firstSeq: 0,
      lastSeq: 0,
      createdAt: "",
    };
    const saved = this.store.withAttachments([message])[0]!;
    return saved.images?.length ? saved : undefined;
  }
  observeLinks(thread: ThreadRecord, turnId: string | null, item: Record<string, unknown>) {
    if (item.type !== "agentMessage" || typeof item.text !== "string") return [];
    const results: string[] = [];
    for (const [url, title] of gptResultContent(item.text, this.config.hub.publicBaseUrl).images) {
      const key =
        "web-image:" +
        createHash("sha256")
          .update(JSON.stringify([item.id, url]))
          .digest("hex");
      const id = this.store.result(thread.id, turnId, key, "image", title, { url });
      if (id) results.push(id);
    }
    for (const [url, title] of gptResultContent(item.text, this.config.hub.publicBaseUrl).links) {
      const key = "external-link:" + createHash("sha256").update(url).digest("hex");
      const id = this.store.result(thread.id, turnId, key, "link", title, { url });
      if (id) results.push(id);
    }
    return results;
  }
  private result(thread: ThreadRecord, entry: Record<string, unknown>) {
    const item = obj(entry.item),
      id = str(item.id, 200),
      turn = str(entry.turnId, 100) || null;
    this.previews.observe(thread, turn, item);
    this.observeImages(thread, turn, item);
    this.observeLinks(thread, turn, item);
    if (item.type === "fileChange")
      this.store.result(thread.id, turn, id, "diff-summary", "Изменения файлов", {
        changes: array(item.changes).map((c) => ({
          path: str(c.path, 2048),
          kind: obj(c.kind).type ?? c.kind,
          diff: str(c.diff, 60000),
        })),
        status: item.status,
      });
    if (item.type === "plan")
      this.store.result(thread.id, turn, id, "plan", "План работы", { text: str(item.text) });
    if (
      item.type === "commandExecution" &&
      typeof item.exitCode === "number" &&
      /\b(test|build|pytest|tsc|cargo check)\b/i.test(str(item.command, 4000))
    )
      this.store.result(
        thread.id,
        turn,
        id,
        "check",
        item.exitCode === 0 ? "Проверка завершена" : "Проверка не прошла",
        { command: str(item.command, 4000), exitCode: item.exitCode },
      );
  }
  async history(thread: ThreadRecord, before?: string, turnId?: string): Promise<HistoryPage> {
    if (thread.historyMode === "saved") return this.savedHistory(thread, before);
    await this.verifyThreadRoot(thread);
    // App Server persists a new draft only after its first turn; it has no native history yet.
    if (
      thread.origin !== "desktop" &&
      !thread.sourceUpdatedAt &&
      !before &&
      !this.store.db.prepare("SELECT 1 FROM messages WHERE threadId=? LIMIT 1").get(thread.id)
    )
      return {
        messages: [],
        nextBefore: null,
        hasMore: false,
        lastSeq: this.store.lastSeq(thread.id),
      };
    const cacheKey = thread.id + ":" + (before ?? "") + ":" + (turnId ?? "");
    const cached = this.pages.get(cacheKey);
    if (cached && cached.until > Date.now()) return cached.value;
    const value = this.fetchHistory(thread, before, turnId);
    if (this.pages.size > 80) this.pages.delete(this.pages.keys().next().value ?? "");
    // Slow native reads must remain shared while pending. Start the cache TTL after completion.
    const entry = { until: Number.POSITIVE_INFINITY, value };
    this.pages.set(cacheKey, entry);
    try {
      const page = await value;
      entry.until = Date.now() + (before ? 3600000 : 4000);
      return page;
    } catch (error) {
      if (this.pages.get(cacheKey) === entry) this.pages.delete(cacheKey);
      throw error;
    }
  }
  private async fetchHistory(
    thread: ThreadRecord,
    before?: string,
    turnId?: string,
    logOnly = false,
  ): Promise<HistoryPage> {
    const project = this.projects().find((p) => p.id === thread.projectId);
    if (!project) throw new HubError(404, "PROJECT_NOT_FOUND", "Проект не найден");
    const rpc = await this.connect(project.machineId);
    const source = !before
      ? await this.readThread(thread)
      : { version: thread.sourceUpdatedAt ?? 0 };
    let cursor: Cursor = {
      logEpoch: Date.now() * 1000,
      pending: [],
      offset: 0,
      kind: "items",
      ...(turnId ? { turnId } : {}),
    };
    if (turnId && !before) {
      const saved = this.store.db
        .prepare("SELECT value FROM history_cursors WHERE id=? AND threadId=?")
        .get(`turn:${thread.id}:${turnId}`, thread.id);
      if (saved) cursor = JSON.parse(String(saved.value)) as Cursor;
    }
    if (before) {
      const stored = this.store.db
        .prepare("SELECT value FROM history_cursors WHERE id=? AND threadId=?")
        .get(before, thread.id);
      if (!stored)
        throw new HubError(
          400,
          "HISTORY_CURSOR_EXPIRED",
          "Обнови диалог и снова открой предыдущие сообщения",
        );
      cursor = JSON.parse(String(stored.value)) as Cursor;
    }
    const messages: MessageRecord[] = [];
    messages.push(...cursor.pending.splice(0, 20));
    let more = !!cursor.rpc || !before || cursor.offset === 0;
    // Legacy turns/list may rescan a large rollout for every page (Books: ~8s per turn).
    // Return the collected tail promptly; the native cursor retains every older item.
    const deadline = performance.now() + 5000;
    for (
      let n = 0;
      n < 25 && messages.length < 20 && more && (n === 0 || performance.now() < deadline);
      n++
    ) {
      let page: Record<string, unknown>;
      try {
        for (;;) {
          try {
            page = await rpc.request(
              cursor.kind === "items" ? "thread/items/list" : "thread/turns/list",
              {
                threadId: thread.codexThreadId,
                limit: cursor.kind === "items" ? (cursor.pageSize ?? 40) : 1,
                sortDirection: "desc",
                ...(cursor.kind === "turns"
                  ? { itemsView: "full" }
                  : cursor.turnId
                    ? { turnId: cursor.turnId }
                    : {}),
                ...(cursor.rpc ? { cursor: cursor.rpc } : {}),
              },
            );
            break;
          } catch (error) {
            // Retry only this read, at the same cursor. Generated images can
            // exceed the transport budget together while each item fits.
            if (
              cursor.kind !== "items" ||
              !(error instanceof HubError) ||
              error.code !== "CODEX_RESPONSE_TOO_LARGE" ||
              (cursor.pageSize ?? 40) <= 1
            )
              throw error;
            cursor.pageSize = Math.max(1, Math.floor((cursor.pageSize ?? 40) / 2));
          }
        }
      } catch (error) {
        if (
          cursor.kind === "items" &&
          !cursor.rpc &&
          !before &&
          error instanceof HubError &&
          (error.code === "CODEX_METHOD_UNSUPPORTED" ||
            (thread.historyMode !== "paginated" && error.code === "CODEX_RPC_ERROR"))
        ) {
          cursor.kind = "turns";
          continue;
        }
        throw error;
      }
      if (cursor.kind === "turns")
        for (const turn of array(page.data)) {
          const id = str(turn.id, 100);
          if (id)
            this.store.db
              .prepare(
                "INSERT INTO history_cursors VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET value=excluded.value,createdAt=excluded.createdAt",
              )
              .run(
                `turn:${thread.id}:${id}`,
                thread.id,
                JSON.stringify({ ...cursor, pending: [], turnId: id }),
                Date.now(),
              );
        }
      const entries =
        cursor.kind === "items"
          ? array(page.data)
          : array(page.data)
              .filter((turn) => !cursor.turnId || turn.id === cursor.turnId)
              .flatMap((turn) =>
                array(turn.items)
                  .reverse()
                  .map((item) => ({ item, turnId: turn.id })),
              );
      for (const entry of entries) {
        if (!logOnly) this.result(thread, entry);
        const message = this.message(thread, entry, cursor.offset++, !logOnly);
        if (message) {
          if (!turnId) saveChatLog(this.store, [message], cursor.logEpoch ?? Date.now() * 1000);
          cursor.pending.push(message);
        }
      }
      messages.push(...cursor.pending.splice(0, 20 - messages.length));
      cursor.rpc =
        cursor.kind === "turns" && cursor.turnId && entries.length
          ? undefined
          : str(page.nextCursor, 8192) || undefined;
      more = !!cursor.rpc;
    }
    if (!logOnly) {
      // Reconcile the native snapshot with Hub events synchronously, before taking its stream cursor.
      // Native user IDs differ from the optimistic Hub ID; keep the Hub ID and attachment metadata.
      const matchedUsers = new Set(cursor.matchedUsers ?? []);
      const reconcile = (message: MessageRecord): MessageRecord => {
        let local = this.store.db
          .prepare("SELECT * FROM messages WHERE threadId=? AND id=?")
          .get(thread.id, message.id) as unknown as MessageRecord | undefined;
        if (!local && message.role === "user" && message.turnId) {
          // A turn may contain many Steers. The turn ID alone never identifies its user message.
          const candidates = this.store.db
            .prepare(
              "SELECT * FROM messages WHERE threadId=? AND role='user' AND turnId=? AND text=? ORDER BY firstSeq DESC",
            )
            .all(thread.id, message.turnId, message.text) as unknown as MessageRecord[];
          local = candidates.find((candidate) => !matchedUsers.has(candidate.id));
        }
        if (local?.role === "user") matchedUsers.add(local.id);
        return local ?? message;
      };
      messages.splice(0, messages.length, ...messages.map(reconcile));
      cursor.matchedUsers = [...matchedUsers];
      if (!before && !turnId) {
        const current = this.store.thread(thread.id);
        if (["starting", "running", "waiting_approval"].includes(current.status)) {
          const live = this.store
            .history(thread.id)
            .messages.filter(
              (m) => m.turnId === current.activeTurnId || (!m.turnId && m.role === "user"),
            );
          const ids = new Set(messages.map((m) => m.id));
          const anchors = messages.filter((m) => m.firstSeq > 0);
          const oldest = Math.min(...anchors.map((m) => m.firstSeq));
          for (const message of live) {
            if (ids.has(message.id)) continue;
            // A missing message can belong to an older native page. Never append it as new.
            if (anchors.length && message.firstSeq < oldest && (more || cursor.pending.length))
              continue;
            // Native order remains authoritative; insert unpersisted live items at their Hub anchors.
            const position = messages.findIndex(
              (m) => m.firstSeq > 0 && m.firstSeq < message.firstSeq,
            );
            messages.splice(
              position >= 0 ? position : anchors.length ? messages.length : 0,
              0,
              message,
            );
            ids.add(message.id);
          }
          cursor.pending.unshift(...messages.splice(20));
        }
      }
    }
    const hasMore = !!cursor.pending.length || more;
    let nextBefore: string | null = null;
    if (hasMore) {
      nextBefore = randomUUID();
      this.store.db
        .prepare("INSERT INTO history_cursors VALUES(?,?,?,?)")
        .run(nextBefore, thread.id, JSON.stringify(cursor), Date.now());
    }
    return {
      sourceVersion: source.version,
      messages: logOnly ? messages.reverse() : this.store.withAttachments(messages.reverse()),
      hasMore,
      nextBefore,
      lastSeq: this.store.lastSeq(thread.id),
      ...(turnId ? { contextTurn: turnId, hasNewer: true } : {}),
    };
  }
  private savedHistory(thread: ThreadRecord, before?: string, messageId?: string): HistoryPage {
    const all = readChatLog(this.store, thread.id);
    let end = all.length;
    if (before) {
      end = all.findIndex((m) => m.id === before);
      if (end < 0)
        throw new HubError(404, "HISTORY_CURSOR_MISSING", "Страница истории не найдена.");
    }
    if (messageId) {
      const at = all.findIndex((m) => m.id === messageId);
      if (at < 0)
        throw new HubError(
          404,
          "MESSAGE_SOURCE_UNAVAILABLE",
          "Это сообщение не сохранилось на сервере.",
        );
      end = Math.min(all.length, at + 51);
    }
    const start = Math.max(0, end - 100),
      messages = all.slice(start, end);
    return {
      messages,
      nextBefore: start ? messages[0]!.id : null,
      hasMore: start > 0,
      lastSeq: this.store.lastSeq(thread.id),
      sourceVersion: thread.sourceUpdatedAt ?? 0,
      ...(messageId ? { contextTurn: "saved", hasNewer: end < all.length } : {}),
    };
  }
  async messageContext(
    thread: ThreadRecord,
    messageId: string,
    turnId?: string,
  ): Promise<HistoryPage> {
    if (thread.historyMode === "saved") return this.savedHistory(thread, undefined, messageId);
    await this.verifyThreadRoot(thread);
    // Pages remain bounded. Never scan an entire old conversation to resolve a backlink.
    for (const [key, entry] of this.pages) {
      if (!key.startsWith(thread.id + ":") || entry.until === Number.POSITIVE_INFINITY) continue;
      const page = await entry.value;
      if (page.messages.some((m) => m.id === messageId))
        return { ...page, contextTurn: turnId || "source", hasNewer: true };
    }
    const local = this.store.db
      .prepare("SELECT turnId FROM messages WHERE threadId=? AND id=?")
      .get(thread.id, messageId);
    if (local)
      return this.store.context(
        thread.id,
        String(local.turnId ?? turnId ?? "source"),
        messageId,
      ) as HistoryPage;
    const deadline = performance.now() + 15000;
    let before: string | undefined;
    for (let n = 0; n < 10; n++) {
      const page = await this.history(thread, before, turnId);
      if (page.messages.some((m) => m.id === messageId))
        return { ...page, contextTurn: turnId || "source", hasNewer: true };
      if (!page.nextBefore || !turnId || performance.now() > deadline) break;
      before = page.nextBefore;
    }
    throw new HubError(
      404,
      "MESSAGE_SOURCE_UNAVAILABLE",
      "Исходное сообщение сейчас недоступно. Сохранённый текст остался в заметке.",
    );
  }
  invalidate(threadId: string) {
    for (const key of this.pages.keys()) if (key.startsWith(threadId + ":")) this.pages.delete(key);
  }
}
