import { type NativeActivity, readNativeActivity } from "@codex-web/machines";
import type { HubConfig, HubEvent, MachineConfig } from "@codex-web/shared";
import type { Catalog } from "./catalog.js";
import { engineAdmissionPending } from "./engine-admission.js";
import type { Store } from "./store.js";

export class ExternalActivity {
  readonly errors = new Map<string, string>();
  private pending = new Map<string, Promise<void>>();
  private watchers = 0;
  private lastPoll = 0;
  private timer: NodeJS.Timeout;
  private stopped = false;
  constructor(
    private config: HubConfig,
    private store: Store,
    private catalog: Catalog,
    private home: (machineId: string) => Promise<string>,
    private owned: (id: string) => Promise<boolean>,
    private emit: (e: HubEvent) => void,
    private reader: (
      m: MachineConfig,
      home: string,
      ids: string[],
    ) => Promise<NativeActivity[]> = readNativeActivity,
  ) {
    this.timer = setInterval(() => {
      // Browser connections control display latency, never server monitoring.
      // Keep a bounded background cadence so completion/notifications survive
      // PWA suspension, including work started in the desktop client.
      if (this.watchers || Date.now() - this.lastPoll >= 30000) void this.refresh();
    }, 4000);
    this.timer.unref();
  }
  watch(): () => void {
    this.watchers++;
    void this.refresh();
    return () => {
      this.watchers--;
    };
  }
  async close() {
    this.stopped = true;
    clearInterval(this.timer);
    await Promise.all(this.pending.values());
  }
  async refresh(machineId?: string): Promise<void> {
    if (this.stopped || engineAdmissionPending()) return;
    if (!machineId) this.lastPoll = Date.now();
    await Promise.all(
      this.config.machines
        .filter(
          (m) =>
            m.codex.enabled !== false && m.codex.activityNode && (!machineId || machineId === m.id),
        )
        .map((machine) => {
          const previous = this.pending.get(machine.id);
          if (previous) return previous;
          const pending = this.poll(machine).finally(() => this.pending.delete(machine.id));
          this.pending.set(machine.id, pending);
          return pending;
        }),
    );
  }
  private async poll(machine: MachineConfig) {
    const projects = this.catalog.projects().filter((p) => p.machineId === machine.id);
    if (!projects.length) return;
    try {
      await this.catalog.syncThreads(machine.id);
      const ids = this.store.db
        .prepare("SELECT id,codexThreadId,projectId FROM threads WHERE archived=0")
        .all()
        .filter((t) => projects.some((p) => p.id === t.projectId))
        .slice(0, 3000);
      const rows = await this.reader(
        machine,
        await this.home(machine.id),
        ids.map((t) => String(t.codexThreadId)),
      );
      this.errors.delete(machine.id);
      for (const row of rows) {
        const thread = this.store.threadByCodex(row.threadId);
        if (
          !thread ||
          !projects.some((p) => p.id === thread.projectId) ||
          (await this.owned(thread.id))
        )
          continue;
        this.apply(thread.id, row);
      }
    } catch {
      this.errors.set(machine.id, `${machine.name}: внешняя активность пока недоступна`);
      for (const project of projects)
        for (const t of this.store.threads(project.id))
          if (
            t.activitySource === "external" &&
            ["starting", "running", "waiting_approval"].includes(t.status) &&
            !(await this.owned(t.id))
          ) {
            this.store.setStatus(t.id, "unknown", t.activeTurnId);
            this.emit(
              this.store.append(t.id, "session.state", {
                status: "unknown",
                activitySource: "external",
                activeTurnId: t.activeTurnId,
              }),
            );
          }
    }
    this.store.changes.emit("navigation");
  }
  apply(id: string, row: NativeActivity) {
    const old = this.store.thread(id);
    // Disk activity may retain inProgress after its process exits. A recorded
    // completion of this exact turn is newer evidence; polling must not revive
    // it as external work or undo the result of a connection check.
    if (row.status === "inProgress") {
      const terminal = this.store.turnOutcomes(id, [row.turnId])[row.turnId]?.status;
      if (terminal && ["completed", "interrupted", "failed"].includes(terminal)) {
        if (old.activeTurnId === row.turnId) {
          this.store.setStatus(id, terminal);
          this.emit(
            this.store.append(id, "session.state", {
              status: terminal,
              activeTurnId: null,
              activitySource: old.activitySource,
            }),
          );
        }
        return;
      }
    }
    // The same persisted turn is not evidence of another client. After a Hub
    // reconnect only the exact runtime may confirm its live/terminal state.
    if (old.activitySource === "hub" && old.activeTurnId === row.turnId) return;
    const active = row.status === "inProgress";
    // A stale unfinished disk record is not proof of a currently running process.
    const status = active
      ? Date.now() / 1000 - Math.max(row.updatedAt, row.startedAt) < 600
        ? "running"
        : "unknown"
      : row.status;
    const terminal = !active && ["completed", "interrupted", "failed"].includes(status);
    const changed = old.nativeObservedTurn !== row.turnId || old.nativeObservedStatus !== status;
    const versionChanged = (old.nativeObservedAt ?? 0) !== row.updatedAt;
    this.store.db
      .prepare(
        "UPDATE threads SET activitySource='external',nativeObservedTurn=?,nativeObservedStatus=?,nativeObservedAt=?,sourceUpdatedAt=? WHERE id=?",
      )
      .run(row.turnId, status, row.updatedAt, row.updatedAt, id);
    if (changed || old.status !== status || old.activitySource !== "external") {
      this.store.setStatus(
        id,
        status,
        active ? row.turnId : null,
        new Date(Math.max(row.updatedAt, row.startedAt) * 1000).toISOString(),
      );
      if (active && row.startedAt)
        this.store.db
          .prepare("UPDATE threads SET activityAt=? WHERE id=?")
          .run(new Date(row.startedAt * 1000).toISOString(), id);
      this.emit(
        this.store.append(id, "session.state", {
          status,
          activeTurnId: active ? row.turnId : null,
          activitySource: "external",
        }),
      );
      if (terminal && old.nativeObservedTurn && changed)
        this.emit(
          this.store.append(
            id,
            "turn.completed",
            { id: row.turnId, status, source: "external" },
            row.turnId,
          ),
        );
    }
    if (changed || versionChanged) {
      this.catalog.invalidate(id);
      this.emit(this.store.append(id, "source.changed", { version: row.updatedAt }));
    }
  }
}
