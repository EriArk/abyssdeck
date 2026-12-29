import { createHash } from "node:crypto";
import type { CodexClient } from "@codex-web/codex";
import { chatQuestionReplies, chatQuestions, HubError, NotSubmittedError } from "@codex-web/shared";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Sessions } from "./sessions.js";
import type { Store, ThreadRecord } from "./store.js";

type Input = Record<string, unknown>[];
type Submission = { id: string; clientUserMessageId: string; input: Input };
const orderChanged = () =>
  new HubError(409, "QUEUE_CHANGED", "Очередь изменилась. Проверь порядок сообщений.");
const reorderUnsupported = () =>
  new HubError(501, "CODEX_METHOD_UNSUPPORTED", "Этот Codex не поддерживает изменение порядка.");
const obj = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
// Compare queue content, not native JSON property order or transport metadata.
// add/list may serialize the same submission differently; input array order and
// every input field still participate so concurrent edits cannot be overwritten.
const digest = (v: Submission) =>
  createHash("sha256")
    .update(
      JSON.stringify(
        { id: v.id, clientUserMessageId: v.clientUserMessageId, input: v.input },
        (_, value) =>
          value && typeof value === "object" && !Array.isArray(value)
            ? Object.fromEntries(
                Object.keys(value)
                  .sort()
                  .map((key) => [key, value[key]]),
              )
            : value,
      ),
    )
    .digest("hex");
