import { PassThrough } from "node:stream";
import { HubError, type NotebookLink } from "@codex-web/shared";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { GptService } from "./gpt.js";
import type { Sessions } from "./sessions.js";
import { visibleCodexThreadSql } from "./thread-visibility.js";

const normalized = (text: string) => text.normalize("NFKC").toLocaleLowerCase("ru");
export function searchSnippet(text: string, query: string) {
  const at = normalized(text).indexOf(normalized(query));
  if (at < 0) return null;
  const start = Math.max(0, at - 70);
  return (
    (start ? "…" : "") + text.slice(start, start + 320) + (text.length > start + 320 ? "…" : "")
  );
}
export function registerContentSearch(app: FastifyInstance, sessions: Sessions, gpt: GptService) {
  app.get("/api/workspace/search/native", async (req, reply) => {
    const scope = z
      .string()
      .regex(/^[a-zA-Z0-9_-]{1,100}$/)
      .optional();
    const query = z
      .object({ q: z.string().trim().min(2).max(120), projectId: scope, threadId: scope })
      .parse(req.query);
    const stream = new PassThrough();
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 24000);
    reply.raw.once("close", () => controller.abort());
    const send = (value: unknown) => {
      if (!stream.destroyed && !controller.signal.aborted)
        stream.write(JSON.stringify(value) + "\n");
    };
    void searchNative(sessions, query, controller.signal, send)
      .then((truncated) => send({ done: true, truncated }))
      .catch(() => send({ unavailable: true }))
      .finally(() => {
        clearTimeout(timeout);
        stream.end();
      });
    return reply
      .type("application/x-ndjson")
      .header("X-Content-Type-Options", "nosniff")
      .header("X-Accel-Buffering", "no")
      .header("Cache-Control", "no-store, no-transform")
      .send(stream);
  });
  app.get("/api/workspace/search", async (req) => {
    const q = z
      .object({
        q: z.string().trim().min(2).max(120),
        client: z.enum(["codex", "gpt"]).default("codex"),
        threadId: z
          .string()
          .regex(/^[a-zA-Z0-9_-]{1,100}$/)
          .optional(),
        projectId: z
          .string()
          .regex(/^[a-zA-Z0-9_-]{1,100}$/)
          .optional(),
        kind: z.enum(["all", "messages", "records", "files"]).default("all"),
        limit: z.coerce.number().int().min(1).max(100).default(40),
        offset: z.coerce.number().int().min(0).max(1000000).default(0),
        revision: z.string().max(100).optional(),
      })
      .parse(req.query);
    const items: { target: NotebookLink; snippet: string }[] = [];
    if (q.threadId && q.client === "gpt") {
      gpt.authorize();
      gpt.library.assertExists("thread", q.threadId);
      const snapshot = await gpt.historyCache.snapshot(q.threadId);
      gpt.authorize();
      gpt.library.assertExists("thread", q.threadId);
      if (q.revision && q.revision !== snapshot.revision)
        throw new HubError(409, "RESULTS_CHANGED", "История изменилась.");
      const records: { target: NotebookLink; text: string; stamp: number }[] = [];
      if (q.kind === "all" || q.kind === "messages") {
        for (const message of snapshot.items) {
          if (message.phase === "commentary") continue;
          records.push({
            target: {
              client: "gpt",
              kind: "thread",
              id: q.threadId,
              threadId: q.threadId,
              messageId: message.id,
              title: message.role === "user" ? "Ваше сообщение" : "Ответ GPT",
              availability: "unknown",
            },
            text: message.text,
            stamp: message.createdAt,
          });
        }
      }
      if (q.kind === "all" || q.kind === "files") {
        for (const result of gpt.resultIndex(q.threadId, snapshot).items) {
          if (!["file", "artifact", "image"].includes(result.type)) continue;
          records.push({
            target: {
              client: "gpt",
              kind: "result",
              id: result.id,
              threadId: q.threadId,
              ...(result.turnId ? { messageId: result.turnId } : {}),
              title: result.title,
              availability: "unknown",
            },
            text: result.title,
            stamp: Date.parse(result.createdAt) / 1000,
          });
        }
      }
      records.reverse();
      records.sort((a, b) => b.stamp - a.stamp);
      const batch = records.slice(q.offset, q.offset + 500);
      let scanned = 0;
      for (const record of batch) {
        scanned++;
        const snippet = searchSnippet(record.text, q.q);
        if (snippet !== null) items.push({ target: record.target, snippet });
        if (items.length >= q.limit) break;
      }
      return {
        items,
        nextOffset: q.offset + scanned < records.length ? q.offset + scanned : null,
        revision: snapshot.revision,
        coverage:
          "Сообщения и названия файлов/изображений Results текущей ветки выбранного чата ChatGPT",
        scanned,
      };
    }
    const db = sessions.store.db;
    // Each explicit page scans a bounded number of existing public records. No native writer,
    // filesystem traversal, background chat crawling or hidden tool/reasoning payloads.
    const filters: string[] = [],
      bindings: (string | number)[] = [];
    if (q.threadId) {
      filters.push("threadId=? AND client='codex'");
      bindings.push(q.threadId);
    } else if (q.projectId) {
      filters.push("projectId=? AND client=?");
      bindings.push(q.projectId, q.client);
    }
    if (q.kind === "messages") filters.push("kind='thread'");
    if (q.kind === "records") filters.push("kind IN ('note','task','plan','report')");
    if (q.kind === "files") filters.push("kind='result'");
    const sql = `SELECT * FROM (
    SELECT id,'note' kind,COALESCE(json_extract(scope,'$.client'),'codex') client,json_extract(scope,'$.projectId') projectId,title,body,NULL threadId,NULL messageId,updatedAt stamp FROM workspace_notes
    UNION ALL SELECT id,'task',COALESCE(json_extract(scope,'$.client'),'codex'),json_extract(scope,'$.projectId'),title,body,NULL,NULL,updatedAt FROM workspace_tasks
    UNION ALL SELECT id,'plan',json_extract(scope,'$.client'),json_extract(scope,'$.projectId'),json_extract(value,'$.title'),search,NULL,NULL,updatedAt FROM project_plans
    UNION ALL SELECT id,'report',json_extract(scope,'$.client'),json_extract(scope,'$.projectId'),title,body,NULL,NULL,createdAt FROM project_reports
    UNION ALL SELECT m.id,'thread','codex',t.projectId,t.title,m.text,m.threadId,m.id,CAST(unixepoch(m.createdAt)*1000 AS INTEGER) FROM messages m JOIN threads t ON t.id=m.threadId WHERE m.role IN ('user','assistant') AND m.phase NOT IN ('analysis','reasoning')
    UNION ALL SELECT r.id,'result','codex',t.projectId,r.title,'',r.threadId,NULL,CAST(unixepoch(r.createdAt)*1000 AS INTEGER) FROM results r JOIN threads t ON t.id=r.threadId WHERE r.type IN ('file','artifact','image')
   ) ${filters.length ? "WHERE " + filters.join(" AND ") : ""} ORDER BY stamp DESC,kind,id LIMIT 501 OFFSET ?`;
    const rows = db.prepare(sql).all(...bindings, q.offset) as Record<string, any>[];
    let scanned = 0;
    for (const row of rows.slice(0, 500)) {
      scanned++;
      const snippet = searchSnippet(String(row.title ?? "") + "\n" + String(row.body ?? ""), q.q);
      if (snippet === null) continue;
      items.push({
        target: {
          client: row.client,
          kind: row.kind,
          id: row.kind === "thread" ? row.threadId : row.id,
          title: row.title ?? "Без названия",
          ...(row.projectId ? { projectId: row.projectId } : {}),
          ...(row.threadId ? { threadId: row.threadId } : {}),
          ...(row.messageId ? { messageId: row.messageId } : {}),
          availability: "unknown",
        },
        ...(row.kind === "thread" &&
        sessions.store.thread(String(row.threadId)).historyMode === "saved"
          ? { archive: true }
          : {}),
        snippet,
      });
      if (items.length >= q.limit) break;
    }
    return {
      items,
      nextOffset: rows.length > scanned ? q.offset + scanned : null,
      scanned,
      coverage: q.threadId
        ? "Сохранённые сообщения и названия файлов/изображений Results этого чата Codex"
        : `${q.projectId ? "Только выбранный проект. " : ""}Заметки, задачи, планы, отчёты, сохранённые сообщения и названия файлов/изображений Results Codex. История GPT ищется в выбранном чате.`,
    };
  });
}

