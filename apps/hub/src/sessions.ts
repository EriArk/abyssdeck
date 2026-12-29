import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { unlinkSync } from "node:fs";
import { join, posix, win32 } from "node:path";
import { CodexClient, type ServerRequest } from "@codex-web/codex";
import {
  assertProjectRoot,
  readWorkspaceDependencies,
  spawnCodex,
  verifyProjectRoot,
} from "@codex-web/machines";
import type { StatisticsKind } from "@codex-web/shared";
import {
  type Capabilities,
  type Elicitation,
  type ForkSource,
  type HubConfig,
  HubError,
  type HubEvent,
  type InventoryGroup,
  type MachineConfig,
  type ManagementRequest,
  type ManagementTab,
  managementTarget,
  NotSubmittedError,
  type ThreadActionRequest,
  type ThreadActionResult,
  type ThreadActions,
  type TurnSettings,
  turnSettingsSchema,
} from "@codex-web/shared";
import { accessCapabilities, requireAccess, threadAccess, turnAccess } from "./access.js";
import { Attachments } from "./attachments.js";
import { doctorThread } from "./bridge-doctor-policy.js";
import { Catalog, type CatalogProject } from "./catalog.js";
import { clientToolContext } from "./client-tool-context.js";
import {
  codexRuntimeBinding,
  confirmCodexRuntime,
  confirmLinuxAccount,
  type RuntimeBinding,
} from "./codex-runtime.js";
import { observeScheduleReceipt } from "./codex-schedules.js";
import { chatUsage, codexStatistics } from "./codex-statistics.js";
import { watchDirectory } from "./directory-watch.js";
import { elicitationResponse, parseElicitation } from "./elicitation.js";
import { ExternalActivity } from "./externalActivity.js";
import type { EntityAction, EntityKind } from "./library.js";
import {
  inventoryToolName,
  nativeMentions,
  previewCatalog,
  readNativeInventory,
} from "./native-inventory.js";
import { NativeWorkStore } from "./native-work.js";
import type { Store, ThreadRecord } from "./store.js";
import {
  assertAction,
  nativeGoal,
  readActions,
  submitAction,
  verifyForkSource,
  verifyNativeThread,
} from "./thread-actions.js";
import { managementSnapshot, manageThread } from "./thread-management.js";
import { normalizeLimits } from "./usage.js";
import { workspaceTool } from "./workspaceTools.js";

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}
const publicText = (value: unknown): string => (typeof value === "string" ? value : "");
function text(value: unknown, max = 200000): string {
  return typeof value === "string" ? value.slice(0, max) : "";
}
interface Runtime {
  machineId?: string;
  binding?: RuntimeBinding;
  instanceId?: string;
  rpc: CodexClient;
  loaded: Set<string>;
  active: Set<string>;
  touched: number;
  codexHome?: string;
  version?: string;
  nativeModes?: boolean;
  capabilities?: Capabilities;
  capabilitiesAt?: number;
  capabilitiesProject?: string;
  mcpRefresh?: Promise<unknown>;
}
interface Approval {
  id: string;
  threadId: string;
  turnId: string | null;
  kind: "command" | "files" | "question" | "permissions" | "elicitation";
  elicitation?: Elicitation;
  elicitationUrl?: string;
  questions?: Record<string, unknown>[];
  permissions?: Record<string, unknown>;
  description: string;
  rpc: CodexClient;
  requestId: string | number;
}
export class Sessions extends EventEmitter {
  assertWorkThread(id: string) {
    if (
      this.store.db.prepare("SELECT diagnostic FROM threads WHERE id=?").get(id)?.diagnostic &&
      !doctorThread(this.store, id)
    )
      throw new HubError(409, "UTILITY_THREAD", "Открой технический чат через его окно проекта.");
  }
  authorizeExecution: () => void = () => {};
  authorizeInspection: () => void = () => this.authorizeExecution();
  executionBinding = "";
  private workerMigrations = new Set<string>();
  private assertWorkerAvailable(machineId: string): void {
    if (
      this.store.db
        .prepare(
          "SELECT machineId FROM companion_worker_leases WHERE machineId=? AND state<>'released'",
        )
        .get(machineId)
    )
      throw new HubError(
        409,
        "COMPANION_UPDATING",
        "Companion переключает исполнитель. Черновик сохранён; отправка ещё не началась.",
      );
  }
  /** Durable, machine-local admission. It does not stop GPT or gate manual file work. */
  async workerMaintenance(
    machineId: string,
    operationId: string,
    action: "acquire" | "release" | "status",
  ) {
    this.authorizeInspection();
    const machine = this.config.machines.find(
      (m) => m.id === machineId && m.type === "ssh-windows" && m.codex.persistent,
    );
    if (!machine)
      throw new HubError(
        409,
        "COMPANION_DEVICE_UNKNOWN",
        "Постоянный исполнитель этого ПК не настроен.",
      );
    let row = this.store.db
      .prepare("SELECT * FROM companion_worker_leases WHERE machineId=?")
      .get(machineId) as { operationId: string; state: string } | undefined;
    if (row?.state === "released" && row.operationId !== operationId && action === "acquire") {
      this.store.db
        .prepare("DELETE FROM companion_worker_leases WHERE machineId=? AND state='released'")
        .run(machineId);
      row = undefined;
    }
    if (row && row.operationId !== operationId)
      throw new HubError(409, "COMPANION_UPDATING", "Другое переключение ещё не подтверждено.");
    if (action === "status") return { state: row?.state ?? "idle", operationId };
    if (action === "release") {
      if (row?.state === "released") return { state: "released", operationId };
      if (row?.state !== "drained")
        throw new HubError(
          409,
          "COMPANION_OUTCOME_UNKNOWN",
          "Сначала проверь результат остановки прежнего исполнителя.",
        );
      const cwd =
        machine.allowedProjectRoots?.[0] ??
        this.catalog.projects().find((p) => p.machineId === machineId)?.workingDirectory;
      if (!cwd)
        throw new HubError(409, "COMPANION_DEVICE_UNKNOWN", "Рабочая папка не подтверждена.");
      await this.machineRuntime(machine, cwd, true); // Read-only initialize/account validation against the preserved account fingerprint.
      this.store.db
        .prepare(
          "UPDATE companion_worker_leases SET state='released' WHERE machineId=? AND operationId=?",
        )
        .run(machineId, operationId);
      this.recoveryAttempts.delete(machineId);
      return { state: "released", operationId };
    }
    if (row?.state === "draining" && !this.workerMigrations.has(machineId)) {
      this.workerMigrations.add(machineId);
      try {
        const cwd =
          machine.allowedProjectRoots?.[0] ??
          this.catalog.projects().find((p) => p.machineId === machineId)?.workingDirectory;
        if (!cwd) return { state: "unknown", operationId };
        let runtime: Runtime;
        try {
          runtime = await this.machineRuntime(machine, cwd, true);
        } catch (error) {
          if (!(error instanceof HubError) || error.code !== "CODEX_RUNTIME_MISSING") throw error;
          this.store.db
            .prepare("UPDATE codex_runtime_bindings SET instanceId=NULL WHERE machineId=?")
            .run(machineId);
          this.store.db
            .prepare(
              "UPDATE companion_worker_leases SET state='drained' WHERE machineId=? AND operationId=?",
            )
            .run(machineId, operationId);
          return { state: "drained", operationId };
        }
        const info = await runtime.rpc.inspectCompanion(() => this.authorizeInspection());
        if (
          !runtime.binding ||
          info.protocol !== 2 ||
          info.instanceId !== runtime.instanceId ||
          info.runtimeId !== runtime.binding.binding
        )
          return { state: "unknown", operationId };
        if (info.active !== 0 || info.pending !== 0 || runtime.active.size) {
          this.store.db
            .prepare("DELETE FROM companion_worker_leases WHERE machineId=? AND operationId=?")
            .run(machineId, operationId);
          return { state: "waitingIdle", operationId };
        }
        const closed = await runtime.rpc.closeIdleCompanion(() => this.authorizeInspection());
        if (closed.closed !== true) return { state: "unknown", operationId };
        this.runtimes.delete(machineId);
        runtime.rpc.close();
        this.store.db
          .prepare("UPDATE codex_runtime_bindings SET instanceId=NULL WHERE machineId=?")
          .run(machineId);
        this.store.db
          .prepare(
            "UPDATE companion_worker_leases SET state='drained' WHERE machineId=? AND operationId=?",
          )
          .run(machineId, operationId);
        return { state: "drained", operationId };
      } finally {
        this.workerMigrations.delete(machineId);
      }
    }
    if (row) return { state: row.state, operationId };
    if (this.workerMigrations.has(machineId)) return { state: "waitingIdle", operationId };
    this.workerMigrations.add(machineId);
    try {
      const projects = this.catalog.projects().filter((p) => p.machineId === machineId);
      if (
        (this.machineWrites.get(machineId) ?? 0) > 0 ||
        this.handingOff.has(machineId) ||
        record(this.store.preferences().desktopReturns)[machineId] ||
        projects.some(
          (p) =>
            this.locks.has(p.id) ||
            this.deliveryProjects.has(p.id) ||
            this.store
              .threads(p.id)
              .some(
                (t) =>
                  t.activeTurnId ||
                  ["starting", "running", "waiting_approval", "unknown"].includes(t.status),
              ),
        )
      )
        return { state: "waitingIdle", operationId };
      if (this.machineClient(machineId) === "desktop") return { state: "waitingIdle", operationId };
      // If a persistent process exists after engine reconnect, first attach to its
      // exact binding. Never assume an empty in-memory map proves Windows idle.
      let pending = this.runtimes.get(machineId);
      const binding = this.store.db
        .prepare("SELECT instanceId FROM codex_runtime_bindings WHERE machineId=?")
        .get(machineId);
      if (!pending && binding?.instanceId) {
        const cwd = machine.allowedProjectRoots?.[0] ?? projects[0]?.workingDirectory;
        if (!cwd) return { state: "unknown", operationId };
        pending = this.machineRuntime(machine, cwd);
      }
      const runtime = pending ? await pending : undefined;
      if (runtime) {
        if (!runtime.binding || runtime.active.size) return { state: "waitingIdle", operationId };
        const info = await runtime.rpc.inspectCompanion(() => this.authorizeInspection());
        if (
          info.protocol !== 2 ||
          info.runtimeId !== runtime.binding.binding ||
          info.instanceId !== runtime.instanceId
        )
          return { state: "unknown", operationId };
        if (info.active !== 0 || info.pending !== 0) return { state: "waitingIdle", operationId };
      }
      // Synchronous recheck closes the race with request admission before a drain.
      if (
        (this.machineWrites.get(machineId) ?? 0) > 0 ||
        runtime?.active.size ||
        this.handingOff.has(machineId) ||
        record(this.store.preferences().desktopReturns)[machineId] ||
        this.machineClient(machineId) === "desktop"
      )
        return { state: "waitingIdle", operationId };
      this.store.db
        .prepare("INSERT INTO companion_worker_leases VALUES(?,?,?,?)")
        .run(machineId, operationId, "draining", Date.now());
      if (runtime) {
        const closed = await runtime.rpc.closeIdleCompanion(() => this.authorizeInspection()); // Broker refuses active turns, questions and outstanding calls atomically.
        if (closed.closed !== true)
          throw new HubError(
            409,
            "COMPANION_OUTCOME_UNKNOWN",
            "Исполнитель не подтвердил завершение подключения.",
          );
        this.runtimes.delete(machineId);
        runtime.rpc.close();
      }
      // Preserve capability, account fingerprint, roots and uncertain receipts.
      this.store.db
        .prepare("UPDATE codex_runtime_bindings SET instanceId=NULL WHERE machineId=?")
        .run(machineId);
      this.store.db
        .prepare(
          "UPDATE companion_worker_leases SET state='drained' WHERE machineId=? AND operationId=?",
        )
        .run(machineId, operationId);
      return { state: "drained", operationId };
    } finally {
      this.workerMigrations.delete(machineId);
    }
  }
  projectInstructions: (projectId: string) => string | null = () => null;
  private readonly collaborationThreads = new Set<string>();
  private turnInstructions(thread: ThreadRecord) {
    const instructions = this.projectInstructions(thread.projectId);
    if (instructions) this.collaborationThreads.add(thread.id);
    return instructions;
  }
  async syncQueueInstructions(id: string) {
    const thread = this.thread(id),
      instructions = this.turnInstructions(thread);
    if (!instructions && !this.collaborationThreads.has(id)) return;
    const r = await this.runtime(thread.projectId);
    if (!r.nativeModes) return;
    const value =
      this.store.threadSettings(id) ?? (await this.capabilities(thread.projectId)).defaults;
    await r.rpc.request("thread/settings/update", {
      threadId: thread.codexThreadId,
      collaborationMode: {
        mode: value.mode,
        settings: {
          model: value.model,
          reasoning_effort: value.effort,
          developer_instructions: instructions,
        },
      },
    });
    if (!instructions) this.collaborationThreads.delete(id);
  }
  relayTools: Record<string, unknown>[] = [];
  relayTool?: (
    thread: ThreadRecord,
    request: ServerRequest,
  ) => Promise<Record<string, unknown> | null>;
  private runtimes = new Map<string, Promise<Runtime>>();
  private locks = new Set<string>();
  private approvals = new Map<string, Approval>();
  private summaries = new Map<string, { text: string; index: unknown; emittedAt: number }>();
  readonly attachments: Attachments;
  readonly catalog: Catalog;
  readonly externalActivity: ExternalActivity;
  readonly nativeWork: NativeWorkStore;
  readonly usageRevision = new Map<string, number>();
  private idleTimer: NodeJS.Timeout;
  private closing = false;
  private recovering = false;
  private threadRecoveryAttempts = new Map<string, number>();
  private recoveryAttempts = new Map<string, number>();
  private linuxChecks = new Map<string, number>();
  constructor(
    readonly config: HubConfig,
    readonly store: Store,
    private clientFactory: (
      machine: MachineConfig,
      cwd: string,
      binding?: RuntimeBinding,
    ) => CodexClient = (m, cwd, binding) =>
      new CodexClient(spawnCodex(m, cwd, undefined, binding), undefined, undefined, !!binding),
  ) {
    super();
    store.recoverRuntimeState();
    this.store.db.exec(
      "CREATE TABLE IF NOT EXISTS companion_worker_leases(machineId TEXT PRIMARY KEY,operationId TEXT NOT NULL,state TEXT NOT NULL,createdAt INTEGER NOT NULL)",
    );
    this.nativeWork = new NativeWorkStore(store);
    this.attachments = new Attachments(
      join(config.hub.resultsPath, "uploads"),
      store,
      config.hub.storage.attachmentBytes,
    );
    this.catalog = new Catalog(config, store, async (machineId) => {
      const seed =
        config.projects.find((p) => p.machineId === machineId && p.enabled) ??
        this.catalog.projects().find((p) => p.machineId === machineId);
      const machine = config.machines.find((m) => m.id === machineId);
      if (!seed && !machine?.allowedProjectRoots?.[0])
        throw new HubError(
          503,
          "MACHINE_WORKSPACE_REQUIRED",
          "Для компьютера не настроена начальная папка",
        );
      const runtime = seed
        ? await this.runtime(seed.id)
        : await this.machineRuntime(machine!, machine!.allowedProjectRoots![0]!);
      runtime.touched = Date.now();
      return runtime.rpc;
    });
    this.catalog.artifacts.onChange = (threadId, resultId, resultTurn) =>
      this.emitEvent(threadId, "result.created", { id: resultId }, resultTurn);

    this.externalActivity = new ExternalActivity(
      config,
      store,
      this.catalog,
      async (machineId) => {
        const p = this.catalog.projects().find((p) => p.machineId === machineId);
        return p ? ((await this.runtime(p.id)).codexHome ?? "") : "";
      },
      (id) => this.owns(id),
      (event) => this.emit("event", event),
    );
    this.idleTimer = setInterval(() => {
      void this.reap();
      void this.recoverPersistent();
    }, 15000);
    this.idleTimer.unref();
  }
  project(id: string): CatalogProject {
    const p = this.catalog.projects().find((p) => p.id === id && p.enabled);
    if (!p) throw new HubError(404, "PROJECT_NOT_FOUND", "Проект не найден");
    return p;
  }
  thread(id: string): ThreadRecord {
    const t = this.store.thread(id);
    const project = this.project(t.projectId);
    assertProjectRoot(
      this.catalog.machine(project.machineId),
      t.workingDirectory || project.workingDirectory,
    );
    return t;
  }
  private async verifyThreadRoot(thread: ThreadRecord) {
    if (thread.historyMode === "saved")
      throw new HubError(
        409,
        "NATIVE_HISTORY_UNAVAILABLE",
        "Сохранённая переписка доступна для чтения. Локальный профиль прежнего компьютера утрачен; для продолжения создай новый чат.",
      );
    const project = this.project(thread.projectId);
    await verifyProjectRoot(
      this.catalog.machine(project.machineId),
      thread.workingDirectory || project.workingDirectory,
    );
    this.authorizeExecution();
  }
  pending(id: string): Record<string, unknown>[] {
    return [...this.approvals.values()]
      .filter((a) => a.threadId === id)
      .map(({ rpc: _rpc, requestId: _request, elicitationUrl: _url, ...safe }) => safe);
  }
  private emitEvent(
    threadId: string,
    type: string,
    payload: Record<string, unknown>,
    turnId: string | null = null,
  ): HubEvent {
    const event = this.store.append(threadId, type, payload, turnId);
    this.emit("event", event);
    return event;
  }
  private async runtime(projectId: string): Promise<Runtime> {
    const p = this.project(projectId);
    const machine = this.config.machines.find((m) => m.id === p.machineId);
    if (!machine) throw new HubError(503, "MACHINE_NOT_FOUND", "Машина не настроена");
    return this.machineRuntime(machine, p.workingDirectory);
  }
  private async machineRuntime(
    machine: MachineConfig,
    workingDirectory: string,
    maintenanceInspection = false,
  ): Promise<Runtime> {
    this.authorizeExecution();
    if (machine.codex.enabled === false)
      throw new HubError(409, "CODEX_COMPONENT_DISABLED", "Codex не подключён к этому устройству.");
    if (!maintenanceInspection) this.assertWorkerAvailable(machine.id);
    const runtimeId = machine.id;
    await verifyProjectRoot(machine, workingDirectory);
    this.authorizeExecution();
    let existing = this.runtimes.get(runtimeId);
    if (existing) return existing;
    existing = (async () => {
      const anchor =
        machine.allowedProjectRoots?.[0] ??
        this.config.projects.find((seed) => seed.machineId === machine.id && seed.enabled)
          ?.workingDirectory ??
        workingDirectory;
      await verifyProjectRoot(machine, anchor);
      this.authorizeExecution();
      const binding = codexRuntimeBinding(this.store, machine, anchor, this.executionBinding);
      const rpc = this.clientFactory(machine, anchor, binding);
      let initializingMaintenance = maintenanceInspection;
      rpc.authorize = () => {
        this.authorizeExecution();
        if (!initializingMaintenance) this.assertWorkerAvailable(machine.id);
      };
      const runtime: Runtime = {
        machineId: machine.id,
        binding,
        rpc,
        loaded: new Set(),
        active: new Set(),
        touched: Date.now(),
      };
      rpc.on("notification", (method: string, params: Record<string, unknown>) =>
        this.notification(runtime, method, params),
      );
      rpc.on(
        "request",
        (request: ServerRequest) =>
          void this.request(runtime, request).catch(() => {
            if (!rpc.closed) {
              if (binding)
                rpc.close(); // Keep an unanswered request in Companion after a failed authorization/read.
              else rpc.rejectRequest(request.id);
            }
          }),
      );
      rpc.on("fault", (error: HubError) => {
        if (this.runtimes.get(runtimeId) === existing) this.runtimes.delete(runtimeId);
        for (const [id, approval] of this.approvals) {
          if (approval.rpc !== rpc) continue;
          this.approvals.delete(id);
          this.emitEvent(approval.threadId, "approval.resolved", { id, decision: "expired" });
          runtime.active.add(approval.threadId);
        }
        if (this.closing && runtime.binding) return;
        for (const threadId of runtime.active) {
          const activeTurnId = this.store.thread(threadId).activeTurnId;
          if (activeTurnId) this.nativeWork.finish(threadId, activeTurnId);
          this.store.setStatus(threadId, "unknown", this.store.thread(threadId).activeTurnId);
          this.emitEvent(threadId, "session.state", {
            status: "unknown",
            code: error.code,
            message: "Связь с Codex прервалась. Исход текущей работы нужно проверить.",
          });
        }
      });
      let account: Record<string, unknown>;
      try {
        const identity = await rpc.initialize();
        runtime.codexHome = text(identity.codexHome, 2048);
        runtime.version = text(identity.userAgent, 300).match(/\/(\d+\.\d+\.\d+)/)?.[1];
        account = await rpc.request("account/read", { refreshToken: false });
        if (account.requiresOpenaiAuth && !account.account)
          throw new HubError(
            503,
            "CODEX_LOGIN_REQUIRED",
            "Выполни вход в Codex на выбранной машине",
          );
        confirmLinuxAccount(this.store, machine, account.account);
        if (binding) {
          confirmCodexRuntime(this.store, machine.id, binding, identity.companion, account.account);
          runtime.instanceId = text(record(identity.companion).instanceId);
          // Reconnecting a controller loses Hub memory, not the broker's live turns.
          // Restore ownership before external activity can relabel this work.
          this.adoptLiveTurns(runtime, record(identity.companion));
        }
      } catch (error) {
        if (
          initializingMaintenance &&
          binding?.create &&
          error instanceof HubError &&
          error.code === "RUNTIME_IDENTITY_CHANGED"
        ) {
          // A rejected candidate must not strand an idle native child and make
          // the updater's childless rollback impossible. The capability-bound
          // broker refuses close while any turn/question/request is active.
          await rpc.closeIdleCompanion(() => this.authorizeInspection()).catch(() => {});
        }
        rpc.close();
        if (binding && error instanceof HubError && error.code === "CODEX_RUNTIME_MISSING") {
          // A fixed authenticated pipe response proved this exact runtime no longer exists.
          // Permit a later fresh connection, retaining the account and all uncertain turns.
          this.store.db
            .prepare(
              "UPDATE codex_runtime_bindings SET instanceId=NULL WHERE machineId=? AND capability=? AND binding=?",
            )
            .run(machine.id, binding.capability, binding.binding);
        }
        throw error;
      }
      if (account.requiresOpenaiAuth && !account.account) {
        rpc.close();
        throw new HubError(503, "CODEX_LOGIN_REQUIRED", "Выполни вход в Codex на выбранной машине");
      }
      if (binding) {
        const ready = await rpc.request("companion/ready", {});
        for (const request of Array.isArray(ready.pending) ? ready.pending : [])
          rpc.emit("request", request);
      }
      initializingMaintenance = false;
      return runtime;
    })();
    this.runtimes.set(runtimeId, existing);
    try {
      return await existing;
    } catch (error) {
      this.runtimes.delete(runtimeId);
      throw error;
    }
  }