export class QueueService {
  private locks = new Set<string>();
  private reorderUnavailable = new WeakSet<CodexClient>();
  constructor(
    private sessions: Sessions,
    private store: Store,
  ) {
    store.db
      .prepare(
        "UPDATE queue_transfers SET state=CASE WHEN state='enqueue_pending' THEN 'enqueue_unknown' ELSE 'unknown' END WHERE state IN ('pending','enqueue_pending')",
      )
      .run();
    this.recoverConfirmedSteers();
  }
  /** Older releases persisted the Steer ACK but not its user message. Recover
   * that historical projection from the exact receipt/event, never by sending
   * again or by attaching it to whatever turn happens to be active now. */
  private recoverConfirmedSteers() {
    const rows = this.store.db
      .prepare(
        "SELECT threadId,value FROM queue_transfers WHERE state='steered' AND NOT EXISTS (SELECT 1 FROM messages WHERE messages.threadId=queue_transfers.threadId AND messages.id=json_extract(queue_transfers.value, '$.clientUserMessageId'))",
      )
      .all();
    for (const row of rows) {
      const q = JSON.parse(String(row.value)) as Submission;
      const ack = this.store.db
        .prepare(
          "SELECT seq,createdAt,turnId FROM events WHERE threadId=? AND type='queue.changed' AND json_extract(payload,'$.action')='steer' AND json_extract(payload,'$.clientMessageId')=? ORDER BY seq LIMIT 1",
        )
        .get(String(row.threadId), q.clientUserMessageId);
      if (!ack) continue;
      const text = this.public(String(row.threadId), q, "steered").text;
      this.store.db
        .prepare(
          "INSERT INTO messages VALUES(?,?,?, 'user','',?,?,?,?) ON CONFLICT(threadId,id) DO NOTHING",
        )
        .run(
          String(row.threadId),
          q.clientUserMessageId,
          ack.turnId == null ? null : String(ack.turnId),
          text,
          Number(ack.seq),
          Number(ack.seq),
          String(ack.createdAt),
        );
    }
  }
  private async locked<T>(id: string, fn: () => Promise<T>): Promise<T> {
    if (this.locks.has(id)) throw new HubError(409, "QUEUE_BUSY", "Дождись обновления очереди");
    if (this.store.thread(id).historyMode === "saved")
      throw new HubError(
        409,
        "NATIVE_HISTORY_UNAVAILABLE",
        "Серверный архив доступен только для чтения.",
      );
    this.locks.add(id);
    try {
      return await this.sessions.withThreadWrite(id, fn);
    } finally {
      this.locks.delete(id);
    }
  }
  private changed(id: string, details: Record<string, unknown> = {}) {
    this.sessions.emit("event", this.store.append(id, "queue.changed", details));
  }
  /** Scheduled work waits behind the existing queue and shares its mutation lock. */
  async whenEmpty<T>(id: string, send: () => Promise<T>): Promise<T> {
    return this.locked(id, async () => {
      const { native: queue } = await this.native(id);
      if (
        queue.length ||
        this.store.db
          .prepare("SELECT 1 FROM queue_transfers WHERE threadId=? AND state<>'steered' LIMIT 1")
          .get(id)
      )
        throw new HubError(409, "QUEUE_BUSY", "Ожидает сообщений в очереди.");
      return send();
    });
  }
  private async native(id: string) {
    const thread = this.store.thread(id);
    const source = this.queueSource(thread);
    const rpc = await this.sessions.queueClient(id);
    const native = await this.readNative(rpc, thread.codexThreadId);
    // Never reconcile receipts or use a list from a previous binding.
    if (source !== this.queueSource(this.store.thread(id))) throw orderChanged();
    return { thread, rpc, native, source };
  }
  private async readNative(rpc: CodexClient, threadId: string): Promise<Submission[]> {
    const response = await rpc.request("thread/queue/list", {
      threadId,
      limit: 100,
    });
    if (!Array.isArray(response.data))
      throw new HubError(
        501,
        "CODEX_METHOD_UNSUPPORTED",
        "Этот Codex не предоставляет очередь сообщений",
      );
    if (response.nextCursor)
      throw new HubError(
        409,
        "QUEUE_LIMIT",
        "Слишком много сообщений в очереди. Открой очередь в Codex",
      );
    const ids = new Set<string>();
    return response.data.map((v) => {
      const q = obj(v);
      if (
        typeof q.id !== "string" ||
        !q.id ||
        ids.has(q.id) ||
        typeof q.clientUserMessageId !== "string" ||
        !Array.isArray(q.input)
      )
        throw new HubError(502, "INVALID_QUEUE_RESPONSE", "Codex вернул непонятный формат очереди");
      ids.add(q.id);
      return { id: q.id, clientUserMessageId: q.clientUserMessageId, input: q.input as Input };
    });
  }
  private queueSource(t: ThreadRecord) {
    if (t.historyMode === "saved" || t.archived)
      throw new HubError(409, "THREAD_ARCHIVED", "В архиве нет активной очереди.");
    const project = this.sessions.project(t.projectId);
    const library = this.sessions.catalog.library;
    const folder = library.get("project", t.projectId);
    const chat = library.get("thread", t.codexThreadId);
    if (
      chat?.archived ||
      chat?.deleted ||
      folder?.archived ||
      folder?.deleted ||
      this.sessions.catalog.isServerArchived(project)
    )
      throw new HubError(409, "THREAD_ARCHIVED", "В архиве нет активной очереди.");
    return JSON.stringify([
      this.sessions.executionBinding,
      t.id,
      t.projectId,
      project.machineId,
      project.sourceId,
      project.workingDirectory,
      t.codexThreadId,
      t.workingDirectory || project.workingDirectory,
    ]);
  }
  /** Only the native list owns ordering. Receipts add state to the matching
   * submission, or remain separately visible while awaiting the user event. */
  private entries(id: string, native: Submission[]) {
    const held = new Map(
      this.store.db
        .prepare("SELECT id,value,state FROM queue_transfers WHERE threadId=?")
        .all(id)
        .map(
          (v) =>
            [
              String(v.id),
              { submission: JSON.parse(String(v.value)) as Submission, state: String(v.state) },
            ] as const,
        ),
    );
    const queued = native.map((q) => {
      // A queue/changed notification can arrive before the add response. At
      // that point the Hub transfer is still keyed by the client message ID.
      const key =
        held.get(q.clientUserMessageId)?.state === "enqueue_pending" ? q.clientUserMessageId : q.id;
      const receipt = held.get(key);
      if (receipt && receipt.submission.clientUserMessageId !== q.clientUserMessageId)
        throw orderChanged();
      held.delete(key);
      return { submission: q, state: receipt?.state ?? "queued", revision: digest(q) };
    });
    return { queued, held };
  }
  private orderRevision(
    source: string,
    rpc: CodexClient,
    { queued, held }: ReturnType<QueueService["entries"]>,
  ) {
    if (queued.length < 2 || queued.length > 100 || this.reorderUnavailable.has(rpc)) return;
    const unresolved = new Set(Array.from(held.values(), (v) => v.submission.clientUserMessageId));
    if (
      queued.some(
        ({ state, submission }) =>
          state !== "queued" ||
          unresolved.has(submission.clientUserMessageId) ||
          submission.id.length > 100,
      )
    )
      return;
    return createHash("sha256")
      .update(JSON.stringify([source, queued.map((q) => q.revision)]))
      .digest("hex");
  }
  private held(id: string, qid: string) {
    const row = this.store.db
      .prepare("SELECT value,state FROM queue_transfers WHERE threadId=? AND id=?")
      .get(id, qid);
    return row
      ? { submission: JSON.parse(String(row.value)) as Submission, state: String(row.state) }
      : undefined;
  }
  private public(id: string, q: Submission, state = "queued", revision = digest(q)) {
    const content = q.input.filter((v) => v.type === "text").map((v) => String(v.text ?? ""));
    const files = this.store.db
      .prepare("SELECT * FROM attachments WHERE threadId=? AND messageId=?")
      .all(id, q.clientUserMessageId)
      .map((v) => this.store.attachmentPublic(v));
    return {
      id: q.id,
      text: content[0] ?? "",
      revision,
      state,
      attachments: files,
      otherInputs: Math.max(
        0,
        q.input.length - 1 - files.filter((f) => f.image).length - (files.length ? 1 : 0),
      ),
    };
  }
  async list(id: string) {
    try {
      const { native, rpc, source } = await this.native(id);
      this.store.db
        .prepare(
          "DELETE FROM queue_transfers WHERE threadId=? AND state IN ('queued','steered') AND EXISTS (SELECT 1 FROM messages WHERE messages.threadId=queue_transfers.threadId AND messages.id=json_extract(queue_transfers.value, '$.clientUserMessageId'))",
        )
        .run(id);
      for (const q of native)
        this.store.db
          .prepare(
            "UPDATE queue_transfers SET id=?,value=?,state='queued' WHERE threadId=? AND id=? AND state='enqueue_unknown'",
          )
          .run(q.id, JSON.stringify(q), id, q.clientUserMessageId);
      const entries = this.entries(id, native);
      return {
        available: true,
        orderRevision: this.orderRevision(source, rpc, entries),
        items: [
          ...entries.queued.map(({ submission, state, revision }) =>
            this.public(id, submission, state, revision),
          ),
          // Queue consumption and the matching user event are independent.
          // Keep the acknowledgement visible throughout that gap, including Steer.
          ...Array.from(entries.held.values(), ({ submission, state }) =>
            this.public(id, submission, state === "queued" ? "accepted" : state),
          ),
        ],
        canSteer: await this.sessions.owns(id),
      };
    } catch (error) {
      if (error instanceof HubError && error.code === "THREAD_ARCHIVED")
        return { available: false, items: [], canSteer: false };
      if (error instanceof HubError && error.code === "CODEX_METHOD_UNSUPPORTED")
        return { available: false, items: [], canSteer: false, message: error.message };
      throw error;
    }
  }
  async reorder(id: string, orderRevision: string, queuedSubmissionIds: string[]) {
    let submitted = false;
    try {
      return await this.locked(id, async () => {
        const { thread, source, rpc, native } = await this.native(id);
        if (this.reorderUnavailable.has(rpc)) throw reorderUnsupported();
        const ids = new Set(queuedSubmissionIds);
        if (
          !orderRevision ||
          ids.size !== queuedSubmissionIds.length ||
          ids.size !== native.length ||
          native.some((q) => !ids.has(q.id)) ||
          this.orderRevision(source, rpc, this.entries(id, native)) !== orderRevision
        )
          throw orderChanged();
        if (native.every((q, index) => q.id === queuedSubmissionIds[index])) return { ok: true };
        // Native validates membership atomically but has no expected-order field.
        // Keep the final check and submit together on the same connection.
        this.sessions.authorizeExecution();
        this.sessions.assertWritable(thread.projectId);
        submitted = true;
        try {
          await rpc.request("thread/queue/reorder", {
            threadId: thread.codexThreadId,
            queuedSubmissionIds,
          });
        } catch (error) {
          if (error instanceof HubError && error.code === "CODEX_METHOD_UNSUPPORTED") {
            this.reorderUnavailable.add(rpc);
            submitted = false;
            throw reorderUnsupported();
          }
          throw error;
        }
        this.changed(id, { action: "reorder" });
        return { ok: true };
      });
    } catch (error) {
      throw submitted ? error : new NotSubmittedError(error);
    }
  }
  async add(id: string, text: string, attachmentIds: string[], clientId: string) {
    return this.locked(id, () => this.addLocked(id, text, attachmentIds, clientId));
  }
  private async addLocked(id: string, text: string, attachmentIds: string[], clientId: string) {
    const { thread: t, rpc, native: queue } = await this.native(id);
    const existing = queue.find((q) => q.clientUserMessageId === clientId);
    if (existing) return this.public(id, existing);
    if (queue.length >= 50) throw new HubError(409, "QUEUE_LIMIT", "В очереди уже 50 сообщений");
    const settings =
      this.store.threadSettings(id) ?? (await this.sessions.capabilities(t.projectId)).defaults;
    const model = (await this.sessions.capabilities(t.projectId)).models.find(
      (m) => m.id === settings.model,
    );
    const mentions = await this.sessions.mentions(id, text, rpc);
    const prepared = await this.sessions.attachments.prepare(
      { ...this.sessions.config, projects: this.sessions.catalog.projects() },
      id,
      attachmentIds,
      model?.supportsImages ?? false,
      model?.supportsAudio,
    );
    const pending: Submission = {
      id: clientId,
      clientUserMessageId: clientId,
      input: [{ type: "text", text }, ...mentions, ...prepared.input],
    };
    try {
      await this.sessions.syncQueueInstructions(id);
      this.sessions.assertWritable(t.projectId);
      this.sessions.attachments.bind(id, clientId, prepared.files);
      this.store.db
        .prepare("INSERT INTO queue_transfers VALUES(?,?,?,'enqueue_pending')")
        .run(id, clientId, JSON.stringify(pending));
      const response = await rpc.request("thread/queue/add", {
        threadId: t.codexThreadId,
        clientUserMessageId: clientId,
        input: pending.input,
      });
      const q = obj(response.queuedSubmission) as unknown as Submission;
      if (!q.id || q.clientUserMessageId !== clientId || !Array.isArray(q.input))
        throw new HubError(502, "INVALID_QUEUE_RESPONSE", "Очередь не подтвердила сообщение");
      this.store.db
        .prepare("UPDATE queue_transfers SET id=?,value=?,state='queued' WHERE threadId=? AND id=?")
        .run(q.id, JSON.stringify(q), id, clientId);
      this.changed(id);
      return this.public(id, q);
    } catch (error) {
      this.store.db
        .prepare("UPDATE queue_transfers SET state='enqueue_unknown' WHERE threadId=? AND id=?")
        .run(id, clientId);
      this.changed(id);
      throw error;
    } finally {
      prepared.release();
    }
  }
  /** A question answer and its Steer share one admission/queue lock. Browser polling
   * is presentation state, never the authority for delivering an active answer. */
  async reply(id: string, text: string, clientId: string, expectedTurnId: string | null) {
    return this.locked(id, async () => {
      const replies = chatQuestionReplies(text);
      if (!replies)
        throw new HubError(400, "QUESTION_ANSWERS_INVALID", "Непонятный ответ на вопрос.");
      const turns = new Set<string>();
      for (const reply of replies) {
        const [, messageId, index] = JSON.parse(reply.questionItemId);
        const row = this.store.db
          .prepare(
            "SELECT q.value,m.turnId FROM message_questions q JOIN messages m ON m.threadId=q.threadId AND m.id=q.messageId WHERE q.threadId=? AND q.messageId=? AND m.role='assistant'",
          )
          .get(id, messageId);
        if (!row || chatQuestions(JSON.parse(String(row.value)))?.[index]?.title !== reply.question)
          throw new HubError(409, "QUESTION_CHANGED", "Вопрос изменился. Обнови чат.");
        if (row.turnId) turns.add(String(row.turnId));
      }
      const item = await this.addLocked(id, text, [], clientId);
      const turnId = this.store.thread(id).activeTurnId;
      if (
        !turnId ||
        (expectedTurnId && expectedTurnId !== turnId) ||
        turns.size !== 1 ||
        !turns.has(turnId) ||
        !(await this.sessions.owns(id))
      )
        return { delivery: "queued" as const };
      try {
        await this.changeLocked(id, item.id, item.revision, "steer", undefined, turnId);
        return { delivery: "steered" as const };
      } catch (error) {
        // Enqueue was confirmed. Do not invite another send after a lost Steer
        // confirmation; the original queue transfer retains the exact receipt.
        const held = this.held(id, item.id);
        if (held && held.state !== "queued") return { delivery: "uncertain" as const };
        if (
          error instanceof HubError &&
          ["TURN_CHANGED", "THREAD_IN_USE", "QUEUE_CHANGED"].includes(error.code)
        )
          return { delivery: "queued" as const };
        throw error;
      }
    });
  }
  async change(
    id: string,
    qid: string,
    revision: string,
    action: "edit" | "delete" | "steer" | "restore",
    text?: string,
    expectedTurnId?: string,
  ) {
    return this.locked(id, () =>
      this.changeLocked(id, qid, revision, action, text, expectedTurnId),
    );
  }
  private async changeLocked(
    id: string,
    qid: string,
    revision: string,
    action: "edit" | "delete" | "steer" | "restore",
    text?: string,
    expectedTurnId?: string,
  ) {
    const t = this.sessions.thread(id),
      rpc = await this.sessions.queueClient(id);
    const receipt = this.held(id, qid);
    // A queued receipt mirrors native state; it is not a locally held transfer.
    // Re-read before mutations so consumption can never replay accepted input.
    const held = receipt?.state === "queued" ? undefined : receipt;
    if (held?.state === "steered")
      throw new HubError(409, "MESSAGE_ACCEPTED", "Codex уже принял сообщение.");
    if (held && ["pending", "enqueue_pending"].includes(held.state))
      throw new HubError(409, "QUEUE_BUSY", "Steer ещё передаётся");
    const q =
      held?.submission ?? (await this.readNative(rpc, t.codexThreadId)).find((v) => v.id === qid);
    if (!q)
      throw new HubError(
        409,
        "QUEUE_CHANGED",
        "Сообщение уже отправлено или удалено. Очередь обновлена",
      );
    if (digest(q) !== revision)
      throw new HubError(
        409,
        "QUEUE_CHANGED",
        "Сообщение изменилось на другом устройстве. Проверь новую версию",
      );
    if (action === "edit") {
      const input = q.input.map((v) => ({ ...v }));
      const first = input.findIndex((v) => v.type === "text");
      if (first < 0) input.unshift({ type: "text", text });
      else input[first] = { ...input[first], text };
      // Replace the bindings for explicit composer markers only. Never drop
      // an unrelated native attachment when editing an older queued message.
      const previous = String(q.input[first]?.text ?? "");
      if (
        typeof text === "string" &&
        (text.trimStart().startsWith("$") ||
          text.trimStart().startsWith("[$") ||
          text.trimStart().startsWith("[@") ||
          previous.trimStart().startsWith("$") ||
          previous.trimStart().startsWith("[$") ||
          previous.trimStart().startsWith("[@"))
      ) {
        const mentions = await this.sessions.mentions(id, text, rpc);
        for (let i = input.length - 1; i >= 0; i--) {
          const v = input[i]!;
          if (
            (v.type === "skill" && previous.includes("$" + v.name)) ||
            (v.type === "mention" &&
              typeof v.path === "string" &&
              v.path.startsWith("app://") &&
              previous.includes("](" + v.path + ")"))
          )
            input.splice(i, 1);
        }
        input.splice(1, 0, ...mentions);
      }
      if (held)
        this.store.db
          .prepare("UPDATE queue_transfers SET value=? WHERE threadId=? AND id=?")
          .run(JSON.stringify({ ...q, input }), id, qid);
      else {
        await rpc.request("thread/queue/update", {
          threadId: t.codexThreadId,
          queuedSubmissionId: qid,
          input,
        });
        this.store.db
          .prepare(
            "UPDATE queue_transfers SET value=? WHERE threadId=? AND id=? AND state='queued'",
          )
          .run(JSON.stringify({ ...q, input }), id, qid);
      }
    } else if (action === "delete") {
      if (held)
        this.store.db.prepare("DELETE FROM queue_transfers WHERE threadId=? AND id=?").run(id, qid);
      else {
        const result = await rpc.request("thread/queue/delete", {
          threadId: t.codexThreadId,
          queuedSubmissionId: qid,
        });
        if (result.deleted !== true)
          throw new HubError(409, "QUEUE_CHANGED", "Сообщение уже начало выполняться");
      }
    } else if (action === "restore") {
      if (!held) throw new HubError(409, "QUEUE_CHANGED", "Сообщение уже в очереди");
      await this.sessions.syncQueueInstructions(id);
      await rpc.request("thread/queue/add", {
        threadId: t.codexThreadId,
        clientUserMessageId: q.clientUserMessageId,
        input: q.input,
      });
      this.store.db.prepare("DELETE FROM queue_transfers WHERE threadId=? AND id=?").run(id, qid);
    } else {
      // Never attempt to steer a different process or a turn that finished while the UI was open.
      if (!(await this.sessions.owns(id)))
        throw new HubError(
          409,
          "THREAD_IN_USE",
          "Steer доступен для работы, запущенной через сайт. Очередь сохранена в Codex",
        );
      if (held || !expectedTurnId || this.store.thread(id).activeTurnId !== expectedTurnId)
        throw new HubError(
          409,
          "TURN_CHANGED",
          "Текущий ход изменился. Сообщение осталось в очереди",
        );
      this.store.db
        .prepare(
          "INSERT INTO queue_transfers VALUES(?,?,?,'pending') ON CONFLICT(threadId,id) DO UPDATE SET value=excluded.value,state='pending'",
        )
        .run(id, qid, JSON.stringify(q));
      try {
        const deleted = await rpc.request("thread/queue/delete", {
          threadId: t.codexThreadId,
          queuedSubmissionId: qid,
        });
        if (deleted.deleted !== true) {
          this.store.db
            .prepare("DELETE FROM queue_transfers WHERE threadId=? AND id=?")
            .run(id, qid);
          throw new HubError(409, "QUEUE_CHANGED", "Сообщение уже начало выполняться");
        }
        const steered = await rpc.request("turn/steer", {
          threadId: t.codexThreadId,
          expectedTurnId,
          input: q.input,
          clientUserMessageId: q.clientUserMessageId,
        });
        if (steered.turnId !== expectedTurnId)
          throw new HubError(
            502,
            "INVALID_STEER_RESPONSE",
            "Codex не подтвердил направление текущего хода",
          );
        // Retain the accepted receipt even when native omits the matching event.
        this.store.db
          .prepare("UPDATE queue_transfers SET state='steered' WHERE threadId=? AND id=?")
          .run(id, qid);
        // Steer ACK already proves delivery to this exact turn. Native can delay
        // or omit its user event; publish the accepted message now under the same
        // client identity so the later event deduplicates rather than hiding it.
        if (
          !this.store.db
            .prepare("SELECT 1 FROM messages WHERE threadId=? AND id=?")
            .get(id, q.clientUserMessageId)
        ) {
          const accepted = this.public(id, q, "steered");
          this.sessions.emit(
            "event",
            this.store.append(
              id,
              "user.message",
              {
                id: q.clientUserMessageId,
                text: accepted.text,
                attachments: accepted.attachments,
              },
              expectedTurnId,
            ),
          );
        }
      } catch (error) {
        this.store.db
          .prepare("UPDATE queue_transfers SET state='unknown' WHERE threadId=? AND id=?")
          .run(id, qid);
        this.changed(id);
        throw error;
      }
    }
    if (action === "delete" && !held)
      this.store.db.prepare("DELETE FROM queue_transfers WHERE threadId=? AND id=?").run(id, qid);
    this.changed(id, {
      clientMessageId: q.clientUserMessageId,
      action: action === "delete" && held ? "dismissed" : action,
    });
    return { ok: true };
  }
}
export function registerQueue(app: FastifyInstance, sessions: Sessions, store: Store) {
  const service = new QueueService(sessions, store);
  const params = (v: unknown) =>
    z
      .object({ id: z.string().min(1).max(100), qid: z.string().min(1).max(100).optional() })
      .parse(v);
  app.get("/api/threads/:id/queue", async (req) => service.list(params(req.params).id));
  app.post("/api/threads/:id/question-reply", async (req) => {
    const { id } = params(req.params),
      body = z
        .object({
          text: z.string().trim().min(1).max(32000),
          clientId: z.string().uuid(),
          expectedTurnId: z.string().min(1).max(100).nullable(),
        })
        .strict()
        .parse(req.body);
    return store.once("question-reply:" + id, body.clientId, body, () =>
      service.reply(id, body.text, body.clientId, body.expectedTurnId),
    );
  });
  app.post("/api/threads/:id/queue", async (req) => {
    const { id } = params(req.params),
      body = z
        .object({
          text: z.string().trim().max(32000),
          attachments: z.array(z.string().uuid()).max(8).default([]),
          clientId: z.string().uuid(),
        })
        .strict()
        .refine((v) => v.text.length || v.attachments.length)
        .parse(req.body);
    return store.once("queue:" + id, body.clientId, body, () =>
      service.add(id, body.text, body.attachments, body.clientId),
    );
  });
  app.post("/api/threads/:id/queue/reorder", async (req) => {
    const { id } = params(req.params);
    const body = z
      .object({
        orderRevision: z.string().regex(/^[a-f0-9]{64}$/),
        queuedSubmissionIds: z.array(z.string().min(1).max(100)).min(2).max(100),
      })
      .strict()
      .parse(req.body);
    const key = z.string().uuid().parse(req.headers["idempotency-key"]);
    return store.once(`queue-reorder:${id}`, key, body, () =>
      service.reorder(id, body.orderRevision, body.queuedSubmissionIds),
    );
  });
  app.post("/api/threads/:id/queue/:qid", async (req) => {
    const { id, qid } = params(req.params),
      body = z
        .object({
          revision: z.string().length(64),
          action: z.enum(["edit", "delete", "steer", "restore"]),
          text: z.string().max(32000).optional(),
          expectedTurnId: z.string().min(1).max(100).optional(),
        })
        .strict()
        .refine((v) => v.action !== "edit" || !!v.text?.trim())
        .parse(req.body);
    const key = z.string().uuid().parse(req.headers["idempotency-key"]);
    return store.once("queue-action:" + id + ":" + qid, key, body, () =>
      service.change(id, qid!, body.revision, body.action, body.text, body.expectedTurnId),
    );
  });
  return service;
}
