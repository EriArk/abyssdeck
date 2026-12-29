import { createHash } from "node:crypto";
import type { CodexClient } from "@codex-web/codex";
import {
  type ForkSource,
  goalSchema,
  HubError,
  type ThreadActionRequest,
  type ThreadActionResult,
  type ThreadActions,
  type ThreadGoal,
} from "@codex-web/shared";
import type { Catalog } from "./catalog.js";
import type { ThreadRecord } from "./store.js";

type Rpc = Pick<CodexClient, "request">;
function requireCondition(ok: unknown, code: string, message: string): asserts ok {
  if (!ok) throw new HubError(409, code, message);
}

export function nativeGoal(value: unknown, id: string): ThreadGoal {
  const parsed = goalSchema.safeParse(value);
  if (!parsed.success || (value as { threadId?: unknown }).threadId !== id)
    throw new HubError(502, "INVALID_GOAL", "Не удалось проверить цель этого чата.");
  return parsed.data;
}

export function verifyNativeThread(catalog: Catalog, t: ThreadRecord, raw: unknown) {
  const project = catalog.projects().find((p) => p.id === t.projectId);
  requireCondition(project, "PROJECT_CHANGED", "Папка проекта недоступна.");
  const machine = catalog.machine(project.machineId);
  const cwd = t.workingDirectory || project.workingDirectory;
  const native = raw as {
    id?: unknown;
    cwd?: unknown;
    status?: { type?: unknown };
    ephemeral?: unknown;
    parentThreadId?: unknown;
    canAcceptDirectInput?: unknown;
    updatedAt?: unknown;
    projectId?: unknown;
  };
  requireCondition(
    native?.id === t.codexThreadId &&
      !native.ephemeral &&
      !native.parentThreadId &&
      native.canAcceptDirectInput !== false &&
      (!native.projectId || !project.sourceId || native.projectId === project.sourceId) &&
      typeof native.cwd === "string" &&
      catalog.pathKey(machine, native.cwd) === catalog.pathKey(machine, cwd),
    "THREAD_CONTEXT_CHANGED",
    "Изменился источник или путь чата. Открой его заново.",
  );
  const status = native.status?.type;
  return { project, machine, cwd, status, updatedAt: native.updatedAt };
}

// Older or restricted clients can expose the paginated item API without
// enabling item reads. Only a method refusal permits changing the read path.
type SavedRow = {
  id?: unknown;
  status?: unknown;
  turnId?: unknown;
  item?: { id?: unknown; type?: unknown; phase?: unknown; text?: unknown; questions?: unknown[] };
};
async function findSaved(
  rpc: Rpc,
  method: "thread/items/list" | "thread/turns/list",
  params: Record<string, unknown>,
  find: (r: SavedRow) => boolean,
): Promise<SavedRow | undefined> {
  let cursor: string | undefined;
  const seen = new Set<string>();
  for (let page = 0; page < 64; page++) {
    const result = await rpc.request(method, {
      ...params,
      limit: 100,
      sortDirection: "desc",
      deferImages: true,
      ...(cursor ? { cursor } : {}),
    });
    const match = Array.isArray(result.data) ? result.data.find(find) : undefined;
    if (
      match ||
      typeof result.nextCursor !== "string" ||
      !result.nextCursor ||
      seen.has(result.nextCursor)
    )
      return match;
    cursor = result.nextCursor;
    seen.add(cursor);
  }
  return undefined;
}

export async function verifyForkSource(
  catalog: Catalog,
  t: ThreadRecord,
  rpc: Rpc,
  from: ForkSource,
) {
  const threadId = t.codexThreadId;
  const { machine, cwd } = verifyNativeThread(
    catalog,
    t,
    (await rpc.request("thread/read", { threadId, includeTurns: false })).thread,
  );
  const turn = await findSaved(
    rpc,
    "thread/turns/list",
    { threadId, itemsView: "notLoaded" },
    (row) => row?.id === from.turnId,
  );
  requireCondition(
    turn?.status === "completed" && t.activeTurnId !== from.turnId,
    "NO_COMPLETED_HISTORY",
    "Не найден завершённый ход с этим ответом.",
  );
  const id = from.messageId,
    turnId = from.turnId;
  const match = (row: { turnId?: unknown; item?: { id?: unknown } }) =>
    row?.turnId === turnId && row.item?.id === id;
  let row: SavedRow | undefined;
  try {
    const page = await rpc.request("thread/items/read", {
      threadId,
      turnId,
      itemIds: [id],
      deferImages: true,
    });
    row = Array.isArray(page.data) ? page.data.find(match) : undefined;
  } catch (error) {
    if (!(error instanceof HubError && error.code === "CODEX_METHOD_UNSUPPORTED")) throw error;
    row = await findSaved(rpc, "thread/items/list", { threadId, turnId }, match);
  }
  const item = row?.item;
  requireCondition(
    item?.type === "agentMessage" &&
      (item.phase === "final_answer" || item.phase == null) &&
      typeof item.text === "string" &&
      item.text.trim() &&
      !item.questions?.length,
    "FORK_SOURCE_CHANGED",
    "Этот ответ отсутствует в истории Codex или ещё не завершён.",
  );
  return { machine, cwd };
}