  machineClient(machineId: string): "web" | "desktop" {
    const clients = record(this.store.preferences().machineClients);
    return clients[machineId] === "desktop" ? "desktop" : "web";
  }
  assertWritable(projectId: string): void {
    this.assertWorkerAvailable(this.project(projectId).machineId);
    if (this.deliveryProjects.has(projectId))
      throw new HubError(
        409,
        "DELIVERY_BUSY",
        "Сохраняем изменения в Git. Повтори отправку после завершения операции.",
      );
    const machineId = this.project(projectId).machineId;
    if (this.catalog.library.get("project", projectId)?.deleted)
      throw new HubError(404, "PROJECT_DELETED", "Проект удалён.");
    if (
      this.handingOff.has(machineId) ||
      record(this.store.preferences().desktopReturns)[machineId]
    )
      throw new HubError(409, "HANDOFF_PENDING", "Передаём управление…");
    if (this.machineClient(machineId) === "desktop")
      throw new HubError(
        409,
        "MACHINE_RELEASED",
        "Компьютер освобождён для Codex. Верни управление сайту в настройках.",
      );
  }
  private machineWrites = new Map<string, number>();
  private deliveryProjects = new Set<string>();
  private manualFileWrites = new Set<string>();
  beginManualFileOperation(projectId: string): () => void {
    this.authorizeExecution();
    const p = this.project(projectId),
      machine = this.catalog.machine(p.machineId);
    const path =
      machine.type === "ssh-windows"
        ? win32.resolve(p.workingDirectory).toLowerCase()
        : posix.resolve(p.workingDirectory);
    const key = JSON.stringify([p.machineId, path]);
    if (this.manualFileWrites.has(key))
      throw new HubError(409, "FILE_BUSY", "Дождись завершения предыдущей файловой операции.");
    this.manualFileWrites.add(key);
    return () => {
      this.manualFileWrites.delete(key);
    };
  }
  beginProjectDelivery(projectId: string): () => void {
    const p = this.project(projectId);
    const windows = this.catalog.machine(p.machineId).type === "ssh-windows";
    const canonical = (s: string) => (windows ? win32.resolve(s).toLowerCase() : posix.resolve(s));
    const ids = this.catalog
      .projects()
      .filter(
        (q) =>
          q.machineId === p.machineId &&
          canonical(q.workingDirectory) === canonical(p.workingDirectory),
      )
      .map((q) => q.id);
    if (
      ids.some((id) => this.deliveryProjects.has(id) || this.locks.has(id)) ||
      this.machineWrites.get(p.machineId) ||
      ids.some((id) =>
        this.store.db
          .prepare(
            "SELECT 1 FROM threads WHERE projectId=? AND status IN ('starting','running','waiting_approval','unknown') LIMIT 1",
          )
          .get(id),
      )
    )
      throw new HubError(
        409,
        "PROJECT_BUSY",
        "Дождись завершения работы в проекте перед Git-операцией.",
      );
    for (const id of ids) this.deliveryProjects.add(id);
    return () => {
      for (const id of ids) this.deliveryProjects.delete(id);
    };
  }
  private handingOff = new Set<string>();

