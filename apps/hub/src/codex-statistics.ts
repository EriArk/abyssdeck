import type { CodexClient } from "@codex-web/codex";
import {
  type ChatUsage,
  type CodexStatistics,
  HubError,
  type StatisticsKind,
} from "@codex-web/shared";

type Rpc = Pick<CodexClient, "request">;
const value = (arg: unknown) =>
  typeof arg === "number" && Number.isSafeInteger(arg) && arg >= 0 ? arg : undefined;
const object = (arg: unknown) =>
  arg && typeof arg === "object" && !Array.isArray(arg) ? (arg as Record<string, unknown>) : {};
const day = (arg: unknown) => {
  if (typeof arg !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(arg)) return;
  const date = new Date(arg);
  if (Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === arg) return arg;
};
// Count distinct IDs from bounded pages. A failed continuation never changes a
// lower bound into an exact figure. IDs and cursors stay inside this request.
async function loadedCount(rpc: Rpc) {
  const ids = new Set<string>();
  const seen = new Set<string>();
  let cursor: string | undefined;
  for (let page = 0; page < 20; page++) {
    const next = await rpc
      .request("thread/loaded/list", { limit: 100, ...(cursor ? { cursor } : {}) })
      .catch(() => undefined);
    if (
      !Array.isArray(next?.data) ||
      next.data.length > 100 ||
      !next.data.every((id: unknown) => typeof id === "string" && id.length > 0 && id.length <= 512)
    )
      return page ? { loaded: ids.size, additional: true } : {};
    for (const id of next.data) ids.add(id);
    const token = next.nextCursor;
    if (token == null || token === "") return { loaded: ids.size, additional: false };
    if (typeof token !== "string" || token.length > 4096 || seen.has(token)) break;
    seen.add(token);
    cursor = token;
  }
  return { loaded: ids.size, additional: true };
}

const publicCode = (v: unknown) =>
  typeof v === "string" && /^[a-zA-Z0-9][a-zA-Z0-9+_.:-]{0,95}$/.test(v) ? v : undefined;

export async function chatUsage(rpc: Rpc, threadId: string): Promise<ChatUsage> {
  const result = await rpc.request("account/usage/read", { threadId }).catch(() => undefined);
  const usage = object(result?.threadUsage);
  const creditsMicros = value(usage.estimatedUsageCreditsMicros);
  if (
    !threadId ||
    usage.threadId !== threadId ||
    creditsMicros === undefined ||
    !Array.isArray(usage.groups)
  )
    throw new HubError(
      409,
      "CHAT_USAGE_UNAVAILABLE",
      "Codex не вернул оценку расхода для этого чата.",
    );
  const groups = usage.groups.slice(0, 100).flatMap((raw: unknown) => {
    const g = object(raw);
    const amount = value(g.estimatedUsageCreditsMicros);
    if (amount === undefined) return [];
    return [
      {
        model: publicCode(g.model),
        effort: publicCode(g.reasoningEffort),
        speed: publicCode(g.speed),
        creditsMicros: amount,
        total: value(g.totalTokens),
        input: value(g.inputTokens),
        fresh: value(g.netNewInputTokens),
        cached: value(g.cachedInputTokens),
        output: value(g.outputTokens),
      },
    ];
  });
  return {
    creditsMicros,
    estimatedUsdMicros: value(usage.estimatedUsageUsdMicros),
    nativeUsdMicros: value(usage.nativeUsageUsdMicros),
    groups,
    incomplete: groups.length !== usage.groups.length,
  };
}
export async function codexStatistics(
  rpc: Rpc,
  machineId: string,
  kind: StatisticsKind,
): Promise<CodexStatistics> {
  const at = new Date().toISOString();
  if (kind === "usage") {
    const usage = await rpc
      .request("account/usage/read", {})
      .catch(() => ({}) as Record<string, unknown>);
    const summary = object(usage.summary);
    const fields = {
      total: value(summary.lifetimeTokens),
      peak: value(summary.peakDailyTokens),
      longestSeconds: value(summary.longestRunningTurnSec),
      streak: value(summary.currentStreakDays),
      longestStreak: value(summary.longestStreakDays),
    };
    const counts = new Map<string, number>(),
      invalid = new Set<string>();
    if (Array.isArray(usage.dailyUsageBuckets) && usage.dailyUsageBuckets.length <= 10000)
      for (const entry of usage.dailyUsageBuckets) {
        const date = day(object(entry).startDate),
          tokens = value(object(entry).tokens);
        if (!date || tokens === undefined || invalid.has(date)) continue;
        if (counts.has(date) && counts.get(date) !== tokens) {
          counts.delete(date);
          invalid.add(date);
        } else counts.set(date, tokens);
      }
    if (!counts.size && !Object.values(fields).some((x) => x !== undefined))
      throw new HubError(
        409,
        "CODEX_STATS_UNAVAILABLE",
        "Этот клиент не вернул статистику расхода.",
      );
    const days = [...counts]
      .sort(([a], [b]) => a.localeCompare(b))
      .slice(-366)
      .map(([date, tokens]) => ({ date, tokens }));
    return { kind, machineId, at, ...fields, days };
  }
  // Loaded is not running. Even a client without server/diagnostics can return
  // a count. Never send any native session ID or use this to certify idle.
  const [diagnostics, threads] = await Promise.all([
    rpc.request("server/diagnostics", {}).catch(() => undefined),
    loadedCount(rpc),
  ]);
  const gauges = Array.isArray(diagnostics?.gauges)
    ? diagnostics.gauges.slice(0, 128).map(object)
    : [];
  const gauge = (name: string) => value(gauges.find((item) => item.name === name)?.value);
  const fields = {
    resident: value(object(diagnostics?.process).residentMemoryBytes),
    footprint: value(object(diagnostics?.process).physicalFootprintBytes),
    live: gauge("core.threads.live"),
    active: gauge("core.turns.active"),
    queued: gauge("app.requests.queued"),
    loaded: threads.loaded,
  };
  if (!Object.values(fields).some((x) => x !== undefined))
    throw new HubError(
      409,
      "CODEX_PROCESS_UNAVAILABLE",
      "Этот клиент не вернул показатели работы.",
    );
  return { kind, machineId, at, ...fields, additional: threads.additional };
}
