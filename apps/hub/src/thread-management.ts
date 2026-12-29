import { createHash } from "node:crypto";
import { basename } from "node:path";
import type { CodexClient } from "@codex-web/codex";
import {
  type ChatProcess,
  type ChatSection,
  type ChatSkill,
  HubError,
  type ManagementRequest,
  type ManagementResult,
  type ManagementTab,
  type ManagementView,
  topicName,
} from "@codex-web/shared";
import { z } from "zod";
import type { Catalog } from "./catalog.js";
import { readMarker, recentTurns } from "./recent-turns.js";
import type { ThreadRecord } from "./store.js";
import { verifyNativeThread } from "./thread-actions.js";

type Rpc = Pick<CodexClient, "request">;
const object = (v: unknown) =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const token = (values: unknown[]) =>
  createHash("sha256").update(JSON.stringify(values)).digest("hex");
function check(
  ok: unknown,
  message = "Данные изменились. Обнови раздел и проверь выбор.",
): asserts ok {
  if (!ok) throw new HubError(409, "MANAGEMENT_CHANGED", message);
}
function valid(ok: unknown): asserts ok {
  if (!ok)
    throw new HubError(
      502,
      "MANAGEMENT_READ_FAILED",
      "Codex вернул неполные данные. Обнови раздел.",
    );
}

// Every fresh Codex profile includes this built-in section. It is separate
// from the local per-user pins used by AbyssDeck's navigation.
const nativePins = "01984de2-8f74-7c91-a3b2-5c5e937cf318";
const sectionData = z.object({ id: z.string().uuid(), name: z.string().trim().min(1).max(500) });
export function chatSection(value: unknown): ChatSection | undefined {
  const parsed = sectionData.safeParse(value);
  if (!parsed.success) return;
  const { id, name } = parsed.data;
  return {
    id,
    name: id === nativePins ? "Закреплённые в Codex" : name,
    reserved: id === nativePins || name === "Pinned",
  };
}