  async handoffToDesktop(machineId: string, confirmInterrupt = false): Promise<void> {
    this.assertWorkerAvailable(machineId);
    if (!confirmInterrupt) return this.setMachineClient(machineId, "desktop");
    if (
      this.handingOff.has(machineId) ||
      record(this.store.preferences().desktopReturns)[machineId]
    )
      throw new HubError(409, "HANDOFF_PENDING", "Передача управления уже выполняется.");
    const projects = this.catalog.projects().filter((p) => p.machineId === machineId);
    if (this.machineWrites.get(machineId) || projects.some((p) => this.locks.has(p.id)))
      throw new HubError(409, "PROJECT_BUSY", "Дождись завершения отправки сообщения.");
    const threads = projects.flatMap((p) => this.store.threads(p.id));
    if (threads.some((t) => t.activitySource !== "external" && t.status === "unknown"))
      throw new HubError(
        409,
        "HANDOFF_STATE_UNKNOWN",
        "Сначала проверь состояние задач. Для зависшего Codex есть жёсткий перезапуск.",
      );
    this.handingOff.add(machineId);
    try {
      const existing = this.runtimes.get(machineId);
      const runtime = existing ? await existing : undefined;
      const active = threads.filter(
        (t) =>
          t.activitySource !== "external" &&
          ["running", "starting", "waiting_approval"].includes(t.status),
      );
      if (active.some((t) => !runtime?.loaded.has(t.id) || !t.activeTurnId))
        throw new HubError(
          409,
          "HANDOFF_STATE_UNKNOWN",
          "Не удалось подтвердить текущий ход. Проверь состояние задачи.",
        );
      await Promise.all(
        active.map(async (t) => {
          try {
            await this.interrupt(t.id);
          } catch (error) {
            if (this.store.thread(t.id).activeTurnId === t.activeTurnId) throw error;
          }
        }),
      );
      const deadline = Date.now() + 15000;
      while (runtime?.active.size) {
        if (Date.now() >= deadline)
          throw new HubError(
            409,
            "HANDOFF_STOP_PENDING",
            "Codex ещё останавливается. Повтори передачу после остановки.",
          );
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      await this.setMachineClient(machineId, "desktop");
    } finally {
      this.handingOff.delete(machineId);
    }
  }
  async withThreadWrite<T>(id: string, fn: () => Promise<T>): Promise<T> {
    const thread = this.thread(id);
    if (thread.archived) throw new HubError(409, "THREAD_ARCHIVED", "Сначала разархивируй диалог.");
    const projectId = thread.projectId;
    if (this.entityWrites.has(projectId))
      throw new HubError(409, "ENTITY_BUSY", "Обновляем список диалогов.");
    this.assertWritable(projectId);
    const machineId = this.project(projectId).machineId;
    this.machineWrites.set(machineId, (this.machineWrites.get(machineId) ?? 0) + 1);
    try {
      return await fn();
    } finally {
      this.machineWrites.set(machineId, (this.machineWrites.get(machineId) ?? 1) - 1);
    }
  }
  async setMachineClient(
    machineId: string,
    client: "web" | "desktop",
    force = false,
  ): Promise<void> {
    this.assertWorkerAvailable(machineId);
    if (!this.config.machines.some((m) => m.id === machineId))
      throw new HubError(404, "MACHINE_NOT_FOUND", "Компьютер не найден");
    const projects = this.catalog.projects().filter((p) => p.machineId === machineId);
    if (client === "desktop" && !force) {
      if (this.machineWrites.get(machineId) || projects.some((p) => this.locks.has(p.id)))
        throw new HubError(409, "PROJECT_BUSY", "Дождись завершения отправки сообщения.");
      if (
        projects.some((p) =>
          this.store
            .threads(p.id)
            .some(
              (t) =>
                t.activitySource !== "external" &&
                ["running", "starting", "waiting_approval", "unknown"].includes(t.status),
            ),
        )
      )
        throw new HubError(409, "DESKTOP_BUSY", "Сначала останови задачи, запущенные через сайт.");
    }
    const previousClient = this.machineClient(machineId);
    this.store.setPreferences({
      machineClients: { ...record(this.store.preferences().machineClients), [machineId]: client },
    });
    if (client !== "desktop") return;
    let existing = this.runtimes.get(machineId);
    if (
      !existing &&
      this.store.db.prepare("SELECT 1 FROM codex_runtime_bindings WHERE machineId=?").get(machineId)
    ) {
      // A disconnected controller does not imply a released native writer.
      const machine = this.config.machines.find((m) => m.id === machineId)!;
      const cwd = machine.allowedProjectRoots?.[0] ?? projects[0]?.workingDirectory;
      if (cwd) existing = this.machineRuntime(machine, cwd);
      else {
        this.store.setPreferences({
          machineClients: {
            ...record(this.store.preferences().machineClients),
            [machineId]: previousClient,
          },
        });
        throw new HubError(
          409,
          "RUNTIME_BINDING_CHANGED",
          "Не удалось проверить прежнее подключение Codex.",
        );
      }
    }
    if (!existing) return;
    // Pause mutations before awaiting a launch already in flight. Read-only discovery may reconnect later.
    try {
      const runtime = await existing;
      if (runtime.binding) {
        await runtime.rpc.request(
          force ? "companion/terminate" : "companion/close",
          force ? { confirm: true } : {},
        );
        this.store.db
          .prepare("DELETE FROM codex_runtime_bindings WHERE machineId=?")
          .run(machineId);
      }
      runtime.rpc.close();
      if (this.runtimes.get(machineId) === existing) this.runtimes.delete(machineId);
    } catch (error) {
      if (this.config.machines.find((m) => m.id === machineId)?.codex.persistent) {
        this.store.setPreferences({
          machineClients: {
            ...record(this.store.preferences().machineClients),
            [machineId]: previousClient,
          },
        });
        throw error;
      }
      /* A failed legacy launch owns no live writer. */
    }
  }

  async owns(id: string): Promise<boolean> {
    const t = this.thread(id),
      p = this.project(t.projectId),
      promise = this.runtimes.get(p.machineId);
    if (!promise) return false;
    try {
      return (await promise).loaded.has(id);
    } catch {
      return false;
    }
  }
  private adoptLiveTurns(r: Runtime, proof: Record<string, any>) {
    if (
      !r.binding ||
      proof.protocol !== 2 ||
      proof.runtimeId !== r.binding.binding ||
      proof.instanceId !== r.instanceId
    )
      return;
    for (const [nativeId, turnId] of Object.entries(record(proof.turns))) {
      if (typeof turnId !== "string" || !turnId) continue;
      const t = this.store.threadByCodex(nativeId);
      if (
        !t ||
        !this.catalog
          .projects()
          .some((p) => p.id === t.projectId && p.enabled && p.machineId === r.machineId)
      )
        continue;
      r.loaded.add(t.id);
      r.active.add(t.id);
      this.store.db.prepare("UPDATE threads SET activitySource='hub' WHERE id=?").run(t.id);
      this.store.setStatus(
        t.id,
        this.pending(t.id).length ? "waiting_approval" : "running",
        turnId,
      );
      this.emitEvent(
        t.id,
        "session.state",
        {
          status: this.store.thread(t.id).status,
          activitySource: "hub",
          activeTurnId: turnId,
        },
        turnId,
      );
    }
  }

  private persistentLinux(machineId: string): boolean {
    const machine = this.config.machines.find((m) => m.id === machineId);
    return (
      machine?.type === "ssh-linux" && !!machine.codex.persistent && !!machine.codex.appServerSocket
    );
  }

  /** Live memory of the dedicated Linux service, never a stale rollout alone. */
  private async linuxLiveTurn(r: Runtime, t: ThreadRecord): Promise<string[] | undefined> {
    if (
      !r.machineId ||
      !this.persistentLinux(r.machineId) ||
      !t.activeTurnId ||
      t.activitySource !== "hub" ||
      t.historyMode === "saved"
    )
      return;
    this.authorizeInspection();
    const proof = await r.rpc.inspectLiveThread(t.codexThreadId, () => this.authorizeInspection());
    const latest = record(proof.latest),
      reply = record(proof.state);
    const turn = record(Array.isArray(latest.data) ? latest.data[0] : undefined);
    if (turn.id !== t.activeTurnId || turn.status !== "inProgress") return;
    this.authorizeInspection();
    const native = record(reply.thread),
      status = record(native.status);
    const cwd = t.workingDirectory || this.project(t.projectId).workingDirectory;
    if (
      r.rpc.closed ||
      native.id !== t.codexThreadId ||
      native.cwd !== cwd ||
      status.type !== "active" ||
      this.store.thread(t.id).activeTurnId !== t.activeTurnId
    )
      return;
    return Array.isArray(status.activeFlags)
      ? status.activeFlags.filter((v): v is string => typeof v === "string")
      : [];
  }

  private liveLinuxStatus(flags: string[]): string {
    return flags.some((v) => v === "waitingOnApproval" || v === "waitingOnUserInput")
      ? "waiting_approval"
      : "running";
  }

  /** Status checks never resume, unload or acquire a native thread writer. */
  async inspect(id: string, maintenance = false): Promise<ThreadRecord> {
    if (!maintenance || !doctorThread(this.store, id)) this.assertWorkThread(id);
    await this.verifyThreadRoot(this.thread(id));
    const t = this.thread(id);
    if (t.archived) throw new HubError(409, "THREAD_ARCHIVED", "Сначала разархивируй диалог.");
    const r = await this.runtime(t.projectId);
    if (r.binding) {
      const proof = await r.rpc.inspectCompanion(() => this.authorizeInspection());
      if (
        proof.protocol !== 2 ||
        proof.runtimeId !== r.binding.binding ||
        proof.instanceId !== r.instanceId
      )
        throw new HubError(
          409,
          "CODEX_RUNTIME_CHANGED",
          "Подключение изменилось. Состояние работы пока не подтверждено.",
        );
      this.adoptLiveTurns(r, proof);
      if (record(proof.turns)[t.codexThreadId]) return this.store.thread(id);
    } else if (r.loaded.has(id) && r.active.has(id)) return this.store.thread(id);
    const linux = await this.linuxLiveTurn(r, t);
    if (linux) {
      const status = this.pending(id).length ? "waiting_approval" : this.liveLinuxStatus(linux);
      this.store.setStatus(id, status, t.activeTurnId);
      this.emitEvent(
        id,
        "session.state",
        { status, activeTurnId: t.activeTurnId, activitySource: "hub" },
        t.activeTurnId,
      );
      return this.store.thread(id);
    }
    await this.externalActivity.refresh(this.project(t.projectId).machineId);
    const current = this.store.thread(id);
    // Summary avoids multi-megabyte history frames during a connection check.
    const response = await r.rpc.request("thread/turns/list", {
      threadId: t.codexThreadId,
      limit: 1,
      itemsView: "summary",
      sortDirection: "desc",
    });
    if (!Array.isArray(response.data))
      throw new HubError(502, "INVALID_CODEX_RESPONSE", "Codex не подтвердил состояние диалога.");
    const last = record(response.data[0]);
    // A newer notification may have arrived while the read was in flight.
    if (this.store.thread(id).activeTurnId !== current.activeTurnId) return this.store.thread(id);
    if (last.status === "inProgress") {
      // A read cannot acquire an external writer or prove it stopped.
      if (current.activitySource === "external") return current;
      this.store.setStatus(id, "unknown", text(last.id) || current.activeTurnId);
    } else if (!last.id || ["completed", "interrupted", "failed"].includes(text(last.status))) {
      r.active.delete(id);
      this.store.setStatus(id, last.id ? text(last.status) : "idle");
      if (
        last.id &&
        this.store.turnOutcomes(id, [text(last.id)])[text(last.id)]?.status !== last.status
      )
        this.emitEvent(id, "turn.completed", { id: last.id, status: last.status }, text(last.id));
    }
    const result = this.store.thread(id);
    this.emitEvent(id, "session.state", {
      status: result.status,
      activeTurnId: result.activeTurnId,
      activitySource: result.activitySource,
    });
    return result;
  }
  private entityWrites = new Set<string>();
  async manageEntity(kind: EntityKind, id: string, action: EntityAction) {
    const t = kind === "thread" ? this.thread(id) : undefined;
    const projectId = t?.projectId ?? id;
    if (this.machineWrites.get(this.project(projectId).machineId))
      throw new HubError(409, "ENTITY_BUSY", "Дождись завершения отправки сообщения.");
    return this.locked(projectId, async () => {
      this.entityWrites.add(projectId);
      try {
        const r = await this.runtime(projectId);
        const absent = new Set<string>(),
          nativeArchived = new Set<string>();
        if ((action.action === "archive" && action.value) || action.action === "delete") {
          // A project mutation checks every native chat, including hidden ones.
          // The bounded sidebar list is not an execution-safety inventory. Saved
          // recovery histories have no native writer/queue on this machine and
          // are only detached, never resumed or deleted, by project deletion.
          const targets = t
            ? [t]
            : (this.store.db
                .prepare(
                  "SELECT * FROM threads WHERE projectId=? AND COALESCE(historyMode,'')<>'saved'",
                )
                .all(projectId) as unknown as ThreadRecord[]);
          for (const row of targets) {
            if (
              r.active.has(row.id) ||
              row.activeTurnId ||
              ["running", "starting", "waiting_approval", "unknown"].includes(row.status)
            )
              throw new HubError(409, "ENTITY_BUSY", "Дождись завершения работы в этом чате.");
            const emptyWeb =
              row.origin === "web" &&
              !this.store.db.prepare("SELECT 1 FROM messages WHERE threadId=? LIMIT 1").get(row.id);
            let missingRead = false;
            try {
              const result = await r.rpc.request("thread/read", {
                threadId: row.codexThreadId,
                includeTurns: false,
              });
              const status = record(record(result.thread).status);
              // systemError describes a failed thread, not an active writer.
              // Local turn ownership above and the native queue below still apply.
              if (status.type === "active")
                throw new HubError(
                  409,
                  "ENTITY_BUSY",
                  "Диалог сейчас занят. Обнови его состояние.",
                );
            } catch (error) {
              if (
                emptyWeb &&
                error instanceof HubError &&
                ["THREAD_NOT_LOADED", "THREAD_NOT_PERSISTED"].includes(error.code)
              )
                missingRead = true;
              else throw error;
            }
            let queue: Record<string, any> = { data: [] };
            if (!row.archived || missingRead) {
              try {
                queue = await r.rpc.request("thread/queue/list", {
                  threadId: row.codexThreadId,
                  limit: 100,
                });
              } catch (error) {
                if (error instanceof HubError && error.code === "THREAD_ARCHIVED" && !missingRead)
                  nativeArchived.add(row.id);
                else if (
                  emptyWeb &&
                  error instanceof HubError &&
                  error.code === "THREAD_NOT_PERSISTED"
                )
                  absent.add(row.id);
                else throw error;
              }
            }
            if (missingRead && !absent.has(row.id))
              throw new HubError(409, "ENTITY_BUSY", "Не удалось подтвердить состояние диалога.");
            if (!Array.isArray(queue.data) || queue.data.length || queue.nextCursor)
              throw new HubError(
                409,
                "ENTITY_QUEUED",
                "Сначала обработай сообщения в очереди этого чата.",
              );
          }
        }
        if (!t) return await this.catalog.changeProject(id, action);
        const library = this.catalog.library;
        library.assertExists("thread", t.codexThreadId);
        if (action.action === "pin") {
          library.save("thread", t.codexThreadId, {
            name: t.title,
            localId: id,
            pinned: action.value,
          });
        } else if (action.action === "rename") {
          await r.rpc.request("thread/name/set", { threadId: t.codexThreadId, name: action.name });
          this.store.db.prepare("UPDATE threads SET title=? WHERE id=?").run(action.name, id);
        } else if (action.action === "archive") {
          let localArchive =
            absent.has(id) || library.get("thread", t.codexThreadId)?.localArchive === true;
          if (!localArchive && !(action.value && nativeArchived.has(id))) {
            try {
              await r.rpc.request(action.value ? "thread/archive" : "thread/unarchive", {
                threadId: t.codexThreadId,
              });
            } catch (error) {
              if (
                action.value &&
                error instanceof HubError &&
                error.code === "THREAD_NOT_PERSISTED" &&
                t.origin === "web" &&
                !this.store.db.prepare("SELECT 1 FROM messages WHERE threadId=? LIMIT 1").get(id)
              )
                localArchive = true;
              else throw error;
            }
          }
          this.store.db
            .prepare("UPDATE threads SET archived=? WHERE id=?")
            .run(Number(action.value), id);
          library.save("thread", t.codexThreadId, {
            name: t.title,
            localId: id,
            archived: action.value,
            localArchive: action.value && localArchive,
          });
          if (!localArchive) r.loaded.delete(id);
          this.catalog.invalidate(id);
        } else {
          if (!absent.has(id)) await r.rpc.request("thread/delete", { threadId: t.codexThreadId });
          library.save("thread", t.codexThreadId, { name: "", localId: id, deleted: true });
          r.loaded.delete(id);
          this.catalog.invalidate(id);
          const files = [
            ...this.store.db
              .prepare("SELECT id FROM artifacts WHERE threadId=?")
              .all(id)
              .flatMap((row) =>
                [".png", ".bin"].map((extension) =>
                  join(this.config.hub.resultsPath, String(row.id) + extension),
                ),
              ),
            ...this.store.db
              .prepare("SELECT id FROM attachments WHERE threadId=?")
              .all(id)
              .flatMap((row) =>
                [".bin", ".jpg"].map((ext) =>
                  join(this.config.hub.resultsPath, "uploads", String(row.id) + ext),
                ),
              ),
            ...this.store.db
              .prepare("SELECT id FROM html_previews WHERE threadId=?")
              .all(id)
              .flatMap((row) =>
                [".html", ".interactive.html", ".interactive.json"].map((extension) =>
                  join(this.config.hub.resultsPath, "previews", String(row.id) + extension),
                ),
              ),
          ];
          this.store.db.exec("BEGIN IMMEDIATE");
          try {
            for (const table of [
              "native_images",
              "artifacts",
              "attachments",
              "queue_transfers",
              "thread_settings",
              "messages",
              "events",
              "results",
              "history_cursors",
              "html_previews",
            ])
              this.store.db.prepare("DELETE FROM " + table + " WHERE threadId=?").run(id);
            this.store.db.prepare("DELETE FROM threads WHERE id=?").run(id);
            this.store.db.exec("COMMIT");
          } catch (error) {
            this.store.db.exec("ROLLBACK");
            throw error;
          }
          for (const path of files) {
            try {
              unlinkSync(path);
            } catch {
              /* Already absent or deferred to storage maintenance. */
            }
          }
        }
        this.store.changes.emit("navigation");
        return { ok: true };
      } finally {
        this.entityWrites.delete(projectId);
      }
    });
  }
  async queueClient(id: string): Promise<CodexClient> {
    this.assertWorkThread(id);
    const r = await this.runtime(this.thread(id).projectId);
    r.touched = Date.now();
    return r.rpc;
  }
  async status(
    projectId: string,
  ): Promise<{ available: boolean; code?: string; serverVersion?: string }> {
    try {
      const runtime = await this.runtime(projectId);
      runtime.touched = Date.now();
      const account = await runtime.rpc.request("account/read", { refreshToken: false });
      if (account.requiresOpenaiAuth && !account.account)
        throw new HubError(
          503,
          "CODEX_LOGIN_REQUIRED",
          "Выполни вход в Codex на машине выполнения",
        );
      return { available: true, serverVersion: runtime.version };
    } catch (error) {
      return {
        available: false,
        code: error instanceof HubError ? error.code : "CODEX_UNAVAILABLE",
      };
    }
  }

  async usage(machineId: string) {
    const connection = await this.usageConnection(machineId);
    try {
      return normalizeLimits(await connection.read());
    } catch {
      throw new HubError(503, "LIMITS_UNAVAILABLE", "Лимиты сейчас недоступны.");
    }
  }
  private actionThread(id: string, projectId: string) {
    const t = this.thread(id);
    const p = this.project(projectId);
    if (
      t.projectId !== projectId ||
      t.diagnostic ||
      t.archived ||
      t.historyMode === "saved" ||
      this.catalog.isServerArchived(p) ||
      this.catalog.library.get("project", projectId)?.archived ||
      this.catalog.library.get("thread", t.codexThreadId)?.deleted ||
      this.catalog.library.get("thread", t.codexThreadId)?.archived
    )
      throw new HubError(
        409,
        "THREAD_ACTION_UNAVAILABLE",
        "Выбери обычный неархивный чат этого проекта.",
      );
    return t;
  }
  private readonly managingMachines = new Set<string>();
  private liveLevels(runtime: Runtime, t: ThreadRecord) {
    if (!runtime.active.has(t.id) || this.pending(t.id).length) return;
    return async (model: string) => {
      const caps = await this.capabilities(t.projectId);
      const matches = caps.models.filter((m) => m.id === model);
      return matches.length === 1 ? (matches[0]?.efforts ?? []) : [];
    };
  }
  async management(id: string, projectId: string, tab: ManagementTab, topic?: string) {
    const t = this.actionThread(id, projectId);
    await this.verifyThreadRoot(t);
    const runtime = await this.runtime(projectId);
    runtime.touched = Date.now();
    const { view } = await managementSnapshot(
      {
        catalog: this.catalog,
        t,
        rpc: runtime.rpc,
        owned: runtime.loaded.has(id),
        liveLevels: this.liveLevels(runtime, t),
        busy: runtime.active.has(id) || !!this.pending(id).length,
      },
      tab,
      topic,
    );
    this.authorizeExecution();
    const current = this.actionThread(id, projectId);
    if (
      current.codexThreadId !== t.codexThreadId ||
      current.workingDirectory !== t.workingDirectory ||
      (tab === "turn" && current.activeTurnId !== t.activeTurnId)
    )
      throw new HubError(409, "THREAD_CONTEXT_CHANGED", "Изменился источник диалога.");
    return view;
  }
  async manage(id: string, request: ManagementRequest) {
    const { projectId, action } = request;
    let submitted = false;
    try {
      const original = this.actionThread(id, projectId);
      const machineId = this.project(projectId).machineId;
      if (this.managingMachines.has(machineId))
        throw new HubError(
          409,
          "MANAGEMENT_BUSY",
          "Уже меняются настройки Codex на этом устройстве.",
        );
      this.managingMachines.add(machineId);
      try {
        return await this.withThreadWrite(id, () =>
          this.locked(projectId, async () => {
            if (!(await this.owns(id))) await this.externalActivity.refresh(machineId);
            const t = this.actionThread(id, projectId);
            await this.verifyThreadRoot(t);
            const runtime = await this.runtime(projectId);
            const owned = runtime.loaded.has(id);
            const snapshot = await managementSnapshot(
              {
                catalog: this.catalog,
                t,
                rpc: runtime.rpc,
                owned,
                liveLevels: this.liveLevels(runtime, t),
                busy: runtime.active.has(id) || !!this.pending(id).length,
              },
              managementTarget(action),
            );
            runtime.touched = Date.now();
            const result = await manageThread(runtime.rpc, t, snapshot, request, () => {
              this.authorizeExecution();
              this.assertWritable(projectId);
              const latest = this.actionThread(id, projectId);
              if (
                original.codexThreadId !== t.codexThreadId ||
                latest.codexThreadId !== t.codexThreadId ||
                latest.workingDirectory !== t.workingDirectory ||
                latest.activitySource !== t.activitySource ||
                latest.status !== t.status ||
                latest.activeTurnId !== t.activeTurnId ||
                this.project(projectId).machineId !== machineId ||
                this.pending(id).length ||
                runtime.loaded.has(id) !== owned ||
                (action.kind === "turnEffort"
                  ? !runtime.active.has(id) ||
                    !owned ||
                    latest.settings?.model !== t.settings?.model ||
                    runtime.rpc.closed
                  : action.kind !== "terminate" && runtime.active.has(id))
              )
                throw new HubError(
                  409,
                  "THREAD_CONTEXT_CHANGED",
                  "Изменилось состояние чата. Обнови раздел.",
                );
              submitted = true;
            });
            this.catalog.updateSection(t, machineId, result);
            return result;
          }),
        );
      } finally {
        this.managingMachines.delete(machineId);
      }
    } catch (error) {
      throw submitted ? error : new NotSubmittedError(error);
    }
  }
  async actions(id: string, projectId: string): Promise<ThreadActions> {
    const t = this.actionThread(id, projectId);
    await this.verifyThreadRoot(t);
    const r = await this.runtime(projectId);
    r.touched = Date.now();
    const state = await readActions(
      this.catalog,
      t,
      r.rpc,
      r.loaded.has(id),
      r.active.has(id) || !!this.pending(id).length,
    );
    this.authorizeExecution();
    return state;
  }
  async actOnThread(id: string, request: ThreadActionRequest): Promise<ThreadActionResult> {
    const { projectId, action } = request;
    let submitted = false;
    try {
      const initial = this.actionThread(id, projectId);
      return await this.withThreadWrite(id, () =>
        this.locked(projectId, async () => {
          const machineId = this.project(projectId).machineId;
          if (!(await this.owns(id))) await this.externalActivity.refresh(machineId);
          const t = this.actionThread(id, projectId);
          await this.verifyThreadRoot(t);
          const r = await this.runtime(projectId);
          const owned = r.loaded.has(id);
          const snapshot = await readActions(
            this.catalog,
            t,
            r.rpc,
            owned,
            r.active.has(id) || !!this.pending(id).length,
          );
          assertAction(request, snapshot);
          const check = () => {
            this.authorizeExecution();
            this.assertWritable(projectId);
            const now = this.actionThread(id, projectId);
            if (
              initial.codexThreadId !== t.codexThreadId ||
              now.codexThreadId !== t.codexThreadId ||
              now.workingDirectory !== t.workingDirectory ||
              now.status !== t.status ||
              now.activeTurnId !== t.activeTurnId ||
              now.activitySource !== t.activitySource ||
              now.settings?.access !== t.settings?.access ||
              this.project(projectId).machineId !== machineId ||
              (action.kind !== "pauseGoal" && (r.active.has(id) || this.pending(id).length))
            )
              throw new HubError(
                409,
                "THREAD_CONTEXT_CHANGED",
                "Чат изменился. Проверь его состояние.",
              );
          };
          check();
          // A paused goal can be edited, cleared or paused on disk. Acquiring a writer
          // could restart an active goal. Only an explicit launch needs a live thread.
          const starts =
            action.kind === "compact" || action.kind === "review" || action.kind === "startGoal";
          if (starts && !owned) {
            await requireAccess(r.rpc, snapshot.cwd, t.settings?.access);
            check();
            const result = await r.rpc.request("thread/resume", {
              threadId: t.codexThreadId,
              cwd: snapshot.cwd,
              excludeTurns: true,
              ...threadAccess(t.settings?.access),
            });
            const { status } = verifyNativeThread(this.catalog, t, result.thread);
            if (status !== "idle")
              throw new HubError(409, "THREAD_IN_USE", "В этом чате уже идёт работа.");
            r.loaded.add(id);
            const current = await readActions(this.catalog, t, r.rpc, true, r.active.has(id));
            assertAction(request, current);
          }
          check();
          r.touched = Date.now();
          if (starts) {
            this.catalog.invalidate(id);
            r.active.add(id);
            this.store.db.prepare("UPDATE threads SET activitySource='hub' WHERE id=?").run(id);
            this.store.setStatus(id, "starting");
            this.emitEvent(id, "session.state", { status: "starting", action: action.kind });
          }
          const revert = () => {
            if (!starts || this.store.thread(id).status !== "starting") return;
            r.active.delete(id);
            this.store.db
              .prepare("UPDATE threads SET activitySource=? WHERE id=?")
              .run(t.activitySource || "hub", id);
            this.store.setStatus(id, t.status);
            this.emitEvent(id, "session.state", { status: t.status });
          };
          submitted = true;
          try {
            const result = await submitAction(r.rpc, t.codexThreadId, request, snapshot);
            if (result.turnId && this.store.thread(id).status === "starting") {
              this.store.setStatus(id, "running", result.turnId);
              this.emitEvent(id, "turn.started", { id: result.turnId }, result.turnId);
            }
            if (action.kind === "startGoal" && result.goal?.status !== "active") revert();
            return result;
          } catch (error) {
            if (
              error instanceof HubError &&
              [
                "CODEX_METHOD_UNSUPPORTED",
                "THREAD_NOT_LOADED",
                "THREAD_ARCHIVED",
                "THREAD_IN_USE",
                "CODEX_RPC_ERROR",
              ].includes(error.code)
            ) {
              revert();
            } else if (starts && this.store.thread(id).status === "starting") {
              r.active.delete(id);
              this.store.setStatus(id, "unknown");
              this.emitEvent(id, "session.state", {
                status: "unknown",
                message: "Codex не подтвердил запуск. Проверь диалог перед повтором.",
              });
            }
            throw error;
          }
        }),
      );
    } catch (error) {
      throw submitted ? error : new NotSubmittedError(error);
    }
  }
  async findProjectFiles(projectId: string, query: string, check: () => void) {
    const runtime = await this.runtime(projectId);
    check();
    runtime.touched = Date.now();
    const root = this.project(projectId).workingDirectory;
    const result = await runtime.rpc.request("fuzzyFileSearch", { roots: [root], query });
    check();
    return result.files;
  }
  async observeDirectory(projectId: string, options: Parameters<typeof watchDirectory>[1]) {
    options.signal.throwIfAborted();
    options.check();
    const r = await this.runtime(projectId);
    r.touched = Date.now();
    return watchDirectory(r.rpc, options);
  }
  private async inventorySource(projectId: string, threadId?: string) {
    const thread = threadId ? this.thread(threadId) : undefined;
    if (thread && (thread.projectId !== projectId || thread.historyMode === "saved"))
      throw new HubError(404, "THREAD_NOT_FOUND", "Рабочий диалог не найден в этом проекте.");
    const project = this.project(projectId);
    if (this.catalog.isServerArchived(project))
      throw new HubError(409, "PROJECT_ARCHIVED", "Проект находится в архиве.");
    const cwd = thread?.workingDirectory || project.workingDirectory;
    if (thread) await this.verifyThreadRoot(thread);
    const r = await this.runtime(projectId);
    r.touched = Date.now();
    return { r, thread, cwd };
  }
  async catalogPreview(
    projectId: string,
    threadId: string | undefined,
    lookup: import("@codex-web/shared").CatalogLookup,
  ) {
    const { r, thread, cwd } = await this.inventorySource(projectId, threadId);
    const preview = await previewCatalog(
      (method, params) => r.rpc.request(method, params),
      cwd,
      thread?.codexThreadId,
      lookup,
    );
    this.authorizeExecution();
    return preview;
  }
  async inventory(
    projectId: string,
    refresh = false,
    threadId?: string,
    observe?: (group: InventoryGroup) => void,
  ) {
    const { r, thread, cwd } = await this.inventorySource(projectId, threadId);
    if (refresh) {
      this.authorizeExecution();
      // Reload configured tools through the existing writer. Never restart or resume a thread.
      if (!r.mcpRefresh) {
        r.mcpRefresh = r.rpc.request("config/mcpServer/reload", {}).finally(() => {
          r.mcpRefresh = undefined;
        });
      }
      await r.mcpRefresh;
    }
    const groups = await readNativeInventory(
      (method, params) => r.rpc.request(method, params),
      cwd,
      thread?.codexThreadId,
      (group) => {
        this.authorizeExecution();
        if (thread && group.kind === "mcp" && group.items.length) {
          const recent = this.store.db
            .prepare(
              "SELECT payload,createdAt FROM (SELECT type,payload,createdAt FROM events WHERE threadId=? ORDER BY seq DESC LIMIT 5000) WHERE type='activity.tool' LIMIT 256",
            )
            .all(thread.id);
          const servers = new Map(group.items.map((item) => [item.name, item]));
          for (const row of recent) {
            const call = record(JSON.parse(String(row.payload))),
              item = servers.get(text(call.server, 200));
            const name = inventoryToolName(call.tool);
            if (!item || item.lastUse || !name) continue;
            item.lastUse = {
              name,
              at: String(row.createdAt),
              success: call.status === "failed" ? false : call.status === "completed" ? true : null,
            };
          }
        }
        observe?.(group);
      },
    );
    this.authorizeExecution();
    const unsupportedTools = this.store.db
      .prepare(
        "SELECT json_extract(r.payload,'$.tool') AS name,count(*) AS n,max(r.createdAt) AS lastAt FROM results r JOIN threads t ON t.id=r.threadId WHERE t.projectId=? AND r.type='error' AND r.sourceKey LIKE 'client-tool:%' GROUP BY name ORDER BY n DESC LIMIT 40",
      )
      .all(projectId)
      .flatMap((row) => {
        const name = inventoryToolName(row.name);
        return name ? [{ name, count: Number(row.n), lastAt: String(row.lastAt) }] : [];
      });
    return { groups, unsupportedTools };
  }
  async mentions(id: string, prompt: string, rpc: CodexClient) {
    const thread = this.thread(id);
    return nativeMentions(
      (method, params) => rpc.request(method, params),
      thread.workingDirectory || this.project(thread.projectId).workingDirectory,
      thread.codexThreadId,
      prompt,
    );
  }
  async threadUsage(projectId: string, threadId: string) {
    const thread = this.actionThread(threadId, projectId);
    const project = this.project(projectId);
    const { machineId } = project;
    const cwd = thread.workingDirectory || project.workingDirectory;
    await this.verifyThreadRoot(thread);
    const runtime = await this.runtime(projectId);
    const connection = this.runtimes.get(machineId);
    if (!connection || (await connection) !== runtime || !thread.codexThreadId)
      throw new HubError(409, "MACHINE_CHANGED", "Подключение сменилось.");
    runtime.touched = Date.now();
    const data = await chatUsage(runtime.rpc, thread.codexThreadId);
    this.authorizeExecution();
    const current = this.actionThread(threadId, projectId);
    const latest = this.project(projectId);
    if (
      current.codexThreadId !== thread.codexThreadId ||
      (current.workingDirectory || latest.workingDirectory) !== cwd ||
      latest.machineId !== machineId ||
      this.runtimes.get(machineId) !== connection
    )
      throw new HubError(409, "THREAD_CHANGED", "Открыт другой чат. Обнови данные.");
    return data;
  }
  async statistics(machineId: string, kind: StatisticsKind) {
    const project = this.catalog
      .projects()
      .find((row) => row.machineId === machineId && row.enabled);
    if (!project) throw new HubError(404, "MACHINE_NOT_FOUND", "Компьютер не найден.");
    const runtime = await this.runtime(project.id);
    const connected = this.runtimes.get(machineId);
    if (!connected || (await connected) !== runtime)
      throw new HubError(409, "MACHINE_CHANGED", "Подключение сменилось.");
    runtime.touched = Date.now();
    const data = await codexStatistics(runtime.rpc, machineId, kind);
    this.authorizeExecution();
    if (
      !this.catalog
        .projects()
        .some((row) => row.enabled && row.id === project.id && row.machineId === machineId) ||
      this.runtimes.get(machineId) !== connected
    )
      throw new HubError(
        409,
        "MACHINE_CHANGED",
        "Сменилось подключение к компьютеру. Обнови данные.",
      );
    return data;
  }
  async usageConnection(machineId: string) {
    const project = this.catalog.projects().find((p) => p.machineId === machineId && p.enabled);
    if (!project) throw new HubError(404, "MACHINE_NOT_FOUND", "Компьютер не найден");
    const r = await this.runtime(project.id);
    r.touched = Date.now();
    return {
      read: () => r.rpc.request("account/rateLimits/read", {}),
      account: () => r.rpc.request("account/read", { refreshToken: false }),
      consume: (idempotencyKey: string, creditId?: string) =>
        r.rpc.request("account/rateLimitResetCredit/consume", {
          idempotencyKey,
          ...(creditId !== undefined ? { creditId } : {}),
        }),
    };
  }
  async historySearchClient(projectId: string) {
    const r = await this.runtime(projectId);
    r.touched = Date.now();
    return r.rpc;
  }
  async capabilities(projectId: string): Promise<Capabilities> {
    const r = await this.runtime(projectId);
    r.touched = Date.now();
    if (
      r.capabilities &&
      r.capabilitiesProject === projectId &&
      Date.now() - (r.capabilitiesAt ?? 0) < 300000
    )
      return r.capabilities;
    const models: Capabilities["models"] = [];
    let cursor: unknown;
    for (let page = 0; page < 10; page++) {
      const result = await r.rpc.request("model/list", {
        limit: 100,
        includeHidden: false,
        ...(cursor ? { cursor } : {}),
      });
      for (const raw of Array.isArray(result.data) ? result.data : []) {
        const m = record(raw);
        if (m.hidden === true) continue;
        const efforts = (
          Array.isArray(m.supportedReasoningEfforts) ? m.supportedReasoningEfforts : []
        )
          .map((raw) => record(raw).reasoningEffort)
          .filter(
            (v): v is TurnSettings["effort"] =>
              turnSettingsSchema.shape.effort.safeParse(v).success,
          );
        const id = text(m.model, 200) || text(m.id, 200);
        const fast = Array.isArray(m.serviceTiers)
          ? m.serviceTiers.map(record).find((tier) => tier.id === "priority" || tier.id === "fast")
          : undefined;
        const fastTier = fast
          ? text(fast.id)
          : Array.isArray(m.additionalSpeedTiers) && m.additionalSpeedTiers.includes("fast")
            ? "priority"
            : undefined;
        if (id && efforts.length && !models.some((v) => v.id === id))
          models.push({
            id,
            name: text(m.displayName, 200) || id,
            description: text(m.description, 1000),
            efforts,
            defaultEffort: efforts.includes(m.defaultReasoningEffort as TurnSettings["effort"])
              ? (m.defaultReasoningEffort as TurnSettings["effort"])
              : (efforts[0] ?? "medium"),
            supportsImages: Array.isArray(m.inputModalities) && m.inputModalities.includes("image"),
            ...(Array.isArray(m.inputModalities) && m.inputModalities.includes("audio")
              ? { supportsAudio: true }
              : {}),
            ...(fastTier ? { fastTier } : {}),
          });
      }
      cursor = result.nextCursor;
      if (!cursor) break;
    }
    if (!models.length)
      throw new HubError(503, "MODELS_UNAVAILABLE", "Codex не вернул доступные модели");
    const warnings: string[] = [];
    const optional = async (method: string, params: Record<string, unknown>, label: string) => {
      try {
        return await r.rpc.request(method, params);
      } catch (error) {
        if (!(error instanceof HubError) || error.code !== "CODEX_METHOD_UNSUPPORTED") throw error;
        warnings.push(label + " недоступно в установленном Codex.");
        return {};
      }
    };
    const [presets, configuration] = await Promise.all([
      optional("collaborationMode/list", {}, "Планирование"),
      optional(
        "config/read",
        {
          includeLayers: false,
          cwd: this.project(projectId).workingDirectory,
        },
        "Чтение настроек модели",
      ),
    ]);
    r.nativeModes = Array.isArray(presets.data);
    const modes = (Array.isArray(presets.data) ? presets.data : [])
      .map((raw) => record(raw).mode)
      .filter((v): v is TurnSettings["mode"] => v === "default" || v === "plan");
    if (!modes.includes("default")) modes.unshift("default");
    const config = record(configuration.config),
      model = models.find((m) => m.id === config.model) ?? models[0];
    if (!model) throw new HubError(503, "MODELS_UNAVAILABLE", "Codex не вернул модели");
    const effort = model.efforts.includes(config.model_reasoning_effort as TurnSettings["effort"])
      ? (config.model_reasoning_effort as TurnSettings["effort"])
      : model.defaultEffort;
    const access = await accessCapabilities(r.rpc, this.project(projectId).workingDirectory);
    r.capabilities = {
      accessModes: access.modes,
      accessMessage: access.message,
      serverVersion: r.version,
      warnings,
      models,
      modes: [...new Set(modes)],
      defaults: {
        model: model.id,
        effort,
        mode: "default",
        ...(model.fastTier && config.service_tier === model.fastTier ? { fast: true } : {}),
      },
    };
    r.capabilitiesProject = projectId;
    r.capabilitiesAt = Date.now();
    return r.capabilities;
  }
  private async validateSettings(
    projectId: string,
    value: TurnSettings,
  ): Promise<Capabilities["models"][number]> {
    const caps = await this.capabilities(projectId),
      model = caps.models.find((m) => m.id === value.model);
    if (!model)
      throw new HubError(400, "MODEL_UNAVAILABLE", "Эта модель недоступна. Обнови список моделей");
    if (value.fast && !model.fastTier)
      throw new HubError(
        400,
        "FAST_UNAVAILABLE",
        "Эта модель не поддерживает Fast. Обнови список моделей.",
      );
    if (!model.efforts.includes(value.effort))
      throw new HubError(
        400,
        "EFFORT_UNAVAILABLE",
        "Этот уровень размышления не поддерживается выбранной моделью",
      );
    if (!caps.modes.includes(value.mode))
      throw new HubError(
        400,
        "MODE_UNAVAILABLE",
        "Этот режим не поддерживается установленным Codex",
      );
    await requireAccess(
      (await this.runtime(projectId)).rpc,
      this.project(projectId).workingDirectory,
      value.access,
    );
    return model;
  }
  async setSettings(id: string, value: TurnSettings): Promise<TurnSettings> {
    this.assertWorkThread(id);
    const thread = this.thread(id);
    const changingAccess =
      (this.store.threadSettings(id)?.access ?? "workspace") !== (value.access ?? "workspace");
    if (changingAccess && !(await this.owns(id))) {
      await this.externalActivity.refresh(this.project(thread.projectId).machineId);
      const latest = this.thread(id);
      if (
        latest.activitySource === "external" &&
        ["running", "starting", "waiting_approval"].includes(latest.status)
      )
        throw new HubError(
          409,
          "THREAD_IN_USE",
          "Сменить доступ можно после завершения задачи в другом клиенте.",
        );
    }
    return this.locked(thread.projectId, async () => {
      const model = await this.validateSettings(thread.projectId, value);
      const r = await this.runtime(thread.projectId);
      const previous =
        this.store.threadSettings(id) ?? (await this.capabilities(thread.projectId)).defaults;
      const changingTurn =
        previous.model !== value.model ||
        previous.effort !== value.effort ||
        previous.mode !== value.mode ||
        previous.fast !== value.fast;
      if (r.loaded.has(id) && (changingAccess || changingTurn))
        await r.rpc.request("thread/settings/update", {
          threadId: thread.codexThreadId,
          ...(changingAccess ? turnAccess(value.access) : {}),
          model: value.model,
          effort: value.effort,
          ...(value.fast !== undefined || previous.fast
            ? { serviceTier: value.fast ? model.fastTier : null }
            : {}),
          ...(r.nativeModes
            ? {
                collaborationMode: {
                  mode: value.mode,
                  settings: {
                    model: value.model,
                    reasoning_effort: value.effort,
                    developer_instructions: this.turnInstructions(thread),
                  },
                },
              }
            : {}),
        });
      this.store.setThreadSettings(id, value);
      this.emitEvent(id, "thread.settings", { settings: value });
      return value;
    });
  }

  private async locked<T>(projectId: string, fn: () => Promise<T>): Promise<T> {
    this.assertWritable(projectId);
    if (this.locks.has(projectId))
      throw new HubError(409, "PROJECT_BUSY", "Другая команда для проекта ещё обрабатывается");
    this.locks.add(projectId);
    try {
      return await fn();
    } finally {
      this.locks.delete(projectId);
    }
  }
  async create(
    projectId: string,
    title: string,
    diagnostic = false,
    beforeCommit?: () => void,
    onCreated?: (thread: ThreadRecord) => void,
  ): Promise<ThreadRecord> {
    this.project(projectId);
    return this.locked(projectId, async () => {
      const r = await this.runtime(projectId);
      try {
        beforeCommit?.();
      } catch (error) {
        throw new NotSubmittedError(error);
      }
      const result = await r.rpc.request("thread/start", {
        ...(diagnostic || !this.relayTools.length ? {} : { dynamicTools: this.relayTools }),
        cwd: this.project(projectId).workingDirectory,
        ...(this.project(projectId).sourceId
          ? { projectId: this.project(projectId).sourceId }
          : {}),
        historyMode: "paginated",
        approvalPolicy: diagnostic ? "never" : "on-request",
        sandbox: diagnostic ? "read-only" : "workspace-write",
      });
      const codexId = text(record(result.thread).id);
      if (!codexId)
        throw new HubError(502, "INVALID_THREAD_RESPONSE", "Codex не вернул идентификатор диалога");
      const t = this.store.createThread(projectId, codexId, title);
      if (diagnostic) this.store.db.prepare("UPDATE threads SET diagnostic=1 WHERE id=?").run(t.id);
      onCreated?.(t);
      if (record(result.thread).historyMode)
        this.store.db
          .prepare("UPDATE threads SET historyMode=?,workingDirectory=? WHERE id=?")
          .run(
            text(record(result.thread).historyMode, 40),
            this.project(projectId).workingDirectory,
            t.id,
          );
      r.loaded.add(t.id);
      r.touched = Date.now();
      if (title !== "Новый диалог")
        await r.rpc.request("thread/name/set", { threadId: codexId, name: title }).catch(() => {});
      this.emitEvent(t.id, "thread.created", { title: t.title });
      return t;
    });
  }
  async fork(id: string, attachmentIds: string[] = [], from?: ForkSource): Promise<ThreadRecord> {
    let submitted = false;
    try {
      this.assertWorkThread(id);
      const initial = this.thread(id);
      return await this.withThreadWrite(id, () =>
        this.locked(initial.projectId, async () => {
          const original = this.actionThread(id, from?.projectId ?? initial.projectId);
          const machineId = this.project(original.projectId).machineId;
          await this.verifyThreadRoot(original);
          this.attachments.validateCopy(id, attachmentIds);
          const r = await this.runtime(original.projectId);
          let lastTurnId: unknown;
          if (from) {
            await verifyForkSource(this.catalog, original, r.rpc, from);
            lastTurnId = from.turnId;
          } else {
            const page = await r.rpc.request("thread/turns/list", {
              threadId: original.codexThreadId,
              limit: 2,
              itemsView: "summary",
              sortDirection: "desc",
            });
            const completed = (Array.isArray(page.data) ? page.data.map(record) : []).find((turn) =>
              ["completed", "interrupted", "failed"].includes(text(turn.status)),
            );
            if (!completed?.id)
              throw new HubError(
                409,
                "NO_COMPLETED_HISTORY",
                "Сначала дождись завершения первого ответа в исходном диалоге.",
              );
            lastTurnId = completed.id;
          }
          this.authorizeExecution();
          this.assertWritable(original.projectId);
          const latest = this.actionThread(id, original.projectId);
          if (
            this.project(original.projectId).machineId !== machineId ||
            latest.codexThreadId !== original.codexThreadId ||
            initial.codexThreadId !== original.codexThreadId ||
            latest.workingDirectory !== original.workingDirectory ||
            (from && latest.activeTurnId === from.turnId)
          )
            throw new HubError(
              409,
              "THREAD_CONTEXT_CHANGED",
              "Чат изменился. Проверь выбранный ответ.",
            );
          submitted = true;
          const response = await r.rpc.request("thread/fork", {
            threadId: original.codexThreadId,
            lastTurnId,
            excludeTurns: true,
            deferGoalContinuation: true,
            cwd: original.workingDirectory || this.project(original.projectId).workingDirectory,
            approvalPolicy: "on-request",
            sandbox: "workspace-write",
          });
          const raw = record(response.thread),
            codexId = text(raw.id);
          if (
            !codexId ||
            codexId === original.codexThreadId ||
            this.store.threadByCodex(codexId) ||
            (from &&
              (raw.forkedFromId !== original.codexThreadId ||
                raw.parentThreadId ||
                raw.ephemeral ||
                !text(raw.cwd) ||
                this.catalog.pathKey(this.catalog.machine(machineId), text(raw.cwd)) !==
                  this.catalog.pathKey(
                    this.catalog.machine(machineId),
                    original.workingDirectory || this.project(original.projectId).workingDirectory,
                  )))
          )
            throw new HubError(
              502,
              "INVALID_THREAD_RESPONSE",
              "Codex не подтвердил создание копии",
            );
          const created = this.store.createThread(
            original.projectId,
            codexId,
            original.title.slice(0, 100) + (from ? " · ветка" : " · копия"),
          );
          this.store.db
            .prepare(
              "UPDATE threads SET workingDirectory=?,historyMode=?,sourceUpdatedAt=? WHERE id=?",
            )
            .run(
              original.workingDirectory || this.project(original.projectId).workingDirectory,
              text(raw.historyMode) || original.historyMode || "paginated",
              Number(raw.updatedAt) || Date.now() / 1000,
              created.id,
            );
          try {
            await this.attachments.copyPending(id, created.id, attachmentIds);
          } catch (error) {
            await r.rpc.request("thread/archive", { threadId: codexId }).catch(() => {});
            this.store.db.prepare("DELETE FROM threads WHERE id=?").run(created.id);
            throw error;
          }
          if (original.settings)
            this.store.setThreadSettings(created.id, { ...original.settings, access: "workspace" });
          if (raw.forkedFromId === original.codexThreadId)
            this.catalog.setForkOrigin(created, machineId, raw.forkedFromId);
          r.loaded.add(created.id);
          r.touched = Date.now();
          await r.rpc
            .request("thread/name/set", { threadId: codexId, name: created.title })
            .catch(() => {});
          this.emitEvent(created.id, "thread.created", {
            title: created.title,
            copiedFrom: original.id,
            ...(from ? { from } : {}),
          });
          return this.store.thread(created.id);
        }),
      );
    } catch (error) {
      throw submitted ? error : new NotSubmittedError(error);
    }
  }
  async resume(id: string, diagnostic = false): Promise<ThreadRecord> {
    if (!diagnostic) return this.inspect(id);
    await this.verifyThreadRoot(this.thread(id));
    const t = this.thread(id);
    if (t.archived) throw new HubError(409, "THREAD_ARCHIVED", "Сначала разархивируй диалог.");
    return this.locked(t.projectId, async () => {
      const r = await this.runtime(t.projectId);
      if (r.loaded.has(id) && t.status !== "unknown") return this.store.thread(id);
      await requireAccess(r.rpc, this.project(t.projectId).workingDirectory, t.settings?.access);
      let result: Record<string, unknown>;
      let recreatedEmpty = false;
      try {
        result = await r.rpc.request("thread/resume", {
          threadId: t.codexThreadId,
          cwd: t.workingDirectory || this.project(t.projectId).workingDirectory,
          excludeTurns: true,
          ...(diagnostic
            ? { sandbox: "read-only", approvalPolicy: "never" }
            : threadAccess(t.settings?.access)),
        });
      } catch (error) {
        const empty =
          !diagnostic &&
          t.origin === "web" &&
          !this.store.db.prepare("SELECT 1 FROM messages WHERE threadId=? LIMIT 1").get(id) &&
          !this.store.db.prepare("SELECT 1 FROM queue_transfers WHERE threadId=? LIMIT 1").get(id);
        if (!(error instanceof HubError && error.code === "THREAD_NOT_PERSISTED" && empty))
          throw error;
        // No native conversation history existed yet. Recreate only the empty placeholder.
        const project = this.project(t.projectId);
        result = await r.rpc.request("thread/start", {
          ...(this.relayTools.length ? { dynamicTools: this.relayTools } : {}),
          cwd: t.workingDirectory || project.workingDirectory,
          ...(project.sourceId ? { projectId: project.sourceId } : {}),
          historyMode: "paginated",
          ...threadAccess(t.settings?.access),
        });
        const nativeId = text(record(result.thread).id);
        if (!nativeId)
          throw new HubError(502, "INVALID_CODEX_RESPONSE", "Codex не подтвердил пустой диалог.");
        const previousId = t.codexThreadId,
          meta = this.catalog.library.get("thread", previousId);
        this.store.db.prepare("UPDATE threads SET codexThreadId=? WHERE id=?").run(nativeId, id);
        t.codexThreadId = nativeId;
        if (meta) {
          this.catalog.library.save("thread", nativeId, { ...meta, id: nativeId, localId: id });
          this.store.db
            .prepare("DELETE FROM library_entities WHERE client='codex' AND kind='thread' AND id=?")
            .run(previousId);
        }
        await r.rpc.request("thread/name/set", { threadId: nativeId, name: t.title });
        result = { ...result, thread: { ...record(result.thread), turns: [] } };
        recreatedEmpty = true;
      }
      const resumedTurns = record(result.thread).turns;
      const turns =
        (recreatedEmpty
          ? []
          : Array.isArray(resumedTurns) && resumedTurns.length
            ? resumedTurns
            : undefined) ??
        (
          await r.rpc.request("thread/turns/list", {
            threadId: t.codexThreadId,
            limit: 1,
            itemsView: "summary",
            sortDirection: "desc",
          })
        ).data;
      if (!Array.isArray(turns))
        throw new HubError(502, "INVALID_CODEX_RESPONSE", "Codex не подтвердил состояние диалога.");
      const last = record(turns.at(-1));
      const status = text(last.status);
      if (t.status === "unknown" && last.id) {
        const latestUser = this.store.history(id).messages.findLast((m) => m.role === "user");
        const items = Array.isArray(last.items) ? last.items.map(record) : [];
        const codexUser = items.find((item) => item.type === "userMessage");
        const firstText = Array.isArray(codexUser?.content)
          ? record(codexUser.content.find((v) => record(v).type === "text")).text
          : undefined;
        const matches =
          t.activeTurnId === last.id ||
          (latestUser &&
            (diagnostic
              ? latestUser.id === (codexUser?.clientId ?? codexUser?.id)
              : latestUser.text === firstText));
        if (diagnostic && !matches) return this.store.thread(id);
        if (matches) {
          if (latestUser && !latestUser.turnId)
            this.emitEvent(id, "turn.started", { id: last.id }, text(last.id));
          for (const item of items)
            if (item.type === "agentMessage" || item.type === "plan") {
              const existing = this.store.db
                .prepare("SELECT text,phase FROM messages WHERE threadId=? AND id=?")
                .get(id, text(item.id));
              const phase = item.type === "plan" ? "plan" : text(item.phase);
              if (existing?.text !== publicText(item.text) || existing?.phase !== phase)
                this.emitEvent(
                  id,
                  "assistant.completed",
                  {
                    id: text(item.id),
                    text: publicText(item.text),
                    phase,
                    questions: item.questions,
                  },
                  text(last.id),
                );
            }
        }
      }
      if (diagnostic && t.status === "unknown" && !last.id) return this.store.thread(id);
      if (status === "inProgress") {
        r.active.add(id);
        this.store.setStatus(id, "running", text(last.id) || null);
      } else if (last.id && !["completed", "interrupted", "failed"].includes(status)) {
        this.store.setStatus(id, "unknown", text(last.id));
      } else if (t.status === "unknown") {
        r.active.delete(id);
        // Resume restores conversation history; it is not proof that an unacknowledged command ran.
        this.store.setStatus(id, "idle");
        this.emitEvent(id, "session.state", {
          status: "idle",
          message:
            "Связь восстановлена. Неподтверждённая команда не отправлялась повторно; проверь последний результат.",
        });
      }
      r.loaded.add(id);
      this.store.db.prepare("UPDATE threads SET activitySource='hub' WHERE id=?").run(id);
      r.touched = Date.now();
      return this.store.thread(id);
    });
  }
  async startTurn(
    id: string,
    prompt: string,
    settings?: TurnSettings,
    attachmentIds: string[] = [],
    clientMessageId?: string,
    diagnostic = false,
    internal?: {
      instructions?: string;
      beforeCommit?: () => void;
      beforeSubmit?: (rpc: CodexClient) => Promise<void>;
      outputSchema?: Record<string, unknown>;
      maintenance?: "bridge-diagnosis" | "bridge-repair";
    },
  ): Promise<Record<string, unknown>> {
    let committing = false;
    try {
      const manualDoctor = !diagnostic && doctorThread(this.store, id);
      const maintenance =
        manualDoctor || (diagnostic && !!internal?.maintenance && doctorThread(this.store, id));
      const repair = maintenance && internal?.maintenance === "bridge-repair";
      if (
        internal?.maintenance &&
        (!maintenance || (repair && !doctorThread(this.store, id, true)))
      )
        throw new HubError(409, "DOCTOR_CHANGED", "Режим Doctor изменился до отправки.");
      const readOnly = diagnostic && !repair;
      if (!diagnostic) this.assertWorkThread(id);
      let t = this.thread(id);
      await this.verifyThreadRoot(t);
      this.assertWritable(t.projectId);
      if (!(await this.owns(id)))
        await this.externalActivity.refresh(this.project(t.projectId).machineId);
      t = this.thread(id);
      if (t.activitySource === "external" && ["running", "waiting_approval"].includes(t.status))
        throw new HubError(
          409,
          "THREAD_IN_USE",
          "Codex работает в другом клиенте. Можно добавить сообщение в очередь; оно продолжит работу после текущего ответа.",
        );
      return await this.locked(t.projectId, async () => {
        const r = await this.runtime(t.projectId);
        if (
          r.active.has(id) ||
          ["unknown", "starting", "running", "waiting_approval"].includes(
            this.store.thread(id).status,
          )
        )
          throw new HubError(
            409,
            "PROJECT_BUSY",
            "Сначала дождись завершения работы в этом диалоге или восстанови его",
          );
        const selection =
          settings ??
          this.store.threadSettings(id) ??
          (await this.capabilities(t.projectId)).defaults;
        const model = await this.validateSettings(t.projectId, selection);
        // The Hub is the primary writer. Keep its loaded conversation between turns;
        // releasing and reacquiring it here lets another App Server steal the writer.
        if (
          !diagnostic &&
          !r.loaded.has(id) &&
          t.origin !== "desktop" &&
          !t.sourceUpdatedAt &&
          !this.store.db.prepare("SELECT 1 FROM messages WHERE threadId=? LIMIT 1").get(id)
        ) {
          // An unsent draft may disappear with its App Server. Recreate only that empty draft.
          const fresh = await r.rpc.request("thread/start", {
            ...(diagnostic || !this.relayTools.length ? {} : { dynamicTools: this.relayTools }),
            cwd: t.workingDirectory || this.project(t.projectId).workingDirectory,
            ...(this.project(t.projectId).sourceId
              ? { projectId: this.project(t.projectId).sourceId }
              : {}),
            historyMode: "paginated",
            ...(readOnly
              ? { sandbox: "read-only", approvalPolicy: "never" }
              : threadAccess(selection.access)),
          });
          const sourceId = text(record(fresh.thread).id);
          if (!sourceId)
            throw new HubError(502, "INVALID_THREAD_RESPONSE", "Codex не создал диалог");
          this.store.db.prepare("UPDATE threads SET codexThreadId=? WHERE id=?").run(sourceId, id);
          t.codexThreadId = sourceId;
          r.loaded.add(id);
        }
        if (!r.loaded.has(id)) {
          await r.rpc.request("thread/resume", {
            threadId: t.codexThreadId,
            cwd: t.workingDirectory || this.project(t.projectId).workingDirectory,
            excludeTurns: true,
            ...(readOnly
              ? { sandbox: "read-only", approvalPolicy: "never" }
              : threadAccess(selection.access)),
          });
          r.loaded.add(id);
        }
        await internal?.beforeSubmit?.(r.rpc);
        const mentions = diagnostic ? [] : await this.mentions(id, prompt, r.rpc);
        const prepared = await this.attachments.prepare(
          { ...this.config, projects: this.catalog.projects() },
          id,
          attachmentIds,
          model.supportsImages,
          model.supportsAudio,
        );
        try {
          this.assertWritable(t.projectId);
          internal?.beforeCommit?.();
        } catch (error) {
          prepared.release();
          throw error;
        }
        // From the local message commit onward, preserve uncertain outcomes: the caller
        // must never replay a prompt whose native acknowledgement may have been lost.
        committing = true;
        this.catalog.invalidate(id);
        const messageId = clientMessageId ?? randomUUID();
        try {
          this.attachments.bind(id, messageId, prepared.files);
        } catch (error) {
          prepared.release();
          throw error;
        }
        if (!diagnostic) {
          this.store.setThreadSettings(id, selection);
          this.emitEvent(id, "thread.settings", { settings: selection });
        }
        r.active.add(id);
        r.touched = Date.now();
        this.store.db.prepare("UPDATE threads SET activitySource='hub' WHERE id=?").run(id);
        this.store.setStatus(id, "starting");
        this.emitEvent(id, "session.state", { status: "starting" });
        this.emitEvent(id, "user.message", {
          id: messageId,
          text: prompt,
          attachments: prepared.files.map((file) => ({ ...file, messageId })),
          settings: selection,
        });
        if (t.title === "Новый диалог")
          this.store.db
            .prepare("UPDATE threads SET title=? WHERE id=?")
            .run(
              (prompt.trim() || prepared.files[0]?.name || "Вложения")
                .replace(/\s+/g, " ")
                .slice(0, 60),
              id,
            );
        try {
          const response = await r.rpc.request("turn/start", {
            threadId: t.codexThreadId,
            input: [
              ...(prompt ? [{ type: "text", text: prompt }] : []),
              ...mentions,
              ...prepared.input,
            ],
            clientUserMessageId: messageId,
            ...(!readOnly ? { additionalContext: clientToolContext } : {}),
            ...(internal?.outputSchema ? { outputSchema: internal.outputSchema } : {}),
            ...(readOnly
              ? { sandboxPolicy: { type: "readOnly" }, approvalPolicy: "never" }
              : turnAccess(selection.access)),
            model: selection.model,
            effort: selection.effort,
            ...(selection.fast !== undefined
              ? { serviceTier: selection.fast ? model.fastTier : null }
              : {}),
            ...(r.nativeModes
              ? {
                  collaborationMode: {
                    mode: selection.mode,
                    settings: {
                      model: selection.model,
                      reasoning_effort: selection.effort,
                      developer_instructions: diagnostic
                        ? (internal?.instructions ??
                          "Read-only diagnosis. Never edit files, execute project code, change services, credentials, browser state or send external messages. Report findings only.")
                        : this.turnInstructions(t),
                    },
                  },
                }
              : {}),
          });
          const turnId = text(record(response.turn).id);
          if (!turnId)
            throw new HubError(
              502,
              "INVALID_TURN_RESPONSE",
              "Codex не подтвердил идентификатор хода",
            );
          if (this.store.thread(id).status === "starting")
            this.store.setStatus(id, "running", turnId);
          return { turnId, status: this.store.thread(id).status };
        } catch (error) {
          this.store.setStatus(id, "unknown");
          this.emitEvent(id, "session.state", {
            status: "unknown",
            message: "Codex не подтвердил запуск. Проверь диалог перед повтором.",
          });
          throw error;
        } finally {
          prepared.release();
        }
      });
    } catch (error) {
      // Ownership, validation, resume and attachment preparation can reject before
      // any user message is submitted. Keep the same send key usable after handoff.
      throw committing ? error : new NotSubmittedError(error);
    }
  }
  async interrupt(id: string): Promise<Record<string, unknown>> {
    const t = this.thread(id);
    const r = await this.runtime(t.projectId);
    if (!t.activeTurnId)
      throw new HubError(409, "NO_ACTIVE_TURN", "Нет подтверждённого активного хода");
    await r.rpc.request("turn/interrupt", { threadId: t.codexThreadId, turnId: t.activeTurnId });
    return { requested: true }; // Completion is established by turn/completed.
  }
  async approve(id: string, decision: "accept" | "decline"): Promise<Record<string, unknown>> {
    const a = this.approvals.get(id);
    if (!a || a.rpc.closed)
      throw new HubError(409, "APPROVAL_EXPIRED", "Запрос подтверждения уже недействителен");
    this.thread(a.threadId);
    if (
      this.store.thread(a.threadId).diagnostic &&
      !doctorThread(this.store, a.threadId, true) &&
      decision === "accept"
    )
      decision = "decline";
    if (a.kind === "question" || a.kind === "elicitation")
      throw new HubError(400, "ANSWER_REQUIRED", "Нужен ответ на запрос");
    this.approvals.delete(id);
    this.store.setStatus(a.threadId, "running", a.turnId);
    this.emitEvent(a.threadId, "approval.resolved", { id, decision }, a.turnId);
    a.rpc.respond(
      a.requestId,
      a.kind === "permissions"
        ? { permissions: decision === "accept" ? (a.permissions ?? {}) : {}, scope: "turn" }
        : { decision },
    );
    return { resolved: true };
  }
  async answer(id: string, answers: Record<string, string[]>): Promise<Record<string, unknown>> {
    const a = this.approvals.get(id);
    if (!a || a.rpc.closed || a.kind !== "question")
      throw new HubError(409, "APPROVAL_EXPIRED", "Вопрос больше не актуален");
    const formatted: Record<string, unknown> = {};
    for (const question of a.questions ?? []) {
      const key = String(question.id),
        values = answers[key];
      if (!values?.length) throw new HubError(400, "ANSWER_REQUIRED", "Ответь на каждый вопрос");
      formatted[key] = { answers: values };
    }
    this.approvals.delete(id);
    this.store.setStatus(a.threadId, "running", a.turnId);
    this.emitEvent(a.threadId, "approval.resolved", { id, decision: "answered" }, a.turnId);
    a.rpc.respond(a.requestId, { answers: formatted });
    return { resolved: true };
  }
  elicitationUrl(id: string): string {
    const a = this.approvals.get(id);
    if (!a || a.rpc.closed || !a.elicitationUrl)
      throw new HubError(409, "APPROVAL_EXPIRED", "Запрос больше не актуален");
    this.thread(a.threadId);
    this.assertWorkThread(a.threadId);
    return a.elicitationUrl;
  }
  async elicit(
    id: string,
    action: "accept" | "decline" | "cancel",
    content?: unknown,
  ): Promise<Record<string, unknown>> {
    const a = this.approvals.get(id);
    if (!a || a.rpc.closed || !a.elicitation)
      throw new NotSubmittedError(
        new HubError(409, "APPROVAL_EXPIRED", "Запрос больше не актуален"),
      );
    let response: ReturnType<typeof elicitationResponse>;
    try {
      this.thread(a.threadId);
      if (
        this.store.thread(a.threadId).diagnostic &&
        !doctorThread(this.store, a.threadId, true) &&
        action === "accept"
      )
        action = "decline";
      response = elicitationResponse(a.elicitation, action, content);
    } catch (e) {
      throw new NotSubmittedError(e);
    }
    a.rpc.respond(a.requestId, response);
    this.approvals.delete(id);
    this.store.setStatus(
      a.threadId,
      this.pending(a.threadId).length ? "waiting_approval" : "running",
      a.turnId,
    );
    this.emitEvent(a.threadId, "approval.resolved", { id, decision: action }, a.turnId);
    return { resolved: true };
  }
  private toolProblem(
    t: ThreadRecord,
    request: ServerRequest,
    title: string,
    message: string,
  ): void {
    const turnId = text(request.params.turnId) || t.activeTurnId;
    const tool = text(request.params.tool, 100).replace(/[^a-zA-Z0-9_./-]/g, "");
    const id = this.store.result(
      t.id,
      turnId,
      "client-tool:" + (turnId || "idle") + ":" + tool,
      "error",
      title,
      {
        message,
        tool,
      },
    );
    if (id) this.emitEvent(t.id, "result.created", { id, type: "error" }, turnId);
  }
  private async request(r: Runtime, request: ServerRequest): Promise<void> {
    this.authorizeExecution();
    if ([...this.approvals.values()].some((a) => a.rpc === r.rpc && a.requestId === request.id))
      return;
    const t = this.store.threadByCodex(text(request.params.threadId));
    if (request.method === "item/tool/call" && t) {
      const relayResponse = await this.relayTool?.(t, request);
      if (relayResponse) {
        if (!r.rpc.closed) r.rpc.respond(request.id, relayResponse);
        return;
      }
      const p = this.project(t.projectId);
      const machine = this.config.machines.find((m) => m.id === p.machineId)!;
      const response = await workspaceTool(request.params, machine, async (m) => {
        let cursor: string | undefined;
        for (let page = 0; page < 5; page++) {
          const features = await r.rpc.request("experimentalFeature/list", {
            limit: 100,
            ...(cursor ? { cursor } : {}),
          });
          const feature = (Array.isArray(features.data) ? features.data : [])
            .map(record)
            .find((f) => f.name === "workspace_dependencies");
          if (feature) {
            if (feature.enabled !== true) throw new Error("WORKSPACE_DEPENDENCIES_DISABLED");
            return readWorkspaceDependencies(m);
          }
          cursor = text(features.nextCursor);
          if (!cursor) break;
        }
        throw new Error("WORKSPACE_DEPENDENCIES_UNAVAILABLE");
      });
      if (r.rpc.closed) return;
      if (response) {
        r.rpc.respond(request.id, response);
        if (!response.success)
          this.toolProblem(
            t,
            request,
            "Окружение документов недоступно",
            "Проверь установленное окружение и настройку зависимостей Codex. Обычные инструменты проекта остаются доступны.",
          );
      } else {
        const tool = text(request.params.tool, 100).replace(/[^a-zA-Z0-9_./-]/g, "");
        r.rpc.respond(request.id, {
          success: false,
          contentItems: [
            {
              type: "inputText",
              text: `This web host does not implement the desktop tool ${tool}. Use the available native project tools; do not retry by reconnecting the conversation.`,
            },
          ],
        });
        this.toolProblem(
          t,
          request,
          "Инструмент клиента недоступен",
          `Настольный инструмент ${tool} пока не подключён к веб-клиенту. Переподключать диалог не нужно.`,
        );
      }
      return;
    }
    const supported = [
      "mcpServer/elicitation/request",
      "item/commandExecution/requestApproval",
      "item/fileChange/requestApproval",
      "item/tool/requestUserInput",
      "item/permissions/requestApproval",
    ];
    if (!t || !supported.includes(request.method)) {
      r.rpc.rejectRequest(request.id);
      if (t)
        this.emitEvent(t.id, "error", {
          code: "UNSUPPORTED_REQUEST",
          message: "Codex запросил действие, которое этот клиент пока не поддерживает.",
        });
      return;
    }
    const a: Approval = {
      id: randomUUID(),
      threadId: t.id,
      turnId: text(request.params.turnId) || t.activeTurnId,
      kind:
        request.method === "mcpServer/elicitation/request"
          ? "elicitation"
          : request.method.includes("commandExecution")
            ? "command"
            : request.method.includes("requestUserInput")
              ? "question"
              : request.method.includes("permissions")
                ? "permissions"
                : "files",
      permissions: request.method.includes("permissions")
        ? record(request.params.permissions)
        : undefined,
      questions: Array.isArray(request.params.questions)
        ? request.params.questions.map((value) => {
            const q = record(value);
            return {
              id: text(q.id, 200),
              header: text(q.header, 200),
              question: text(q.question, 8000),
              isSecret: q.isSecret === true,
              options: Array.isArray(q.options)
                ? q.options.map((value) => {
                    const o = record(value);
                    return { label: text(o.label, 1000), description: text(o.description, 2000) };
                  })
                : [],
            };
          })
        : undefined,
      description:
        text(request.params.command, 4000) ||
        text(request.params.reason, 4000) ||
        "Изменение файлов проекта",
      rpc: r.rpc,
      requestId: request.id,
    };
    if (a.kind === "elicitation") {
      const parsed = parseElicitation(request.params);
      a.elicitation = parsed.form;
      a.elicitationUrl = parsed.url;
      a.description = parsed.form.message;
    }
    this.approvals.set(a.id, a);
    this.store.setStatus(t.id, "waiting_approval", a.turnId);
    this.emitEvent(
      t.id,
      "approval.requested",
      {
        id: a.id,
        kind: a.kind,
        description: a.description,
        questions: a.questions ?? [],
        permissions: a.permissions,
        elicitation: a.elicitation,
      },
      a.turnId,
    );
  }
  private notification(r: Runtime, method: string, p: Record<string, unknown>): void {
    if (method === "account/rateLimits/updated") {
      // Invalidate at machine scope, before resolving a thread. Never publish account payloads.
      if (r.machineId) {
        this.usageRevision.set(r.machineId, (this.usageRevision.get(r.machineId) ?? 0) + 1);
        this.store.changes.emit("navigation");
      }
      return;
    }
    const t = this.store.threadByCodex(text(p.threadId));
    if (!t) return;
    if (r.machineId) {
      const project = this.catalog.projects().find((project) => project.id === t.projectId);
      // A project can leave the catalog before its already-loaded writer completes.
      if (project ? project.machineId !== r.machineId : !r.loaded.has(t.id)) return;
    }
    r.touched = Date.now();
    if (this.nativeWork.observe(t, method, p)) return;
    const turnId = text(p.turnId) || t.activeTurnId;
    if (method === "thread/goal/updated" || method === "thread/goal/cleared") {
      let goal = null;
      if (method === "thread/goal/updated") {
        try {
          goal = nativeGoal(p.goal, t.codexThreadId);
        } catch {
          return;
        }
      }
      this.emitEvent(t.id, "thread.goal", { goal }, turnId);
      return;
    }
    if (
      (method === "item/started" || method === "item/completed") &&
      record(p.item).type === "contextCompaction"
    ) {
      this.emitEvent(t.id, "thread.compaction", { completed: method === "item/completed" }, turnId);
      return;
    }
    if (method === "item/completed" && record(p.item).type === "exitedReviewMode") {
      // The native client also emits an agentMessage containing the same text.
      // Preserve the review receipt without printing a duplicate chat answer.
      this.emitEvent(t.id, "thread.review", { itemId: text(record(p.item).id, 200) }, turnId);
      return;
    }
    if (["turn/plan/updated", "thread/tokenUsage/updated", "turn/diff/updated"].includes(method)) {
      if (turnId)
        this.nativeWork.update(
          t.id,
          turnId,
          method === "turn/plan/updated"
            ? "plan"
            : method === "turn/diff/updated"
              ? "diff"
              : "usage",
          p,
        );
    } else if (method === "item/commandExecution/outputDelta") {
      if (turnId && typeof p.delta === "string")
        this.nativeWork.command(t.id, turnId, text(p.itemId, 200), {}, p.delta);
    } else if (method === "item/reasoning/summaryTextDelta") {
      // Only the native public summary stream is used. Never expose raw reasoning text/content.
      const itemId = text(p.itemId, 200),
        key = t.id + ":" + itemId;
      if (!itemId) return;
      const value = this.summaries.get(key) ?? { text: "", index: p.summaryIndex, emittedAt: 0 };
      value.text = (
        value.text +
        (value.index !== p.summaryIndex ? "\n\n" : "") +
        text(p.delta, 8000)
      ).slice(0, 8000);
      value.index = p.summaryIndex;
      this.summaries.set(key, value);
      if (this.summaries.size > 32) this.summaries.delete(this.summaries.keys().next().value!);
      if (Date.now() - value.emittedAt >= 500) {
        value.emittedAt = Date.now();
        this.emitEvent(t.id, "activity.summary", { itemId, text: value.text }, turnId);
      }
    } else if (method === "thread/settings/updated" && r.loaded.has(t.id)) {
      const settings = this.store.threadSettings(t.id),
        native = record(p.threadSettings),
        sandbox = record(native.sandboxPolicy);
      const access =
        sandbox.type === "dangerFullAccess" && native.approvalPolicy === "never"
          ? "full"
          : sandbox.type === "workspaceWrite" && native.approvalPolicy === "on-request"
            ? "workspace"
            : undefined;
      if (settings && access && (settings.access ?? "workspace") !== access) {
        this.store.setThreadSettings(t.id, { ...settings, access });
        this.emitEvent(t.id, "thread.settings", { settings: { ...settings, access } });
      }
    } else if (method === "serverRequest/resolved") {
      for (const [key, a] of this.approvals)
        if (a.rpc === r.rpc && a.requestId === p.requestId) {
          this.approvals.delete(key);
          if (this.store.thread(t.id).status === "waiting_approval" && !this.pending(t.id).length)
            this.store.setStatus(t.id, "running", turnId);
          this.emitEvent(t.id, "approval.resolved", { id: key, decision: "resolved" }, turnId);
        }
    } else if (method === "turn/started") {
      const id = text(record(p.turn).id);
      r.active.add(t.id);
      this.store.db.prepare("UPDATE threads SET activitySource='hub' WHERE id=?").run(t.id);
      this.store.setStatus(t.id, "running", id);
      this.emitEvent(t.id, "turn.started", { id }, id);
    } else if (method === "turn/completed") {
      const turn = record(p.turn),
        id = text(turn.id),
        status = text(turn.status);
      this.linuxChecks.delete(t.id + ":" + id);
      r.active.delete(t.id);
      this.nativeWork.finish(t.id, id);
      for (const key of this.summaries.keys())
        if (key.startsWith(t.id + ":")) this.summaries.delete(key);
      this.catalog.invalidate(t.id);
      for (const [key, a] of this.approvals) if (a.threadId === t.id) this.approvals.delete(key);
      this.store.setStatus(
        t.id,
        ["completed", "interrupted", "failed"].includes(status) ? status : "unknown",
      );
      this.emitEvent(
        t.id,
        "turn.completed",
        { id, status, error: turn.error ? text(record(turn.error).message, 2000) : null },
        id,
      );
    } else if (method === "thread/queue/changed") {
      this.emitEvent(t.id, "queue.changed", {});
    } else if (
      (method === "item/started" || method === "item/completed") &&
      record(p.item).type === "userMessage"
    ) {
      const item = record(p.item),
        content = Array.isArray(item.content) ? item.content.map(record) : [];
      const messageId = text(item.clientId) || text(item.id);
      observeScheduleReceipt(this.store.db, messageId, t.codexThreadId, turnId || "");
      this.store.db
        .prepare(
          "DELETE FROM queue_transfers WHERE threadId=? AND ((id=? AND state IN ('enqueue_pending','enqueue_unknown')) OR (state IN ('queued','pending','steered','unknown') AND json_extract(value, '$.clientUserMessageId')=?))",
        )
        .run(t.id, messageId, messageId);
      this.emitEvent(t.id, "queue.changed", {});
      const value = content
        .filter((c) => c.type === "text")
        .map((c) => publicText(c.text))
        .join("\n\n");
      // Normal sends already have an optimistic user event. Queued/steered messages arrive here.
      const existing = this.store.db
        .prepare(
          "SELECT id FROM messages WHERE threadId=? AND (id=? OR (turnId=? AND role='user' AND text=?)) LIMIT 1",
        )
        .get(t.id, messageId, turnId, value);
      if (existing && item.clientId === messageId && turnId)
        this.store.db
          .prepare(
            "UPDATE messages SET turnId=? WHERE threadId=? AND id=? AND role='user' AND text=? AND turnId IS NULL",
          )
          .run(turnId, t.id, messageId, value);
      if (!existing) {
        const files = this.store.db
          .prepare("SELECT * FROM attachments WHERE threadId=? AND messageId=?")
          .all(t.id, messageId)
          .map((v) => this.store.attachmentPublic(v));
        this.emitEvent(
          t.id,
          "user.message",
          {
            id: messageId,
            text: files.length ? publicText(content[0]?.text) : value,
            attachments: files,
          },
          turnId,
        );
      }
    } else if (method === "item/started") {
      const kind = text(record(p.item).type);
      if (kind === "commandExecution" && turnId)
        this.nativeWork.command(t.id, turnId, text(record(p.item).id, 200), record(p.item));
      const labels: Record<string, string> = {
        reasoning: "Обдумывает задачу",
        commandExecution: "Выполняет команду",
        fileChange: "Изменяет файлы",
        webSearch: "Ищет информацию",
        mcpToolCall: "Работает с инструментом",
        dynamicToolCall: "Работает с инструментом",
        agentMessage: "Пишет ответ",
        plan: "Составляет план",
      };
      this.emitEvent(
        t.id,
        "turn.progress",
        {
          label: labels[kind] ?? "Работает над задачей",
          itemId: text(record(p.item).id, 200),
          ...(kind === "commandExecution" ? { command: text(record(p.item).command, 4000) } : {}),
          ...(kind === "mcpToolCall"
            ? {
                detail: [text(record(p.item).server, 200), text(record(p.item).tool, 200)]
                  .filter(Boolean)
                  .join(" · "),
              }
            : {}),
        },
        turnId,
      );
    } else if (method === "item/agentMessage/delta" || method === "item/plan/delta") {
      this.emitEvent(
        t.id,
        "assistant.delta",
        {
          id: text(p.itemId),
          text: publicText(p.delta),
          ...(method === "item/plan/delta" ? { phase: "plan" } : {}),
        },
        turnId,
      );
    } else if (method === "item/completed") {
      const item = record(p.item),
        id = text(item.id),
        type = text(item.type);
      this.catalog.artifacts.observe(t, turnId, item);
      for (const linkId of this.catalog.observeLinks(t, turnId, item))
        this.emitEvent(t.id, "result.created", { id: linkId, type: "link" }, turnId);
      for (const imageId of this.catalog.observeImages(t, turnId, item))
        this.emitEvent(t.id, "result.created", { id: imageId, type: "image" }, turnId);
      const imageMessage = this.catalog.imageMessage(t, turnId, item);
      if (imageMessage)
        this.emitEvent(
          t.id,
          "assistant.completed",
          {
            id: imageMessage.id,
            text: "",
            phase: "commentary",
            images: imageMessage.images,
          },
          turnId,
        );
      for (const previewId of this.catalog.previews.observe(t, turnId, item))
        this.emitEvent(t.id, "result.created", { id: previewId, type: "preview" }, turnId);
      if (type === "reasoning") {
        const summary = Array.isArray(item.summary)
          ? item.summary
              .filter((v) => typeof v === "string")
              .join("\n\n")
              .slice(0, 8000)
          : "";
        if (summary)
          this.emitEvent(t.id, "activity.summary", { itemId: id, text: summary }, turnId);
        this.summaries.delete(t.id + ":" + id);
      } else if (type === "agentMessage" || type === "plan") {
        this.emitEvent(
          t.id,
          "assistant.completed",
          {
            id,
            text: publicText(item.text),
            phase: type === "plan" ? "plan" : text(item.phase),
            questions: item.questions,
          },
          turnId,
        );
        if (type === "plan") {
          const resultId = this.store.result(t.id, turnId, id, "plan", "План работы", {
            text: publicText(item.text),
          });
          if (resultId)
            this.emitEvent(t.id, "result.created", { id: resultId, type: "plan" }, turnId);
        }
      } else if (type === "commandExecution") {
        const command = text(item.command, 4000);
        if (turnId) this.nativeWork.command(t.id, turnId, id, item);
        this.emitEvent(
          t.id,
          "activity.command",
          {
            itemId: id,
            id,
            command,
            status: text(item.status),
            exitCode: item.exitCode,
            output: text(item.aggregatedOutput, 64000),
            ...(turnId
              ? {
                  logUrl: `/api/threads/${encodeURIComponent(t.id)}/commands/${encodeURIComponent(id)}?turnId=${encodeURIComponent(turnId)}`,
                }
              : {}),
          },
          turnId,
        );
        if (
          typeof item.exitCode === "number" &&
          /\b(test|build|pytest|tsc|cargo check)\b/i.test(command)
        ) {
          const resultId = this.store.result(
            t.id,
            turnId,
            id,
            "check",
            item.exitCode === 0 ? "Проверка завершена" : "Проверка не прошла",
            { command, exitCode: item.exitCode, classification: "command-pattern" },
          );
          if (resultId)
            this.emitEvent(t.id, "result.created", { id: resultId, type: "check" }, turnId);
        }
      } else if (type === "fileChange") {
        const changes = Array.isArray(item.changes)
          ? item.changes.map((v) => {
              const c = record(v);
              return {
                path: text(c.path, 2048),
                kind: record(c.kind).type ?? c.kind,
                diff: text(c.diff, 100000),
              };
            })
          : [];
        const resultId = this.store.result(t.id, turnId, id, "diff-summary", "Изменения файлов", {
          changes,
          status: text(item.status),
        });
        if (resultId)
          this.emitEvent(t.id, "result.created", { id: resultId, type: "diff-summary" }, turnId);
      } else if (type === "mcpToolCall") {
        this.emitEvent(
          t.id,
          "activity.tool",
          {
            id,
            itemId: id,
            server: text(item.server, 200),
            tool: text(item.tool, 200),
            status:
              item.error || record(item.result).isError === true ? "failed" : text(item.status, 40),
          },
          turnId,
        );
      }
    } else if (method === "model/rerouted") {
      this.emitEvent(
        t.id,
        "session.notice",
        {
          message: `Codex переключил модель на ${text(p.toModel, 200)}`,
          model: text(p.toModel, 200),
        },
        turnId,
      );
    } else if (method === "error") {
      this.emitEvent(
        t.id,
        "error",
        { code: "CODEX_ERROR", message: text(record(p.error).message, 2000) || "Ошибка Codex" },
        turnId,
      );
    }
  }
  // A missed completion does not close a healthy socket. Reconcile the exact
  // turn even when the previous connection still considers it subscribed.
  private async reconcileLinux(r: Runtime, thread: ThreadRecord) {
    const turnId = thread.activeTurnId;
    if (!turnId || thread.historyMode === "saved" || thread.activitySource !== "hub") return;
    const key = thread.id + ":" + turnId;
    const subscribed =
      r.loaded.has(thread.id) && r.active.has(thread.id) && thread.status !== "unknown";
    if (subscribed && Date.now() < (this.linuxChecks.get(key) ?? 0)) return;
    await this.verifyThreadRoot(thread);
    const latest = await r.rpc.request("thread/turns/list", {
      threadId: thread.codexThreadId,
      limit: 1,
      itemsView: "notLoaded",
      sortDirection: "desc",
    });
    const turn = record(Array.isArray(latest.data) ? latest.data[0] : undefined);
    const current = (requireConnection = true) => {
      const live = this.store.thread(thread.id);
      return (
        (!requireConnection || !r.rpc.closed) &&
        live.activeTurnId === turnId &&
        live.codexThreadId === thread.codexThreadId &&
        live.activitySource === "hub" &&
        live.historyMode !== "saved" &&
        !live.archived
      );
    };
    if (!current() || turn.id !== turnId) return;
    if (turn.status === "inProgress") {
      if (subscribed) {
        this.linuxChecks.set(key, Date.now() + 60000);
        return;
      }
      // Restore the subscription before reading tool output. A multi-hour turn
      // can exceed the message size or page budget of a history request.
      if (!(await this.linuxLiveTurn(r, thread)) || !current()) return;
      const attached = await r.rpc.request("thread/resume", {
        threadId: thread.codexThreadId,
        excludeTurns: true,
      });
      if (record(attached.thread).id !== thread.codexThreadId || !current()) return;
      const proof = await this.linuxLiveTurn(r, thread);
      if (!current() || !proof) return;
      r.loaded.add(thread.id);
      r.active.add(thread.id);
      const status = this.pending(thread.id).length
        ? "waiting_approval"
        : this.liveLinuxStatus(proof);
      this.store.setStatus(thread.id, status, turnId);
      this.emitEvent(
        thread.id,
        "session.state",
        { status, activeTurnId: turnId, activitySource: "hub" },
        turnId,
      );
      this.linuxChecks.set(key, Date.now() + 60000);
      this.catalog.invalidate(thread.id);
      return;
    }
    if (!["completed", "interrupted", "failed"].includes(text(turn.status))) return;
    // Recover the end first. The history reader fetches older pages on demand.
    // Failure to project an oversized tool item cannot invalidate a known outcome.
    try {
      const tail = await r.rpc.request("thread/items/list", {
        threadId: thread.codexThreadId,
        turnId,
        sortDirection: "desc",
        limit: 20,
      });
      if (current() && Array.isArray(tail.data)) {
        for (const entry of tail.data.slice().reverse()) {
          const item = record(record(entry).item ?? entry);
          if (
            item.type === "agentMessage" &&
            this.store.db
              .prepare(
                "SELECT 1 FROM messages WHERE threadId=? AND turnId=? AND id=? AND text=? AND phase=?",
              )
              .get(thread.id, turnId, text(item.id), publicText(item.text), text(item.phase))
          )
            continue;
          this.notification(r, "item/completed", { threadId: thread.codexThreadId, turnId, item });
        }
      }
    } finally {
      if (current(false)) {
        this.authorizeInspection();
        this.notification(r, "turn/completed", { threadId: thread.codexThreadId, turn });
      }
    }
  }

  /** Reattach exact runtimes and import canonical output; never resubmit work. */
  async recoverPersistent(): Promise<void> {
    if (this.closing || this.recovering) return;
    this.recovering = true;
    try {
      for (const machine of this.config.machines.filter((m) => m.codex.persistent)) {
        if (
          this.store.db
            .prepare(
              "SELECT machineId FROM companion_worker_leases WHERE machineId=? AND state<>'released'",
            )
            .get(machine.id)
        )
          continue;
        const linux = this.persistentLinux(machine.id);
        if (!linux && (this.recoveryAttempts.get(machine.id) ?? 0) >= 3) continue;
        const projects = this.catalog.projects().filter((p) => p.machineId === machine.id);
        const threads = projects
          .flatMap((p) => this.store.threads(p.id))
          .filter(
            (t) => t.activeTurnId && ["unknown", "running", "waiting_approval"].includes(t.status),
          );
        if (
          !threads.length ||
          (!this.persistentLinux(machine.id) &&
            !this.store.db
              .prepare(
                "SELECT 1 FROM codex_runtime_bindings WHERE machineId=? AND instanceId IS NOT NULL",
              )
              .get(machine.id))
        )
          continue;
        try {
          const r = await this.runtime(threads[0]!.projectId);
          for (const thread of threads) {
            if (linux) {
              // Network outages can outlast three polling intervals.
              await this.reconcileLinux(r, thread).catch(() => {});
              continue;
            }
            if (r.loaded.has(thread.id) && thread.status !== "unknown") continue;
            const recoveryKey = thread.id + ":" + thread.activeTurnId;
            if ((this.threadRecoveryAttempts.get(recoveryKey) ?? 0) >= 3) continue;
            this.threadRecoveryAttempts.set(
              recoveryKey,
              (this.threadRecoveryAttempts.get(recoveryKey) ?? 0) + 1,
            );
            try {
              await this.verifyThreadRoot(thread);
              const response = await r.rpc.request("thread/turns/list", {
                threadId: thread.codexThreadId,
                limit: 20,
                itemsView: "notLoaded",
                sortDirection: "desc",
              });
              const turns = Array.isArray(response.data) ? response.data.map(record) : [];
              const exact = turns.find((turn) => turn.id === thread.activeTurnId);
              if (
                !exact ||
                !["inProgress", "completed", "interrupted", "failed"].includes(text(exact.status))
              )
                continue;
              // Existing projection captures exact source-message artifacts and is idempotent.
              await this.catalog.history(thread);
              // Read only this turn, in bounded item pages. Twenty full tool-heavy
              // turns can exceed the transport frame budget and kill old brokers.
              const items: unknown[] = [];
              let cursor: string | undefined;
              for (let page = 0; page < 100; page++) {
                const result = await r.rpc.request("thread/items/list", {
                  threadId: thread.codexThreadId,
                  turnId: exact.id,
                  limit: 20,
                  sortDirection: "asc",
                  ...(cursor ? { cursor } : {}),
                });
                if (!Array.isArray(result.data)) throw new Error("Invalid recovery item page");
                for (const entry of result.data) items.push(record(entry).item ?? entry);
                cursor = text(result.nextCursor) || undefined;
                if (!cursor) break;
              }
              if (cursor) throw new Error("Recovery page budget exhausted");
              for (const item of items)
                if (exact.status !== "inProgress" || record(item).status === "completed")
                  this.notification(r, "item/completed", {
                    threadId: thread.codexThreadId,
                    turnId: exact.id,
                    item,
                  });
              this.threadRecoveryAttempts.delete(recoveryKey);
              if (this.store.thread(thread.id).activeTurnId !== thread.activeTurnId) continue;
              if (exact.status === "inProgress") {
                const proof = await r.rpc.inspectCompanion(() => this.authorizeInspection());
                const live =
                  proof.protocol === 2 &&
                  proof.runtimeId === r.binding?.binding &&
                  proof.instanceId === r.instanceId &&
                  record(proof.turns)[thread.codexThreadId] === exact.id;
                if (!live) {
                  r.loaded.delete(thread.id);
                  this.threadRecoveryAttempts.set(recoveryKey, 3);
                  continue;
                }
                // Canonical history is readable without loading a native writer.
                // Only exact live runtime proof establishes ownership on recovery.
                r.loaded.add(thread.id);
                r.active.add(thread.id);
                this.store.setStatus(
                  thread.id,
                  this.pending(thread.id).length ? "waiting_approval" : "running",
                  text(exact.id),
                );
                this.emitEvent(
                  thread.id,
                  "session.state",
                  { status: this.store.thread(thread.id).status },
                  text(exact.id),
                );
              } else if (this.store.thread(thread.id).activeTurnId === exact.id) {
                this.notification(r, "turn/completed", {
                  threadId: thread.codexThreadId,
                  turn: exact,
                });
              }
            } catch {
              /* One lost/mismatched thread cannot block another runtime. */
            }
          }
          this.recoveryAttempts.delete(machine.id);
        } catch {
          this.recoveryAttempts.set(machine.id, (this.recoveryAttempts.get(machine.id) ?? 0) + 1);
        }
      }
    } finally {
      this.recovering = false;
    }
  }
  async persistentThreadIds(): Promise<Set<string>> {
    const safe = new Set<string>();
    for (const [machineId, promise] of this.runtimes) {
      try {
        this.authorizeInspection();
        const r = await promise;
        if (this.persistentLinux(machineId)) {
          for (const p of this.catalog.projects().filter((p) => p.machineId === machineId))
            for (const t of this.store.threads(p.id)) {
              if (!t.activeTurnId || !["running", "waiting_approval", "unknown"].includes(t.status))
                continue;
              if (await this.linuxLiveTurn(r, t)) safe.add(t.id);
            }
          continue;
        }
        if (!r.binding) continue;
        const info = await r.rpc.inspectCompanion(() => this.authorizeInspection());
        this.authorizeInspection();
        if (
          info.protocol !== 2 ||
          info.runtimeId !== r.binding.binding ||
          info.instanceId !== r.instanceId
        )
          continue;
        const turns = record(info.turns);
        for (const p of this.catalog.projects().filter((p) => p.machineId === machineId))
          for (const t of this.store.threads(p.id))
            if (
              t.activeTurnId &&
              turns[t.codexThreadId] === t.activeTurnId &&
              ["running", "waiting_approval"].includes(t.status)
            )
              safe.add(t.id);
      } catch {
        /* No evidence means the ordinary deployment blocker remains. */
      }
    }
    return safe;
  }
  private async reap(): Promise<void> {
    for (const [id, promise] of this.runtimes) {
      try {
        const r = await promise;
        if (
          !r.active.size &&
          Date.now() - r.touched > this.config.hub.codexIdleTimeoutMinutes * 60000
        ) {
          if (r.binding) {
            await r.rpc.request("companion/close", {});
            this.store.db.prepare("DELETE FROM codex_runtime_bindings WHERE machineId=?").run(id);
          }
          this.runtimes.delete(id);
          r.rpc.close();
        }
      } catch {
        /* Failed startup is handled by the caller. */
      }
    }
  }
  async close(): Promise<void> {
    this.closing = true;
    clearInterval(this.idleTimer);
    await this.externalActivity.close();
    await this.catalog.closeChatLogs();
    for (const p of [...this.runtimes.values()]) {
      try {
        (await p).rpc.close();
      } catch {}
    }
    this.runtimes.clear();
    this.summaries.clear();
    this.nativeWork.close();
    await this.catalog.artifacts.close();
  }
}
