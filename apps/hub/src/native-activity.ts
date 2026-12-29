import { createHash } from "node:crypto";
import type { NativeAgent, NativeWorkActivity, NativeWorkStep } from "@codex-web/shared";

// These notifications can carry prompts, agent replies, hook output, private paths and
// command arguments. Only IDs (hashed for matching), enums and durations enter storage.
const tools = {
  spawnAgent: "Запуск агента",
  sendInput: "Передача инструкций",
  resumeAgent: "Возобновление работы",
  wait: "Ожидание агентов",
  closeAgent: "Закрытие агента",
  sendMessage: "Отправка сообщения",
  followupTask: "Дополнительная задача",
  interruptAgent: "Прерывание работы",
  listAgents: "Список агентов",
};
const hooks = {
  preModelRequest: "Перед запросом к модели",
  postModelRequest: "После ответа модели",
  preToolUse: "Перед вызовом инструмента",
  permissionRequest: "При запросе доступа",
  postToolUse: "После вызова инструмента",
  preCompact: "Перед сжатием контекста",
  postCompact: "После сжатия контекста",
  sessionStart: "При запуске сеанса",
  sessionEnd: "При завершении сеанса",
  userPromptSubmit: "При отправке запроса",
  subagentStart: "При запуске агента",
  subagentStop: "При остановке агента",
  stop: "При остановке",
  interrupt: "При прерывании",
};
const handlers = {
  command: "команда",
  mcpTool: "инструмент MCP",
  prompt: "запрос",
  agent: "агент",
};
const reviews = {
  command: "Команда",
  execve: "Запуск программы",
  writeStdin: "Ввод в терминал",
  applyPatch: "Изменение файлов",
  networkAccess: "Доступ к сети",
  mcpToolCall: "Вызов MCP",
  requestPermissions: "Запрос доступа",
};
const agentStates = [
  "pendingInit",
  "running",
  "interrupted",
  "completed",
  "errored",
  "shutdown",
  "notFound",
] as const;
const MAX_AGENTS = 32;
const MAX_STEPS = 16;

type Fields = Record<string, unknown>;
type ActivityKind = NativeWorkStep["kind"] | "agent" | "private";
type Agent = NativeAgent & { key: string; at: number | null };
interface Activity {
  epoch: string | null;
  agents: Agent[];
  steps: NativeWorkStep[];
  truncated: boolean;
  nextAgent: number;
}
const object = (v: unknown): Fields =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Fields) : {};
const label = (labels: Record<string, string>, key: unknown) =>
  typeof key === "string" && Object.hasOwn(labels, key) ? labels[key] : undefined;
const milliseconds = (n: unknown) =>
  typeof n === "number" && Number.isSafeInteger(n) && n >= 0 ? n : null;
function member<const T extends string>(value: unknown, values: readonly T[]): value is T {
  return typeof value === "string" && values.includes(value as T);
}
function phase(
  value: unknown,
  completed: boolean,
  terminal: readonly NativeWorkStep["status"][],
  running = "inProgress",
): NativeWorkStep["status"] | undefined {
  if (!completed) return value === running ? "inProgress" : undefined;
  return member(value, terminal) ? value : undefined;
}
export function activityId(value: unknown, max = 200): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= max &&
    value.trim() === value &&
    !value.includes("\0")
  );
}

export function activityKind(method: string, p: Fields): ActivityKind | undefined {
  if (method === "hook/started" || method === "hook/completed") return "hook";
  if (
    method === "item/autoApprovalReview/started" ||
    method === "item/autoApprovalReview/completed"
  )
    return "review";
  if (method !== "item/started" && method !== "item/completed") return;
  switch (object(p.item).type) {
    case "collabAgentToolCall":
      return "delegation";
    case "subAgentActivity":
      return "agent";
    case "dynamicToolCall":
      return "tool";
    case "sleep":
      return "sleep";
    case "hookPrompt":
      return "private";
  }
}

function load(saved: string | undefined, epoch: string, active = false): Activity {
  if (!saved) return { epoch, agents: [], steps: [], truncated: false, nextAgent: 1 };
  const activity: Activity = JSON.parse(saved);
  // A turn end or lost Hub subscription is not proof that any child operation succeeded.
  if (activity.epoch !== epoch) {
    for (const step of activity.steps) if (step.status === "inProgress") step.status = "unknown";
    for (const agent of activity.agents)
      if (["started", "pendingInit", "running"].includes(agent.status)) agent.status = "unknown";
    // Preserve a finished turn across late async hook results. A freshly verified
    // active turn can acquire new evidence after losing a subscription.
    if (activity.epoch !== null || active) activity.epoch = epoch;
  }
  return activity;
}

export function publicActivity(
  saved: string,
  epoch: string,
  updatedAt: number,
): NativeWorkActivity {
  const { agents, steps, truncated } = load(saved, epoch);
  return {
    updatedAt,
    steps,
    truncated,
    agents: agents
      .map(({ number, status }) => ({ number, status }))
      .sort((a, b) => a.number - b.number),
  };
}

