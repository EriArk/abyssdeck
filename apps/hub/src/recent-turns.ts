import type { CodexClient } from "@codex-web/codex";
import { HubError, type RecentTurn } from "@codex-web/shared";
import { z } from "zod";

type Rpc = Pick<CodexClient, "request">;
const identity = z.string().regex(/^[a-zA-Z0-9_.:-]{1,100}$/);
const marker = z.object({
  revision: z.string().min(1).max(256),
  firstUnread: z
    .discriminatedUnion("type", [
      z.object({ type: z.literal("threadStart") }),
      z.object({ type: z.literal("turn"), turnId: identity }),
    ])
    .nullable(),
});
const row = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
export function readMarker(value: unknown) {
  const state = marker.safeParse(value);
  if (!state.success) return;
  const { revision, firstUnread } = state.data;
  return {
    revision,
    read: firstUnread === null,
    firstUnread: firstUnread?.type === "turn" ? firstUnread.turnId : undefined,
  };
}

function userPreview(items: unknown[]) {
  // Ignore all native metadata, hidden tool output and staged-file descriptors.
  for (const item of items) {
    const current = row(item);
    if (current.type !== "userMessage") continue;
    for (const part of list(current.content)) {
      const input = row(part);
      if (input.type !== "text" || typeof input.text !== "string") continue;
      const text = input.text
        .slice(0, 600)
        .split("Прикреплённые пользователем файлы доступны на машине выполнения.")[0]
        ?.replace(/[\s\p{Cc}\p{Cf}]+/gu, " ")
        .trim();
      if (text) return text.length > 180 ? Array.from(text).slice(0, 179).join("") + "…" : text;
    }
    return "Запрос с вложением";
  }
  return "";
}
const number = (value: unknown) =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value < 8640000000000
    ? value
    : undefined;
function summary(source: unknown): RecentTurn | undefined {
  const item = row(source);
  const id = identity.safeParse(item.id);
  const items = list(item.items);
  const request = userPreview(items);
  if (!request || !id.success) return;
  const state = item.status;
  const meta = row(item.metadata);
  const result: RecentTurn = {
    id: id.data,
    request,
    state:
      state === "failed" ||
      state === "interrupted" ||
      state === "inProgress" ||
      state === "completed"
        ? state
        : "unknown",
    startedAt: number(item.startedAt),
    durationMs: number(item.durationMs),
    tools: 0,
    edits: 0,
    searches: 0,
    agents: false,
    partial: !!meta.nextCursor || !Array.isArray(meta.data),
  };
  return result;
}

// Count only public activity kinds. Never forward paths, links, tool payloads,
// transcripts or raw reasoning. Metadata can be a bounded prefix of a turn.
function countActivity(target: RecentTurn, value: unknown) {
  const entry = row(value);
  if (entry.turnId !== target.id) return;
  const activity = row(entry.record);
  switch (activity.type) {
    case "fileEdits":
      target.edits += list(activity.files).length;
      break;
    case "command":
    case "mcpToolCall":
      target.tools++;
      break;
    case "webSearch":
      target.searches++;
      break;
    case "agent":
      target.agents = true;
      break;
  }
}
export async function recentTurns(rpc: Rpc, threadId: string) {
  const limit = 24;
  const page = await rpc.request("thread/turns/list", {
    threadId,
    limit,
    itemsView: "summary",
    sortDirection: "desc",
  });
  if (!Array.isArray(page.data) || page.data.length > limit)
    throw new HubError(502, "INVALID_CODEX_RESPONSE", "Codex не вернул список последних запросов.");
  const recent = new Map<string, RecentTurn>();
  const missing = new Set<string>();
  for (const turn of page.data) {
    const item = summary(turn);
    if (!item || recent.has(item.id)) continue;
    recent.set(item.id, item);
    const meta = row(row(turn).metadata);
    if (!Array.isArray(meta.data)) missing.add(item.id);
    for (const entry of list(meta.data)) countActivity(item, entry);
  }
  // A few clients omit metadata in turn summaries. Read one bounded fallback
  // page for missing entries only, without starting a history import.
  if (missing.size) {
    const metadata = await rpc
      .request("thread/metadata/list", { threadId, limit: 100 })
      .catch(() => undefined);
    const unavailable = new Set(list(metadata?.unavailableTurnIds));
    for (const entry of list(metadata?.data).slice(0, 100)) {
      const id = row(entry).turnId;
      if (typeof id !== "string" || !missing.has(id) || unavailable.has(id)) continue;
      const target = recent.get(id);
      if (target) countActivity(target, entry);
    }
  }
  return { items: [...recent.values()], more: !!page.nextCursor };
}