async function collect(
  rpc: Rpc,
  method:
    | "threadSection/list"
    | "thread/backgroundTerminals/list"
    | "thread/attachment/list"
    | "thread/attachmentOwner/list",
  args: Record<string, unknown>,
) {
  const result: unknown[] = [];
  const seen = new Set<string>();
  let cursor: string | undefined;
  for (let i = 0; i < 10; i++) {
    const reply = await rpc.request(method, { ...args, limit: 100, ...(cursor ? { cursor } : {}) });
    valid(Array.isArray(reply.data) && reply.data.length <= 100);
    result.push(...reply.data);
    if (reply.nextCursor == null) return result;
    valid(
      typeof reply.nextCursor === "string" &&
        reply.nextCursor.length > 0 &&
        !seen.has(reply.nextCursor),
    );
    cursor = reply.nextCursor;
    seen.add(reply.nextCursor);
  }
  throw new HubError(
    413,
    "MANAGEMENT_LIMIT",
    "Список слишком большой. Управляй им в клиенте Codex.",
  );
}
function measured(v: unknown) {
  return typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null;
}
const processData = z.object({
  processId: z.string().min(1).max(256),
  itemId: z.string().min(1).max(500),
  command: z.string(),
  osPid: z.number().int().positive().nullish(),
});
function processLabel(command: string) {
  // Deliberately omit the arguments, environment, URLs and paths. The full
  // native command participates only in the internal comparison below.
  const executable = basename(command.trim().split(/\s/, 1)[0]?.replaceAll("\\", "/") ?? "");
  return /^[a-zA-Z][a-zA-Z0-9_.+-]{0,39}$/.test(executable) ? executable : "Фоновая команда";
}
type Context = {
  catalog: Catalog;
  t: ThreadRecord;
  rpc: Rpc;
  owned: boolean;
  busy: boolean;
  liveLevels?: (model: string) => Promise<string[]>;
};
type Snapshot = {
  view: ManagementView;
  processes?: Map<string, string>;
  skills?: Map<string, string>;
  readRevision?: string;
};
// Native thread attachments are associations, never uploaded files. Only use
// our own namespace, and project titles from the current visible catalog.
const topicType = "abyssdeck.topic.v1";
const topicRow = z.object({
  attachmentType: z.literal(topicType),
  identityKey: topicName,
  id: z.string().min(1).max(140),
});
export async function managementSnapshot(
  { catalog, t, rpc, owned, busy, liveLevels }: Context,
  tab: ManagementTab,
  topic?: string,
): Promise<Snapshot> {
  const threadId = t.codexThreadId;
  const source = await rpc.request("thread/read", { threadId, includeTurns: false });
  const raw = object(source.thread);
  const { machine, cwd, status, project, updatedAt } = verifyNativeThread(catalog, t, raw);
  const identity = [
    machine.id,
    t.projectId,
    t.id,
    threadId,
    cwd,
    project.sourceId,
    t.settings?.access,
  ];
  const writable =
    !busy &&
    ["idle", "notLoaded"].includes(String(status)) &&
    !t.activeTurnId &&
    !["unknown", "starting", "running", "waiting_approval"].includes(t.status);
  const base = {
    threadId: t.id,
    projectId: t.projectId,
    machineName: machine.name,
    editable: writable,
  };
  if (tab === "turn") {
    // Native defaults may have changed to prepare the next queued request.
    // Require evidence for this exact running task. Never infer a turn ID
    // or a model from the chat title or from a client-supplied option.
    const model = t.settings?.model;
    let efforts: string[] = [];
    if (
      liveLevels &&
      owned &&
      model &&
      raw.model === model &&
      t.status === "running" &&
      t.activitySource === "hub" &&
      t.activeTurnId &&
      status === "active"
    ) {
      const latest = await rpc.request("thread/turns/list", {
        threadId,
        limit: 1,
        sortDirection: "desc",
        itemsView: "notLoaded",
      });
      const turn = object(Array.isArray(latest.data) ? latest.data[0] : null);
      if (turn.id === t.activeTurnId && turn.status === "inProgress")
        efforts = [...new Set(await liveLevels(model))];
    }
    return {
      view: {
        ...base,
        tab,
        model: efforts.length ? model : undefined,
        efforts,
        editable: !!efforts.length,
        revision: token([...identity, tab, t.activeTurnId, model, efforts]),
      },
    };
  }
  if (tab === "overview") {
    const { revision: readRevision, read, firstUnread } = readMarker(source.readState) ?? {};
    const recent = await recentTurns(rpc, threadId);
    return {
      readRevision,
      view: {
        ...base,
        tab,
        read,
        firstUnread,
        ...recent,
        editable: writable && !!readRevision,
        revision: token([...identity, tab, readRevision, read, firstUnread]),
      },
    };
  }
  if (tab === "related") {
    const visible = () =>
      catalog.store
        .visibleThreads(t.projectId)
        .filter(
          (row) =>
            row.id !== t.id &&
            row.projectId === t.projectId &&
            !row.diagnostic &&
            row.historyMode !== "saved" &&
            !row.archived &&
            !catalog.library.get("thread", row.codexThreadId)?.deleted &&
            !catalog.library.get("thread", row.codexThreadId)?.archived &&
            catalog.pathKey(machine, row.workingDirectory || project.workingDirectory) ===
              catalog.pathKey(machine, cwd),
        );
    const link = (row: ThreadRecord) => ({ id: row.id, title: row.title });
    const tags = new Map<string, { name: string; token: string }>();
    let supported = true;
    try {
      for (const row of await collect(rpc, "thread/attachment/list", { threadId })) {
        if (object(row).attachmentType !== topicType) continue;
        const { identityKey: name, id } = topicRow.parse(row);
        valid(name === object(row).identityKey && !tags.has(name));
        tags.set(name, { name, token: token([...identity, tab, name, id]) });
      }
    } catch {
      supported = false;
    }
    const topics = supported
      ? [...tags.values()].sort((a, b) => a.name.localeCompare(b.name, "ru"))
      : null;
    const owners = new Set<string>();
    if (topic) {
      const selected = topics?.find((tag) => tag.token === topic);
      check(selected, "Метка больше недоступна. Обнови список.");
      for (const owner of await collect(rpc, "thread/attachmentOwner/list", {
        attachmentType: topicType,
        identityKey: selected.name,
        archived: false,
      })) {
        const item = object(owner);
        if (item.archived === false && typeof item.threadId === "string") owners.add(item.threadId);
      }
    }
    const rows = visible();
    const parent = rows.find((row) => row.codexThreadId === raw.forkedFromId);
    const branches = rows
      .filter((row) => catalog.forkOrigin(row, machine.id) === threadId)
      .map(link);
    const related = rows.filter((row) => owners.has(row.codexThreadId)).map(link);
    return {
      view: {
        ...base,
        editable: writable && supported,
        tab,
        topics,
        selected: topic ?? null,
        related,
        branches,
        origin: parent ? link(parent) : undefined,
        limited: rows.length >= 199,
        revision: token([...identity, tab, topics]),
      },
    };
  }
  if (tab === "sections") {
    const rows = await collect(rpc, "threadSection/list", {});
    const sections = rows.map((row) => {
      const item = chatSection(row);
      valid(item);
      return item;
    });
    valid(new Set(sections.map((s) => s.id)).size === sections.length);
    const selected = raw.section == null ? null : chatSection(raw.section)?.id;
    valid(selected === null || (selected && sections.some((s) => s.id === selected)));
    return {
      view: {
        ...base,
        tab,
        sections,
        selected,
        revision: token([...identity, tab, selected, sections]),
      },
    };
  }
  if (tab === "memory") {
    // The installed app-server returns "thread not found" for memory and
    // background reads on a persisted, unloaded chat. A mode change works on
    // disk. Never acquire a native writer merely to inspect this page.
    const loaded = status !== "notLoaded";
    const { summary } = loaded
      ? await rpc.request("thread/memory/read", { threadId })
      : { summary: null };
    valid(summary === null || typeof summary === "string");
    const indexed = await rpc.request("memory/status", {}).catch(() => undefined);
    const index =
      typeof indexed?.v2Ready === "boolean" &&
      typeof indexed.v2ConsolidatedThreads === "number" &&
      Number.isSafeInteger(indexed.v2ConsolidatedThreads) &&
      indexed.v2ConsolidatedThreads >= 0
        ? { ready: indexed.v2Ready, count: indexed.v2ConsolidatedThreads }
        : undefined;
    const truncated = !!summary && summary.length > 32000;
    return {
      view: {
        ...base,
        tab,
        loaded,
        index,
        summary: summary?.slice(0, 32000) ?? null,
        truncated,
        revision: token([...identity, tab, loaded, updatedAt, summary]),
      },
    };
  }
  if (tab === "processes") {
    const processes = new Map<string, string>();
    const loaded = status !== "notLoaded";
    const rows = loaded ? await collect(rpc, "thread/backgroundTerminals/list", { threadId }) : [];
    const items: ChatProcess[] = rows.map((row) => {
      const parsed = processData.safeParse(row);
      valid(parsed.success);
      const { processId, command, itemId, osPid } = parsed.data;
      const key = token([...identity, itemId, processId, command, osPid]);
      processes.set(key, processId);
      const meta = object(row);
      return {
        token: key,
        name: processLabel(command),
        pid: osPid ?? null,
        cpu: measured(meta.cpuPercent),
        rssKb: measured(meta.rssKb),
      };
    });
    valid(new Set(processes.values()).size === items.length);
    const editable =
      owned &&
      t.activitySource !== "external" &&
      !["unknown", "starting", "waiting_approval"].includes(t.status) &&
      (status === "idle" || status === "active");
    // CPU and RAM are samples, not process identity. Never clean all terminals.
    return {
      processes,
      view: {
        ...base,
        tab,
        loaded,
        items,
        editable,
        revision: token([...identity, tab, t.activeTurnId, items.map((r) => r.token).sort()]),
      },
    };
  }
  const { data } = await rpc.request("skills/list", { cwds: [cwd], forceReload: true });
  valid(Array.isArray(data));
  const matches = data
    .map(object)
    .filter(
      (row) =>
        typeof row.cwd === "string" &&
        catalog.pathKey(machine, row.cwd) === catalog.pathKey(machine, cwd),
    );
  const list = matches[0]?.skills;
  valid(matches.length === 1 && Array.isArray(list) && list.length <= 4096);
  const items: ChatSkill[] = [];
  const skills = new Map<string, string>();
  const paths = new Set<string>();
  for (const row of list) {
    const { name, enabled, scope, path, pluginId } = object(row);
    if (
      pluginId ||
      !["user", "repo"].includes(String(scope)) ||
      typeof enabled !== "boolean" ||
      typeof name !== "string" ||
      !name.trim() ||
      name.length > 150 ||
      typeof path !== "string" ||
      path.length > 4096 ||
      !/[\\/]SKILL\.md$/i.test(path) ||
      paths.has(path)
    )
      continue;
    if (scope !== "repo" && scope !== "user") continue;
    paths.add(path);
    const key = token([...identity, path, name, scope, enabled]);
    skills.set(key, path);
    items.push({ token: key, name, scope, enabled });
  }
  return {
    skills,
    view: {
      ...base,
      tab,
      items,
      revision: token([...identity, tab, items.map((item) => item.token).sort()]),
    },
  };
}