/** Fold both native item phases into one bounded turn snapshot. Returning undefined skips a write. */
export function recordActivity(
  saved: string | undefined,
  epoch: string,
  kind: Exclude<ActivityKind, "private">,
  method: string,
  p: Fields,
  active: boolean,
): Activity | undefined {
  const item = object(p.item);
  const completed = method.endsWith("/completed");
  const key = (category: string, id: string) =>
    createHash("sha256")
      .update(JSON.stringify([p.threadId, p.turnId, category, id]))
      .digest("base64url");
  const activity = load(saved, epoch, active);
  if (activity.epoch === null && !completed) return;
  const at = milliseconds(completed ? p.completedAtMs : p.startedAtMs);
  function agent(id: string, status: NativeAgent["status"]) {
    const agentKey = key("agent", id);
    const agents = activity.agents;
    const index = agents.findIndex((a) => a.key === agentKey);
    const previous = agents[index];
    if (previous) {
      if (
        status === "unknown" ||
        (previous.status === status && previous.at === at) ||
        (at !== null && previous.at !== null && at < previous.at) ||
        (status === "started" && !["unknown", "pendingInit"].includes(previous.status))
      )
        return previous.number;
      agents.splice(index, 1);
    }
    const number = previous?.number ?? activity.nextAgent++;
    agents.push({ key: agentKey, number, status, at });
    if (agents.length > MAX_AGENTS) {
      activity.truncated = true;
      agents.shift();
    }
    return number;
  }
  if (kind === "agent") {
    // The item's lifecycle is independent of the agent lifecycle. E.g. the completed
    // item can still describe an agent that just started or received input.
    if (
      !activityId(item.id) ||
      !activityId(item.agentThreadId) ||
      item.agentThreadId === p.threadId ||
      !member(item.kind, ["started", "interacted", "interrupted", "completed"])
    )
      return;
    agent(item.agentThreadId, item.kind === "interacted" ? "unknown" : item.kind);
    return JSON.stringify(activity) === saved ? undefined : activity;
  }
  const run = object(p.run);
  const id = kind === "hook" ? run.id : kind === "review" ? p.reviewId : item.id;
  if (!activityId(id)) return;
  const stepKey = key(kind, id);
  const previous = activity.steps.find((s) => s.key === stepKey);
  // A replayed start cannot reopen or re-order an already observed operation.
  if (previous && (!completed || !["inProgress", "unknown"].includes(previous.status))) return;
  let step: NativeWorkStep;
  if (kind === "hook") {
    const event = label(hooks, run.eventName);
    const handler = label(handlers, run.handlerType);
    const status = phase(
      run.status,
      completed,
      ["completed", "failed", "blocked", "stopped"],
      "running",
    );
    if ((run.scope !== undefined && run.scope !== "turn") || !event || !status) return;
    const duration = milliseconds(run.durationMs);
    step = {
      kind,
      key: stepKey,
      label: event,
      detail: [run.executionMode === "async" ? "Фоновый обработчик" : "Обработчик", handler]
        .filter(Boolean)
        .join(" · "),
      status,
      ...(completed && duration !== null && { durationMs: duration }),
    };
  } else if (kind === "review") {
    const action = label(reviews, object(p.action).type);
    const status = phase(object(p.review).status, completed, [
      "approved",
      "denied",
      "timedOut",
      "aborted",
    ]);
    if (!action || !status) return;
    step = { kind, key: stepKey, label: action, status, detail: "Автопроверка доступа" };
  } else if (kind === "sleep") {
    const duration = milliseconds(item.durationMs);
    if (duration === null) return;
    step = {
      kind,
      key: stepKey,
      label: "Пауза",
      status: completed ? "completed" : "inProgress",
      durationMs: duration,
    };
  } else if (kind === "tool") {
    const duration = milliseconds(item.durationMs);
    const status = phase(item.status, completed, ["completed", "failed"]);
    if (!status) return;
    step = {
      kind,
      key: stepKey,
      label: "Вызов инструмента",
      status,
      ...(completed && duration !== null && { durationMs: duration }),
    };
  } else {
    const tool = label(tools, item.tool);
    const status = phase(item.status, completed, ["completed", "failed", "interrupted"]);
    if (
      !tool ||
      !status ||
      (item.senderThreadId !== undefined && item.senderThreadId !== p.threadId)
    )
      return;
    const receivers = Array.isArray(item.receiverThreadIds) ? item.receiverThreadIds : [];
    const states = object(item.agentsStates);
    const ids = new Set<string>();
    for (const id of receivers.slice(0, MAX_AGENTS + 1))
      if (activityId(id) && id !== p.threadId) ids.add(id);
    const stateIds = Object.keys(states);
    for (const id of stateIds.slice(0, MAX_AGENTS + 1))
      if (activityId(id) && id !== p.threadId && member(object(states[id]).status, agentStates))
        ids.add(id);
    if (
      ids.size > MAX_AGENTS ||
      receivers.length > MAX_AGENTS + 1 ||
      stateIds.length > MAX_AGENTS + 1
    )
      activity.truncated = true;
    const agentNumbers = [...ids].slice(0, MAX_AGENTS).map((id) => {
      const status = object(states[id]).status;
      return agent(id, member(status, agentStates) ? status : "unknown");
    });
    step = {
      kind,
      key: stepKey,
      label: tool,
      status,
      agentNumbers: agentNumbers.length ? agentNumbers : previous?.agentNumbers,
    };
  }
  activity.steps = [step, ...activity.steps.filter((s) => s.key !== stepKey)];
  if (activity.steps.length > MAX_STEPS) {
    activity.steps.pop();
    activity.truncated = true;
  }
  return activity;
}