const hitSchema = z.object({
  thread: z.object({
    id: z.string(),
    cwd: z.string(),
    ephemeral: z.boolean().optional(),
    parentThreadId: z.string().nullish(),
  }),
  snippet: z.string(),
});
const matchSchema = z.object({
  turnId: z.string().min(1),
  itemId: z.string().min(1),
  snippet: z.string(),
});

// Search can read existing, visible account threads only. A native hit never
// imports a new project, acquires a writer, or rebinds a saved archive.
async function searchNative(
  sessions: Sessions,
  query: { q: string; projectId?: string; threadId?: string },
  signal: AbortSignal,
  send: (item: unknown) => void,
) {
  const visible = sessions.store.db.prepare(
    `SELECT t.id FROM threads t WHERE t.codexThreadId=? AND t.diagnostic=0
      AND COALESCE(t.historyMode,'') <> 'saved' AND ${visibleCodexThreadSql}`,
  );
  const selected = query.threadId ? sessions.thread(query.threadId) : undefined;
  if (selected && !visible.get(selected.codexThreadId)) return false;
  const projects = sessions.catalog
    .projects()
    .filter(
      (p) =>
        p.enabled &&
        (!selected || p.id === selected.projectId) &&
        (!query.projectId || p.id === query.projectId) &&
        !sessions.catalog.isServerArchived(p),
    );
  const machines = new Map(projects.map((p) => [p.machineId, p.id]));
  let count = 0,
    limited = false,
    unavailable = false;
  const seen = new Set<string>();
  for (const [machineId, projectId] of machines) {
    signal.throwIfAborted();
    try {
      const machine = sessions.catalog.machine(machineId);
      const rpc = await sessions.historySearchClient(projectId);
      const allowed = (nativeId: string, cwd?: string) => {
        sessions.authorizeInspection();
        const row = visible.get(nativeId);
        if (!row) return;
        const thread = sessions.thread(String(row.id));
        const project = projects.find(
          (p) => p.id === thread.projectId && p.machineId === machineId,
        );
        if (
          !project ||
          (selected && thread.id !== selected.id) ||
          (cwd &&
            sessions.catalog.pathKey(machine, sessions.catalog.absolute(machine, cwd)) !==
              sessions.catalog.pathKey(
                machine,
                thread.workingDirectory || project.workingDirectory,
              ))
        )
          return;
        return {
          client: "codex",
          kind: "thread",
          projectId: thread.projectId,
          threadId: thread.id,
          id: thread.id,
          title: thread.title,
          availability: "unknown",
        } satisfies NotebookLink;
      };
      if (selected) {
        if (!allowed(selected.codexThreadId)) continue;
        const result = await rpc.request("thread/searchOccurrences", {
          threadId: selected.codexThreadId,
          searchTerm: query.q,
          limit: 80,
        });
        signal.throwIfAborted();
        const target = allowed(selected.codexThreadId);
        if (target && Array.isArray(result.data)) {
          for (const entry of result.data) {
            const parsed = matchSchema.safeParse(entry);
            if (!parsed.success || seen.has(parsed.data.itemId)) continue;
            const { turnId, itemId, snippet } = parsed.data;
            seen.add(itemId);
            send({
              target: { ...target, turnId, messageId: itemId },
              snippet: snippet.slice(0, 480),
            });
          }
        }
        return Boolean(result.nextCursor);
      }
      const receive = (data: unknown[]) => {
        for (const entry of data) {
          if (signal.aborted || count >= 80) {
            limited = true;
            break;
          }
          const hit = hitSchema.safeParse(entry);
          if (!hit.success) continue;
          const { thread, snippet } = hit.data;
          if (!thread.cwd || thread.ephemeral || thread.parentThreadId || seen.has(thread.id))
            continue;
          // EventEmitter invokes partial callbacks outside the request promise.
          try {
            const target = allowed(thread.id, thread.cwd);
            if (!target) continue;
            seen.add(thread.id);
            count++;
            send({ target, snippet: snippet.slice(0, 480) });
          } catch {
            unavailable = true;
          }
        }
      };
      let cursor: unknown;
      for (let page = 0; page < 4; page++) {
        signal.throwIfAborted();
        const params = {
          searchTerm: query.q,
          currentAccountOnly: true,
          archived: false,
          limit: 40,
          ...(cursor ? { cursor } : {}),
        };
        const result = await rpc.searchThreads(params, signal, receive).catch(async (error) => {
          if (!(error instanceof HubError) || error.code !== "CODEX_METHOD_UNSUPPORTED")
            throw error;
          const fallback = await rpc.request("thread/search", params);
          if (Array.isArray(fallback.data)) receive(fallback.data);
          return fallback;
        });
        cursor = result.nextCursor;
        if (!cursor || count >= 80) break;
      }
      limited ||= !!cursor;
    } catch {
      unavailable = true;
    }
  }
  if (unavailable) send({ unavailable: true });
  return limited;
}