async function requireEmpty(rpc: Rpc, sectionId: string) {
  for (const archived of [false, true]) {
    const page = await rpc.request("thread/list", {
      sectionId,
      archived,
      limit: 1,
      modelProviders: [],
      sortKey: "section_position",
      useStateDbOnly: true,
      sourceKinds: [
        "cli",
        "vscode",
        "appServer",
        "exec",
        "subAgent",
        "subAgentReview",
        "subAgentCompact",
        "subAgentThreadSpawn",
        "subAgentOther",
        "unknown",
      ],
    });
    check(
      Array.isArray(page.data) && !page.data.length && page.nextCursor === null,
      "В группе ещё могут быть чаты, в том числе архивные. Сначала перенеси их.",
    );
  }
}

export async function manageThread(
  rpc: Rpc,
  t: ThreadRecord,
  snapshot: Snapshot,
  request: ManagementRequest,
  beforeWrite: () => void,
): Promise<ManagementResult> {
  const { view } = snapshot;
  const { action, revision } = request;
  check(
    view.projectId === request.projectId && view.threadId === t.id && view.revision === revision,
  );
  check(view.editable, "Сейчас нельзя изменить этот чат. Проверь, где и какая работа идёт.");
  const threadId = t.codexThreadId;
  const receipt = { threadId: t.id, projectId: t.projectId, kind: action.kind };
  switch (action.kind) {
    case "turnEffort": {
      check(view.tab === "turn" && t.activeTurnId && view.efforts.includes(action.effort));
      beforeWrite();
      const result = await rpc.request("turn/settings/update", {
        threadId,
        turnId: t.activeTurnId,
        effort: action.effort,
      });
      valid(result.status === "applied" || result.status === "targetUnavailable");
      return { ...receipt, turnUpdate: result.status, effort: action.effort };
    }
    case "readState": {
      check(view.tab === "overview" && snapshot.readRevision && view.read !== action.read);
      beforeWrite();
      const result = await rpc.request("thread/readState/update", {
        threadId,
        expectedRevision: snapshot.readRevision,
        operation: { type: action.read ? "read" : "unread" },
      });
      valid(readMarker(result.readState)?.read === action.read);
      return { ...receipt, read: action.read };
    }
    case "addTopic": {
      check(
        view.tab === "related" &&
          view.topics &&
          view.topics.length < 12 &&
          !view.topics.some((tag) => tag.name === action.name),
      );
      beforeWrite();
      const reply = await rpc.request("thread/attachment/add", {
        threadId,
        attachmentType: topicType,
        identityKey: action.name,
        payload: {},
      });
      const parsed = topicRow.safeParse(reply.attachment);
      valid(
        (reply.outcome === "created" || reply.outcome === "existing") &&
          parsed.success &&
          object(reply.attachment).identityKey === action.name,
      );
      return receipt;
    }
    case "removeTopic": {
      const name =
        view.tab === "related" && view.topics?.find((item) => item.token === action.token)?.name;
      check(name);
      beforeWrite();
      await rpc.request("thread/attachment/remove", {
        threadId,
        attachmentType: topicType,
        identityKey: name,
      });
      return receipt;
    }
    case "memory": {
      check(view.tab === "memory");
      beforeWrite();
      await rpc.request("thread/memoryMode/set", {
        threadId,
        mode: action.enabled ? "enabled" : "disabled",
      });
      return { ...receipt, enabled: action.enabled };
    }
    case "skill": {
      const path = snapshot.skills?.get(action.token);
      check(
        view.tab === "skills" &&
          path &&
          view.items.some((s) => s.token === action.token && s.enabled !== action.enabled),
      );
      beforeWrite();
      const response = await rpc.request("skills/config/write", { path, enabled: action.enabled });
      valid(typeof response.effectiveEnabled === "boolean");
      return { ...receipt, enabled: response.effectiveEnabled };
    }
    case "terminate": {
      const processId = snapshot.processes?.get(action.token);
      check(view.tab === "processes" && processId);
      beforeWrite();
      const { terminated } = await rpc.request("thread/backgroundTerminals/terminate", {
        threadId,
        processId,
      });
      valid(typeof terminated === "boolean");
      return { ...receipt, terminated };
    }
  }
  check(view.tab === "sections");
  const target =
    "sectionId" in action ? view.sections.find((s) => s.id === action.sectionId) : undefined;
  if (action.kind === "move") {
    check(action.sectionId === null || target);
    check(action.sectionId !== view.selected, "Чат уже в этой группе.");
    beforeWrite();
    await rpc.request("thread/section/move", { threadId, sectionId: action.sectionId });
    return { ...receipt, section: target ?? null };
  }
  if (action.kind !== "createSection")
    check(target && !target.reserved, "Встроенную группу Codex изменять нельзя.");
  if (action.kind === "removeSection") {
    check(action.sectionId !== view.selected, "Сначала перенеси этот чат из группы.");
    await requireEmpty(rpc, action.sectionId);
    beforeWrite();
    await rpc.request("threadSection/delete", { sectionId: action.sectionId });
    return receipt;
  }
  const name = action.name.toLocaleLowerCase();
  check(
    name !== "pinned" && !view.sections.some((s) => s.name.toLocaleLowerCase() === name),
    "Группа с таким именем уже существует.",
  );
  beforeWrite();
  const updated =
    action.kind === "createSection"
      ? await rpc.request("threadSection/create", { name: action.name })
      : await rpc.request("threadSection/update", {
          sectionId: action.sectionId,
          name: action.name,
        });
  const section = chatSection(updated.section);
  valid(
    section &&
      section.name === action.name &&
      (action.kind === "createSection"
        ? !view.sections.some((s) => s.id === section.id)
        : section.id === action.sectionId),
  );
  return { ...receipt, section };
}