export async function readActions(
  catalog: Catalog,
  t: ThreadRecord,
  rpc: Rpc,
  owned: boolean,
  busy: boolean,
): Promise<ThreadActions> {
  const threadId = t.codexThreadId;
  const raw = await rpc.request("thread/read", { threadId, includeTurns: false });
  const { machine, cwd, project, status, updatedAt } = verifyNativeThread(catalog, t, raw.thread);
  let goal: ThreadGoal | null = null;
  let goalsAvailable = true;
  try {
    const reply = await rpc.request("thread/goal/get", { threadId });
    if (reply.goal != null) goal = nativeGoal(reply.goal, threadId);
  } catch (error) {
    if (!(error instanceof HubError && error.code === "CODEX_METHOD_UNSUPPORTED")) throw error;
    goalsAvailable = false;
  }
  // Exclude changing usage counters: pausing a running goal must remain possible
  // while its tokens are increasing. Definition, identity and access must match.
  const revision = createHash("sha256")
    .update(
      JSON.stringify([
        t.id,
        t.projectId,
        machine.id,
        threadId,
        cwd,
        t.settings?.access || "workspace",
        goalsAvailable,
        project.sourceId,
        project.workingDirectory,
        goal?.status === "active" ? null : updatedAt,
        goal && [goal.createdAt, goal.objective, goal.status, goal.tokenBudget],
      ]),
    )
    .digest("hex");
  const idle =
    !busy &&
    ["idle", "notLoaded"].includes(String(status)) &&
    !t.activeTurnId &&
    !["unknown", "starting", "running", "waiting_approval"].includes(t.status);
  return {
    threadId: t.id,
    projectId: t.projectId,
    revision,
    goal,
    goalsAvailable,
    idle,
    pauseAvailable:
      goal?.status === "active" &&
      (idle || (owned && t.activitySource !== "external" && t.status !== "unknown")),
    projectFolder:
      !project.unassigned &&
      catalog.pathKey(machine, cwd) === catalog.pathKey(machine, project.workingDirectory),
    machineName: machine.name,
    cwd,
    fullAccess: t.settings?.access === "full",
  };
}

export function assertAction(request: ThreadActionRequest, snapshot: ThreadActions) {
  const { action } = request;
  requireCondition(
    request.projectId === snapshot.projectId && request.revision === snapshot.revision,
    "THREAD_CONTEXT_CHANGED",
    "Изменились чат, права или цель. Обнови данные перед подтверждением.",
  );
  if (action.kind === "pauseGoal") {
    requireCondition(
      snapshot.pauseAvailable,
      "GOAL_NOT_ACTIVE",
      "Эту цель нельзя приостановить из текущего клиента.",
    );
    return;
  }
  requireCondition(
    snapshot.idle && snapshot.goal?.status !== "active",
    "THREAD_IN_USE",
    "Дождись завершения работы или поставь активную цель на паузу.",
  );
  if (action.kind === "review") {
    requireCondition(
      snapshot.projectFolder || action.target.type === "custom",
      "REVIEW_FOLDER_REQUIRED",
      "Выбери чат в корневой папке проекта для проверки Git.",
    );
    return;
  }
  if (action.kind === "compact") return;
  requireCondition(
    snapshot.goalsAvailable,
    "GOAL_UNAVAILABLE",
    "Этот клиент Codex не поддерживает цели.",
  );
  const goal = snapshot.goal;
  if (action.kind === "saveGoal") {
    const replace = goal && (goal.objective !== action.objective || goal.status === "complete");
    requireCondition(
      !replace || action.replace,
      "GOAL_REPLACE_REQUIRED",
      "Подтверди замену цели и обнуление расхода.",
    );
  } else {
    requireCondition(goal, "GOAL_MISSING", "Сначала сохрани цель.");
    if (action.kind === "startGoal") {
      requireCondition(
        goal.status !== "complete",
        "GOAL_FINISHED",
        "Цель уже достигнута. Сохрани новую цель.",
      );
      requireCondition(
        !goal.tokenBudget || goal.tokensUsed < goal.tokenBudget,
        "GOAL_BUDGET_LIMIT",
        "Сначала увеличь или убери бюджет токенов.",
      );
    }
  }
}

export async function submitAction(
  rpc: Rpc,
  threadId: string,
  { action }: ThreadActionRequest,
  snapshot: ThreadActions,
): Promise<ThreadActionResult> {
  const kind = action.kind;
  switch (kind) {
    case "compact":
      await rpc.request("thread/compact/start", { threadId });
      return { kind };
    case "review": {
      const result = await rpc.request("review/start", {
        threadId,
        delivery: "inline",
        target: action.target,
      });
      const turnId = (result.turn as { id?: unknown } | undefined)?.id;
      if (
        result.reviewThreadId !== threadId ||
        typeof turnId !== "string" ||
        !turnId ||
        turnId.length > 100
      )
        throw new HubError(
          502,
          "INVALID_REVIEW",
          "Codex не подтвердил запуск проверки в этом чате.",
        );
      return { kind, turnId };
    }
    case "clearGoal": {
      const result = await rpc.request("thread/goal/clear", { threadId, origin: "user" });
      if (result.cleared !== true)
        throw new HubError(502, "GOAL_NOT_CLEARED", "Codex не подтвердил удаление цели.");
      return { kind, goal: null };
    }
    default: {
      const current = snapshot.goal;
      const params =
        kind === "saveGoal"
          ? {
              ...(action.objective !== current?.objective || current.status === "complete"
                ? { objective: action.objective }
                : {}),
              tokenBudget: action.tokenBudget,
              status: "paused",
            }
          : { status: kind === "startGoal" ? "active" : "paused" };
      const result = await rpc.request("thread/goal/set", { ...params, threadId, origin: "user" });
      const goal = nativeGoal(result.goal, threadId);
      if (
        kind === "saveGoal" &&
        (goal.objective !== action.objective ||
          goal.tokenBudget !== action.tokenBudget ||
          goal.status === "active")
      )
        throw new HubError(
          502,
          "INVALID_GOAL_ACK",
          "Codex вернул другую цель или другой бюджет. Обнови состояние чата.",
        );
      return { kind, goal };
    }
  }
}
