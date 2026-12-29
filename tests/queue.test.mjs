import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { QueueService, registerQueue } from "../apps/hub/dist/queue.js";
import { Sessions } from "../apps/hub/dist/sessions.js";
import { Store } from "../apps/hub/dist/store.js";
import Fastify from "../apps/hub/node_modules/fastify/fastify.js";
import { configSchema, HubError, questionReplyText } from "../packages/shared/dist/index.js";
import { capabilityReply } from "./fixtures.mjs";

class Rpc extends EventEmitter {
  closed = false;
  queue = [];
  calls = [];
  loseSteer = false;
  deleteLost = false;
  async initialize() {
    return {};
  }
  async request(method, p) {
    this.calls.push({ method, p });
    const caps = capabilityReply(method);
    if (caps) return caps;
    if (method === "account/read") return { account: {} };
    if (method === "thread/start") return { thread: { id: randomUUID() } };
    if (method === "turn/start") {
      const turn = { id: randomUUID(), status: "inProgress" };
      this.emit("notification", "turn/started", { threadId: p.threadId, turn });
      return { turn };
    }
    if (method === "thread/queue/list") return { data: this.queue };
    if (method === "thread/queue/reorder") {
      const byId = new Map(this.queue.map((q) => [q.id, q]));
      assert.deepEqual(p.queuedSubmissionIds.toSorted(), [...byId.keys()].sort());
      this.queue = p.queuedSubmissionIds.map((id) => byId.get(id));
      return {};
    }
    if (method === "thread/queue/add") {
      // Native QueuedSubmission field order from the generated protocol.
      const q = { id: randomUUID(), input: p.input, clientUserMessageId: p.clientUserMessageId };
      this.queue.push(q);
      return { queuedSubmission: q };
    }
    if (method === "thread/queue/update") {
      const q = this.queue.find((q) => q.id === p.queuedSubmissionId);
      q.input = p.input;
      return { queuedSubmission: q };
    }
    if (method === "thread/queue/delete") {
      if (this.deleteLost) {
        this.queue = [];
        return { deleted: false };
      }
      const before = this.queue.length;
      this.queue = this.queue.filter((q) => q.id !== p.queuedSubmissionId);
      return { deleted: before !== this.queue.length };
    }
    if (method === "turn/steer") {
      if (this.loseSteer) throw new HubError(504, "CODEX_REQUEST_TIMEOUT", "Unconfirmed");
      return { turnId: p.expectedTurnId };
    }
    return {};
  }
  close() {
    this.closed = true;
  }
}

const submission = (text) => ({
  id: randomUUID(),
  clientUserMessageId: randomUUID(),
  input: [{ type: "text", text }],
});

test("native order interleaves external and Hub entries, preserving attachments and separate receipts", async (t) => {
  const f = await setup();
  t.after(() => f.close());
  const { store, sessions, rpc, queue, t: thread } = f;
  const file = await sessions.attachments.put(thread.id, "plan.txt", Buffer.from("Queue fixture"));
  const accepted = await queue.add(thread.id, "Consumed", [], randomUUID());
  rpc.queue = [];
  const a = await queue.add(thread.id, "First", [file.id], randomUUID());
  const b = submission("External");
  b.input.push({ type: "localImage", path: "/private/fixture.png" });
  rpc.queue.push(b);
  const c = await queue.add(thread.id, "Third", [], randomUUID());
  const unknown = submission("Unconfirmed");
  store.db
    .prepare("INSERT INTO queue_transfers VALUES(?,?,?,'unknown')")
    .run(thread.id, unknown.id, JSON.stringify(unknown));
  sessions.owns = async () => false;
  const before = await queue.list(thread.id);
  assert.equal(before.canSteer, false);
  assert.match(before.orderRevision, /^[a-f0-9]{64}$/);
  assert.deepEqual(
    before.items.slice(0, 3).map((v) => v.id),
    [a.id, b.id, c.id],
  );
  assert(!JSON.stringify(before).includes("/private"));
  const receipts = () => store.db.prepare("SELECT * FROM queue_transfers ORDER BY id").all();
  const original = receipts();
  const target = [c.id, b.id, a.id];
  const calls = rpc.calls.length;
  b.input[0] = { text: "External", type: "text" };
  await queue.reorder(thread.id, before.orderRevision, target);
  assert.deepEqual(rpc.calls.slice(calls), [
    { method: "thread/queue/list", p: { threadId: thread.codexThreadId, limit: 100 } },
    {
      method: "thread/queue/reorder",
      p: { threadId: thread.codexThreadId, queuedSubmissionIds: target },
    },
  ]);
  assert.deepEqual(receipts(), original);
  assert.equal(rpc.queue[1], b);
  const after = await new QueueService(sessions, store).list(thread.id);
  assert.notEqual(after.orderRevision, before.orderRevision);
  assert.deepEqual(
    after.items.slice(0, 3).map((v) => v.id),
    target,
  );
  assert.equal(after.items[2].attachments[0].id, file.id);
  assert.equal(after.items[2].revision, a.revision);
  assert.equal(after.items.find((v) => v.id === accepted.id).state, "accepted");
  assert.equal(after.items.find((v) => v.id === unknown.id).state, "unknown");
  assert.equal(
    store
      .events(thread.id)
      .filter((e) => e.type === "queue.changed" && e.payload.action === "reorder").length,
    1,
  );
  await queue.reorder(thread.id, after.orderRevision, target);
  assert.equal(rpc.calls.filter((c) => c.method === "thread/queue/reorder").length, 1);
});

test("a list arriving before add acknowledgement shows the matching entry once at its native position", async (t) => {
  const f = await setup();
  t.after(() => f.close());
  const {
    queue,
    rpc,
    t: { id },
  } = f;
  const first = submission("Same wording");
  const last = submission("Same wording");
  rpc.queue = [first];
  const request = rpc.request.bind(rpc);
  rpc.request = async (method, p) => {
    const response = await request(method, p);
    if (method === "thread/queue/add") {
      rpc.queue.push(last);
      const snapshot = await queue.list(id);
      assert.deepEqual(
        snapshot.items.map((q) => [q.id, q.state]),
        [
          [first.id, "queued"],
          [response.queuedSubmission.id, "enqueue_pending"],
          [last.id, "queued"],
        ],
      );
      assert.equal(snapshot.orderRevision, undefined);
    }
    return response;
  };
  const added = await queue.add(id, "Same wording", [], randomUUID());
  const confirmed = await queue.list(id);
  assert.deepEqual(
    confirmed.items.map((q) => q.id),
    [first.id, added.id, last.id],
  );
  assert(confirmed.orderRevision);
  assert.equal(rpc.calls.filter((v) => v.method === "thread/queue/add").length, 1);
});

test("an in-flight list from a different binding cannot reconcile an uncertain enqueue", async (t) => {
  const f = await setup();
  t.after(() => f.close());
  const {
    queue,
    sessions,
    store,
    rpc,
    t: { id },
  } = f;
  const q = submission("Retain the receipt");
  rpc.queue = [q, submission("Second")];
  const stored = JSON.stringify({ ...q, id: q.clientUserMessageId });
  store.db
    .prepare("INSERT INTO queue_transfers VALUES(?,?,?,'enqueue_unknown')")
    .run(id, q.clientUserMessageId, stored);
  const request = rpc.request.bind(rpc);
  rpc.request = async (method, p) => {
    const response = await request(method, p);
    if (method === "thread/queue/list") sessions.executionBinding = "replacement";
    return response;
  };
  await assert.rejects(queue.list(id), { code: "QUEUE_CHANGED" });
  const row = store.db
    .prepare("SELECT * FROM queue_transfers WHERE threadId=? AND id=?")
    .get(id, q.clientUserMessageId);
  assert.equal(row.state, "enqueue_unknown");
  assert.equal(row.value, stored);
});

test("reorder requires a fresh, unique permutation of the whole native queue on the exact source", async (t) => {
  const f = await setup();
  t.after(() => f.close());
  const {
    queue,
    sessions,
    store,
    rpc,
    t: { id },
  } = f;
  const [a, b, c] = ["a", "b", "c"].map(submission);
  rpc.queue = [a, b, c];
  const { orderRevision } = await queue.list(id);
  const target = [c.id, a.id, b.id];
  const stale = (ids = target, threadId = id) =>
    assert.rejects(queue.reorder(threadId, orderRevision, ids), { code: "QUEUE_CHANGED" });
  const offset = rpc.calls.length;
  await stale([a.id, b.id]);
  await stale([b.id, c.id, c.id]);
  await stale([b.id, c.id, randomUUID()]);
  await stale([...target, randomUUID()]);
  await stale(target, store.createThread("p", randomUUID(), "Other").id);
  sessions.executionBinding = "other-runtime";
  await stale();
  sessions.executionBinding = "";
  rpc.queue = [b, a, c];
  await stale();
  rpc.queue = [a, b];
  await stale();
  rpc.queue = [a, b, c, submission("d")];
  await stale();
  rpc.queue = [a, b, { ...c, clientUserMessageId: randomUUID() }];
  await stale();
  rpc.queue = [
    a,
    b,
    { ...c, input: [...c.input, { type: "skill", name: "tool", path: "fixture" }] },
  ];
  await stale();
  rpc.queue = [a, a, c];
  await assert.rejects(queue.reorder(id, orderRevision, target), {
    code: "INVALID_QUEUE_RESPONSE",
  });
  rpc.queue = [a, b, c];
  store.db
    .prepare("INSERT INTO queue_transfers VALUES(?,?,?,'unknown')")
    .run(id, b.id, JSON.stringify(b));
  const mixed = await queue.list(id);
  assert.equal(mixed.items[1].state, "unknown");
  assert.equal(mixed.orderRevision, undefined);
  await stale();
  const request = rpc.request.bind(rpc);
  rpc.request = async (method, params) => ({
    ...(await request(method, params)),
    nextCursor: "incomplete",
  });
  await assert.rejects(queue.reorder(id, orderRevision, target), { code: "QUEUE_LIMIT" });
  assert(rpc.calls.slice(offset).every((v) => v.method === "thread/queue/list"));
});

test("archive, late handoff and revoked execution refuse reordering without acquiring a writer", async (t) => {
  const f = await setup();
  t.after(() => f.close());
  const {
    rpc,
    queue,
    store,
    sessions,
    t: { id },
  } = f;
  rpc.queue = [submission("one"), submission("two")];
  const { orderRevision } = await queue.list(id);
  const move = () => queue.reorder(id, orderRevision, rpc.queue.map((q) => q.id).reverse());
  const offset = rpc.calls.length;
  store.db.prepare("UPDATE threads SET historyMode='saved' WHERE id=?").run(id);
  assert.equal((await queue.list(id)).available, false);
  await assert.rejects(move(), { code: "NATIVE_HISTORY_UNAVAILABLE" });
  store.db.prepare("UPDATE threads SET historyMode=NULL, archived=1 WHERE id=?").run(id);
  await assert.rejects(move(), { code: "THREAD_ARCHIVED" });
  assert.equal(rpc.calls.length, offset);
  store.db.prepare("UPDATE threads SET archived=0 WHERE id=?").run(id);
  const request = rpc.request.bind(rpc);
  let release = true;
  rpc.request = async (method, p) => {
    const response = await request(method, p);
    if (method === "thread/queue/list") {
      if (release) store.setPreferences({ machineClients: { pc: "desktop" } });
      else
        sessions.authorizeExecution = () => {
          throw new HubError(403, "REVOKED", "Revoked");
        };
    }
    return response;
  };
  await assert.rejects(move(), { code: "MACHINE_RELEASED" });
  release = false;
  store.setPreferences({ machineClients: { pc: "web" } });
  await assert.rejects(move(), { code: "REVOKED" });
  sessions.authorizeExecution = () => {};
  assert(rpc.calls.slice(offset).every((v) => v.method === "thread/queue/list"));
});

test("reorder endpoint serializes with every queue write and never replays acknowledged or uncertain requests", async (t) => {
  const f = await setup();
  const app = Fastify();
  t.after(async () => {
    await app.close();
    await f.close();
  });
  const {
    sessions,
    store,
    rpc,
    t: { id },
  } = f;
  const queue = registerQueue(app, sessions, store);
  app.setErrorHandler((error, _request, response) =>
    response
      .code(error.name === "ZodError" ? 400 : error.statusCode || 500)
      .send({ code: error.code }),
  );
  rpc.queue = [submission("a"), submission("b")];
  const endpoint = `/api/threads/${id}/queue`;
  const get = async () => (await app.inject({ url: endpoint })).json();
  const before = await get();
  const body = {
    orderRevision: before.orderRevision,
    queuedSubmissionIds: before.items.map((q) => q.id).reverse(),
  };
  const post = async (key, payload = body) =>
    app.inject({
      method: "POST",
      url: `${endpoint}/reorder`,
      headers: key ? { "idempotency-key": key } : {},
      payload,
    });
  assert.equal((await post()).statusCode, 400);
  assert.equal((await post(randomUUID(), { ...body, input: [] })).statusCode, 400);
  assert.equal((await post(randomUUID(), { ...body, orderRevision: "invalid" })).statusCode, 400);
  assert.equal((await post(randomUUID(), { ...body, queuedSubmissionIds: [] })).statusCode, 400);
  const request = rpc.request.bind(rpc);
  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
  let lose = false;
  rpc.request = async (method, p) => {
    if (method !== "thread/queue/reorder") return request(method, p);
    entered.resolve();
    await release.promise;
    const result = await request(method, p);
    if (lose) throw new HubError(504, "CODEX_REQUEST_TIMEOUT", "Lost reorder acknowledgement");
    return result;
  };
  const key = randomUUID();
  const inFlight = post(key);
  await Promise.race([entered.promise, inFlight.then((r) => assert.fail(r.body))]);
  try {
    assert.equal((await post(key)).json().code, "COMMAND_PENDING");
    assert.equal((await post(randomUUID())).json().code, "QUEUE_BUSY");
    await assert.rejects(
      queue.whenEmpty(id, async () => assert.fail("unexpected dispatch")),
      { code: "QUEUE_BUSY" },
    );
    await assert.rejects(queue.change(id, before.items[0].id, before.items[0].revision, "delete"), {
      code: "QUEUE_BUSY",
    });
    await assert.rejects(queue.add(id, "blocked", [], randomUUID()), { code: "QUEUE_BUSY" });
  } finally {
    release.resolve();
  }
  assert.deepEqual((await inFlight).json(), { ok: true });
  assert.deepEqual((await post(key)).json(), { ok: true });
  const after = await get();
  const reverse = {
    orderRevision: after.orderRevision,
    queuedSubmissionIds: before.items.map((q) => q.id),
  };
  assert.equal((await post(key, reverse)).json().code, "IDEMPOTENCY_CONFLICT");
  assert.equal((await post(randomUUID())).json().code, "QUEUE_CHANGED");
  lose = true;
  const uncertain = randomUUID();
  assert.equal((await post(uncertain, reverse)).json().code, "CODEX_REQUEST_TIMEOUT");
  assert.equal((await post(uncertain, reverse)).json().code, "COMMAND_OUTCOME_UNKNOWN");
  assert.deepEqual((await get()).items, before.items);
  assert.equal(
    store.db.prepare("SELECT state FROM commands WHERE key=?").get(uncertain).state,
    "unknown",
  );
  assert.equal(rpc.calls.filter((v) => v.method === "thread/queue/reorder").length, 2);
  assert.equal(rpc.calls.filter((v) => v.method === "turn/start").length, 1);
  assert(
    !rpc.calls.some((v) =>
      ["thread/queue/add", "thread/queue/start", "turn/steer", "thread/queue/delete"].includes(
        v.method,
      ),
    ),
  );
});

test("only an explicit unsupported method hides reordering on that native connection", async (t) => {
  const f = await setup();
  t.after(() => f.close());
  const {
    rpc,
    sessions,
    queue,
    t: { id },
  } = f;
  rpc.queue = [submission("first"), submission("second")];
  const { orderRevision, items } = await queue.list(id);
  const request = rpc.request.bind(rpc);
  let unsupported = false;
  let writes = 0;
  rpc.request = async (method, p) => {
    if (method === "thread/queue/reorder") {
      writes++;
      throw unsupported
        ? new HubError(501, "CODEX_METHOD_UNSUPPORTED", "Unsupported")
        : new HubError(502, "CODEX_RPC_ERROR", "Native refusal");
    }
    return request(method, p);
  };
  const move = () => queue.reorder(id, orderRevision, items.map((q) => q.id).reverse());
  await assert.rejects(move(), { code: "CODEX_RPC_ERROR" });
  assert.equal((await queue.list(id)).orderRevision, orderRevision);
  unsupported = true;
  await assert.rejects(move(), { code: "CODEX_METHOD_UNSUPPORTED" });
  const blocked = await queue.list(id);
  assert.equal(blocked.available, true);
  assert.deepEqual(blocked.items, items);
  assert.equal(blocked.orderRevision, undefined);
  await assert.rejects(move(), { code: "CODEX_METHOD_UNSUPPORTED" });
  assert.equal(writes, 2);
  const replacement = new Rpc();
  replacement.queue = rpc.queue;
  sessions.queueClient = async () => replacement;
  assert.equal((await queue.list(id)).orderRevision, orderRevision);
  await move();
  assert.equal(replacement.calls.at(-1).method, "thread/queue/reorder");
});

test("accepted queue messages remain visible across consumption and reopening until the exact user event", async () => {
  const f = await setup();
  try {
    const clientId = randomUUID();
    const item = await f.queue.add(f.t.id, "Second instruction", [], clientId);
    f.rpc.queue = [];
    const reopened = new QueueService(f.sessions, f.store);
    assert.equal((await reopened.list(f.t.id)).items[0].state, "accepted");
    assert.equal((await reopened.list(f.t.id)).items[0].text, "Second instruction");
    await assert.rejects(
      reopened.change(
        f.t.id,
        item.id,
        item.revision,
        "steer",
        undefined,
        f.store.thread(f.t.id).activeTurnId,
      ),
      { code: "QUEUE_CHANGED" },
    );
    f.rpc.emit("notification", "item/started", {
      threadId: f.t.codexThreadId,
      turnId: f.store.thread(f.t.id).activeTurnId,
      item: {
        id: randomUUID(),
        clientId,
        type: "userMessage",
        content: [{ type: "text", text: "Second instruction" }],
      },
    });
    assert.equal((await reopened.list(f.t.id)).items.length, 0);
    assert.equal(f.store.history(f.t.id).messages.filter((m) => m.id === clientId).length, 1);
    assert.equal(f.rpc.calls.filter((c) => c.method === "thread/queue/add").length, 1);
  } finally {
    await f.close();
  }
});
async function setup(instructions = () => null) {
  const root = mkdtempSync(join(tmpdir(), "codex-queue-"));
  const config = configSchema.parse({
    hub: {
      publicBaseUrl: "https://example.test",
      databasePath: join(root, "app.db"),
      resultsPath: join(root, "results"),
    },
    auth: {},
    machines: [{ id: "pc", name: "PC", type: "local-linux", codex: { command: "codex" } }],
    projects: [{ id: "p", name: "P", machineId: "pc", workingDirectory: root }],
  });
  const store = new Store(config.hub.databasePath),
    rpc = new Rpc(),
    sessions = new Sessions(config, store, () => rpc),
    queue = new QueueService(sessions, store);
  sessions.projectInstructions = instructions;
  const t = await sessions.create("p", "Queue test");
  await sessions.startTurn(t.id, "Initial");
  return {
    store,
    rpc,
    sessions,
    queue,
    t,
    close: async () => {
      await sessions.close();
      store.close();
      rmSync(root, { recursive: true });
    },
  };
}

test("background work retires consumed queue entries without any browser queue read", async () => {
  const f = await setup();
  try {
    const clientId = randomUUID();
    await f.queue.add(f.t.id, "Queued work", [], clientId);
    let sends = 0;
    const send = async () => ++sends;
    await assert.rejects(f.queue.whenEmpty(f.t.id, send), { code: "QUEUE_BUSY" });
    f.rpc.queue = [];
    await assert.rejects(f.queue.whenEmpty(f.t.id, send), { code: "QUEUE_BUSY" });
    const other = f.store.createThread("p", "other-native", "Other");
    f.store.append(other.id, "user.message", { id: clientId, text: "Other thread" });
    await assert.rejects(f.queue.whenEmpty(f.t.id, send), { code: "QUEUE_BUSY" });
    f.rpc.emit("notification", "item/started", {
      threadId: f.t.codexThreadId,
      turnId: f.store.thread(f.t.id).activeTurnId,
      item: {
        id: randomUUID(),
        clientId,
        type: "userMessage",
        content: [{ type: "text", text: "Queued work" }],
      },
    });
    const reopened = new QueueService(f.sessions, f.store);
    assert.equal(await reopened.whenEmpty(f.t.id, send), 1);
    assert.equal(sends, 1);
    assert.equal(f.store.history(f.t.id).messages.filter((m) => m.id === clientId).length, 1);
    assert.equal(f.rpc.calls.filter((c) => c.method === "thread/queue/add").length, 1);
    // Unknown mutations remain receipts even when a matching message is present.
    for (const state of ["unknown", "enqueue_unknown"]) {
      f.store.db
        .prepare("INSERT INTO queue_transfers VALUES(?,?,?,?)")
        .run(
          f.t.id,
          randomUUID(),
          JSON.stringify({ id: randomUUID(), clientUserMessageId: clientId, input: [] }),
          state,
        );
    }
    await assert.rejects(reopened.whenEmpty(f.t.id, send), { code: "QUEUE_BUSY" });
    assert.equal(sends, 1);
    assert.equal(
      f.store.db.prepare("SELECT count(*) n FROM queue_transfers WHERE threadId=?").get(f.t.id).n,
      2,
    );
  } finally {
    await f.close();
  }
});

test("queue instruction failure releases prepared attachments before dispatch", async () => {
  const f = await setup();
  try {
    const file = await f.sessions.attachments.put(
      f.t.id,
      "draft.txt",
      Buffer.from("Keep this draft"),
    );
    f.sessions.syncQueueInstructions = async () => {
      throw new Error("settings unavailable");
    };
    await assert.rejects(
      f.queue.add(f.t.id, "Not sent", [file.id], randomUUID()),
      /settings unavailable/,
    );
    assert.equal(f.sessions.attachments.get(file.id).messageId, null);
    // A pre-dispatch failure must not leave the user's unsent file locked.
    await f.sessions.attachments.remove(file.id);
    assert.equal(f.rpc.calls.filter((c) => c.method === "thread/queue/add").length, 0);
    assert.equal(f.store.db.prepare("SELECT count(*) n FROM queue_transfers").get().n, 0);
  } finally {
    await f.close();
  }
});

test("legacy confirmed Steer becomes a historical message after upgrade, not a permanent queue card", async () => {
  const f = await setup();
  try {
    const clientId = randomUUID(),
      queueId = randomUUID();
    const text = questionReplyText("old_question", [{ title: "Confirm UAC?" }], ["Yes"]);
    const submission = {
      id: queueId,
      clientUserMessageId: clientId,
      input: [{ type: "text", text }],
    };
    f.store.db
      .prepare("INSERT INTO queue_transfers VALUES(?,?,?,'steered')")
      .run(f.t.id, queueId, JSON.stringify(submission));
    const ack = f.store.append(f.t.id, "queue.changed", {
      action: "steer",
      clientMessageId: clientId,
    });
    f.store.db
      .prepare("UPDATE events SET createdAt=? WHERE seq=?")
      .run("2026-10-01T05:55:51.942Z", ack.seq);
    const later = f.store.append(
      f.t.id,
      "user.message",
      { id: randomUUID(), text: "Later task" },
      "later-turn",
    );
    f.store.setStatus(f.t.id, "running", "later-turn");
    const beforeCalls = f.rpc.calls.length;
    const reopened = new QueueService(f.sessions, f.store);
    new QueueService(f.sessions, f.store);
    assert.equal(f.rpc.calls.length, beforeCalls, "recovery never calls native, sends, or steers");
    const restored = f.store.db
      .prepare("SELECT * FROM messages WHERE threadId=? AND id=?")
      .get(f.t.id, clientId);
    assert.equal(restored.text, text);
    assert.equal(restored.firstSeq, ack.seq);
    assert.ok(restored.firstSeq < later.seq);
    assert.equal(restored.createdAt, "2026-10-01T05:55:51.942Z");
    assert.equal(restored.turnId, null, "never invent the original turn from the current one");
    assert.equal((await reopened.list(f.t.id)).items.length, 0);
    assert.equal(f.store.thread(f.t.id).activeTurnId, "later-turn");
    assert.equal(
      f.store.db
        .prepare("SELECT count(*) n FROM messages WHERE threadId=? AND id=?")
        .get(f.t.id, clientId).n,
      1,
    );
    assert.ok(
      f.store.events(f.t.id).some((e) => e.seq === ack.seq),
      "original acceptance evidence remains",
    );
    f.rpc.emit("notification", "item/started", {
      threadId: f.t.codexThreadId,
      turnId: "original-turn",
      item: { id: randomUUID(), clientId, type: "userMessage", content: [{ type: "text", text }] },
    });
    const confirmed = f.store.db
      .prepare("SELECT * FROM messages WHERE threadId=? AND id=?")
      .get(f.t.id, clientId);
    assert.equal(confirmed.turnId, "original-turn");
    assert.equal(confirmed.firstSeq, ack.seq);
  } finally {
    await f.close();
  }
});

test("legacy recovery requires both a confirmed receipt and its own exact acceptance event", async () => {
  const f = await setup();
  try {
    const other = f.store.createThread("p", "other-native", "Other");
    for (const state of ["unknown", "enqueue_unknown", "queued", "steered"]) {
      const clientId = randomUUID(),
        queueId = randomUUID();
      f.store.db.prepare("INSERT INTO queue_transfers VALUES(?,?,?,?)").run(
        f.t.id,
        queueId,
        JSON.stringify({
          id: queueId,
          clientUserMessageId: clientId,
          input: [{ type: "text", text: "Do not replay" }],
        }),
        state,
      );
      // Same ID in a different private thread must not serve as proof.
      f.store.append(state === "steered" ? other.id : f.t.id, "queue.changed", {
        action: "steer",
        clientMessageId: clientId,
      });
    }
    const before = f.store.history(f.t.id).messages.length;
    new QueueService(f.sessions, f.store);
    assert.equal(f.store.history(f.t.id).messages.length, before);
    assert.equal(
      f.store.db.prepare("SELECT count(*) n FROM queue_transfers WHERE threadId=?").get(f.t.id).n,
      4,
    );
  } finally {
    await f.close();
  }
});

test("async question reply atomically steers its source turn without a browser ownership hint; exact receipt is single-use", async () => {
  const f = await setup();
  try {
    const turn = f.store.thread(f.t.id).activeTurnId;
    const questions = [{ title: "Choose?", options: ["A", "B"] }];
    f.store.append(
      f.t.id,
      "assistant.completed",
      { id: "call_question", text: "Choose?", questions },
      turn,
    );
    const text = questionReplyText("call_question", questions, ["B"]),
      clientId = randomUUID();
    const body = { text, clientId, expectedTurnId: null };
    const send = () =>
      f.store.once("question-reply:" + f.t.id, clientId, body, () =>
        f.queue.reply(f.t.id, text, clientId, null),
      );
    assert.deepEqual(await send(), { delivery: "steered" });
    assert.deepEqual(await send(), { delivery: "steered" });
    const steer = f.rpc.calls.filter((c) => c.method === "turn/steer");
    assert.equal(steer.length, 1);
    assert.equal(steer[0].p.expectedTurnId, turn);
    assert.equal(steer[0].p.input[0].text, text);
    assert.equal(f.rpc.queue.length, 0);
    assert.equal((await f.queue.list(f.t.id)).items.length, 0);
    assert.ok(f.store.history(f.t.id).messages.some((m) => m.id === clientId));
    assert.equal(await f.queue.whenEmpty(f.t.id, async () => "ready"), "ready");
    assert.equal(f.rpc.calls.filter((c) => c.method === "turn/start").length, 1);
    await assert.rejects(
      f.queue.reply(f.t.id, text.replace("Choose?", "Invented?"), randomUUID(), turn),
      { code: "QUESTION_CHANGED" },
    );
    const other = f.store.createThread("p", "other-native", "Other");
    await assert.rejects(f.queue.reply(other.id, text, randomUUID(), turn), {
      code: "QUESTION_CHANGED",
    });
    assert.equal(f.rpc.calls.filter((c) => c.method === "thread/queue/add").length, 1);
  } finally {
    await f.close();
  }
});

test("async reply preserves uncertain Steer and cannot steer another turn or an external writer", async () => {
  const f = await setup();
  try {
    const turn = f.store.thread(f.t.id).activeTurnId,
      questions = [{ title: "Choose?" }];
    f.store.append(
      f.t.id,
      "assistant.completed",
      { id: "call_question", text: "Choose?", questions },
      turn,
    );
    const text = questionReplyText("call_question", questions, ["A"]);
    f.rpc.loseSteer = true;
    const clientId = randomUUID(),
      body = { text, clientId, expectedTurnId: turn };
    const send = () =>
      f.store.once("question-reply:" + f.t.id, clientId, body, () =>
        f.queue.reply(f.t.id, text, clientId, turn),
      );
    assert.deepEqual(await send(), { delivery: "uncertain" });
    assert.deepEqual(await send(), { delivery: "uncertain" });
    assert.equal((await f.queue.list(f.t.id)).items[0].state, "unknown");
    assert.equal(f.rpc.calls.filter((c) => c.method === "turn/steer").length, 1);
    f.rpc.loseSteer = false;
    f.store.setStatus(f.t.id, "running", "new-turn");
    assert.deepEqual(await f.queue.reply(f.t.id, text, randomUUID(), turn), { delivery: "queued" });
    f.store.setStatus(f.t.id, "running", turn);
    f.sessions.owns = async () => false;
    assert.deepEqual(await f.queue.reply(f.t.id, text, randomUUID(), turn), { delivery: "queued" });
    assert.equal(f.rpc.calls.filter((c) => c.method === "turn/steer").length, 1);
  } finally {
    await f.close();
  }
});

test("collaboration instructions reach native turns and queue defaults without changing Steer", async () => {
  let context = "Shared repository: working branch and PR";
  const f = await setup(() => context);
  try {
    assert.equal(
      f.rpc.calls.find((c) => c.method === "turn/start").p.collaborationMode.settings
        .developer_instructions,
      context,
    );
    context = "Direct publication permitted";
    const q = await f.queue.add(f.t.id, "Next", [], randomUUID());
    assert.equal(
      f.rpc.calls.findLast((c) => c.method === "thread/settings/update").p.collaborationMode
        .settings.developer_instructions,
      context,
    );
    const turn = f.store.thread(f.t.id).activeTurnId;
    await f.queue.change(f.t.id, q.id, q.revision, "steer", undefined, turn);
    assert.equal(
      f.rpc.calls.findLast((c) => c.method === "turn/steer").p.collaborationMode,
      undefined,
    );
    context = null;
    await f.queue.add(f.t.id, "After leaving", [], randomUUID());
    assert.equal(
      f.rpc.calls.findLast((c) => c.method === "thread/settings/update").p.collaborationMode
        .settings.developer_instructions,
      null,
    );
  } finally {
    await f.close();
  }
});
test("effort changes configure subsequent native queue turns while Steer retains the active turn", async () => {
  const f = await setup();
  try {
    const { sessions, store, rpc, queue, t } = f;
    const initial = rpc.calls.find((c) => c.method === "turn/start");
    const selection = { ...store.threadSettings(t.id), effort: "high" };
    const turn = store.thread(t.id).activeTurnId;
    await sessions.setSettings(t.id, selection);
    const update = rpc.calls.findLast((c) => c.method === "thread/settings/update");
    assert.equal(update.p.effort, "high");
    assert.equal(update.p.collaborationMode.settings.reasoning_effort, "high");
    assert.equal(update.p.permissions, undefined);
    assert.equal(update.p.approvalPolicy, undefined);
    assert.equal(store.thread(t.id).activeTurnId, turn);
    const item = await queue.add(t.id, "Next", [], randomUUID());
    await queue.change(t.id, item.id, item.revision, "steer", undefined, turn);
    const steer = rpc.calls.findLast((c) => c.method === "turn/steer");
    assert.equal(steer.p.expectedTurnId, turn);
    assert.equal(steer.p.effort, undefined);
    assert.equal(steer.p.collaborationMode, undefined);
    assert.equal(rpc.calls.filter((c) => c.method === "turn/start").length, 1);
    assert.notEqual(initial.p.effort, "high");
  } finally {
    await f.close();
  }
});

test("native queue edits preserve images, survives service recreation and steers once with the exact active turn", async () => {
  const f = await setup();
  try {
    const { queue, t, rpc, store, sessions } = f;
    const item = await queue.add(t.id, "Next", [], randomUUID());
    rpc.queue[0].input.push({ type: "localImage", path: "/private/image.jpg" });
    let q = (await queue.list(t.id)).items[0];
    await queue.change(t.id, q.id, q.revision, "edit", "Edited");
    assert.equal(rpc.queue[0].input[1].path, "/private/image.jpg");
    await assert.rejects(queue.change(t.id, q.id, q.revision, "delete"), { code: "QUEUE_CHANGED" });
    q = (await new QueueService(sessions, store).list(t.id)).items[0];
    assert.equal(q.text, "Edited");
    assert(!JSON.stringify(q).includes("/private"));
    const turn = store.thread(t.id).activeTurnId;
    await queue.change(t.id, q.id, q.revision, "steer", undefined, turn);
    assert.equal(rpc.queue.length, 0);
    const steer = rpc.calls.find((c) => c.method === "turn/steer");
    assert.equal(steer.p.expectedTurnId, turn);
    assert.equal(steer.p.input[1].type, "localImage");
    assert.equal((await queue.list(t.id)).items.length, 0);
    await assert.rejects(queue.change(t.id, q.id, q.revision, "delete"), {
      code: "QUEUE_CHANGED",
    });
    const clientId = rpc.calls.find((c) => c.method === "turn/steer").p.clientUserMessageId;
    rpc.emit("notification", "item/completed", {
      threadId: t.codexThreadId,
      turnId: turn,
      item: {
        id: randomUUID(),
        clientId,
        type: "userMessage",
        content: [{ type: "text", text: "Edited" }],
      },
    });
    assert.equal((await queue.list(t.id)).items.length, 0);
    assert(store.history(t.id).messages.some((m) => m.id === clientId));
    await assert.rejects(queue.change(t.id, q.id, q.revision, "steer", undefined, turn), {
      code: "QUEUE_CHANGED",
    });
    assert.equal(rpc.calls.filter((c) => c.method === "turn/steer").length, 1);
    assert(item.id);
  } finally {
    await f.close();
  }
});
test("external writer and completion race preserve queue; lost acknowledgement preserves recovery without automatic resend", async () => {
  const f = await setup();
  try {
    let q = await f.queue.add(f.t.id, "Do later", [], randomUUID());
    const turn = f.store.thread(f.t.id).activeTurnId;
    await assert.rejects(f.queue.change(f.t.id, q.id, q.revision, "steer", undefined, "old-turn"), {
      code: "TURN_CHANGED",
    });
    assert.equal(f.rpc.queue.length, 1);
    const owns = f.sessions.owns.bind(f.sessions);
    f.sessions.owns = async () => false;
    await assert.rejects(f.queue.change(f.t.id, q.id, q.revision, "steer", undefined, turn), {
      code: "THREAD_IN_USE",
    });
    f.sessions.owns = owns;
    f.rpc.deleteLost = true;
    await assert.rejects(f.queue.change(f.t.id, q.id, q.revision, "steer", undefined, turn), {
      code: "QUEUE_CHANGED",
    });
    assert.equal(f.rpc.calls.filter((c) => c.method === "turn/steer").length, 0);
    assert.equal((await f.queue.list(f.t.id)).items.length, 0);
    f.rpc.deleteLost = false;
    q = await f.queue.add(f.t.id, "Keep this text", [], randomUUID());
    f.rpc.loseSteer = true;
    await assert.rejects(f.queue.change(f.t.id, q.id, q.revision, "steer", undefined, turn), {
      code: "CODEX_REQUEST_TIMEOUT",
    });
    const recovered = await new QueueService(f.sessions, f.store).list(f.t.id);
    assert.equal(recovered.items[0].state, "unknown");
    assert.equal(recovered.items[0].text, "Keep this text");
    assert.equal(f.rpc.queue.length, 0);
    await f.queue.change(f.t.id, q.id, q.revision, "edit", "Manual recovery");
    const edited = (await f.queue.list(f.t.id)).items[0];
    await f.queue.change(f.t.id, q.id, edited.revision, "restore");
    assert.equal(f.rpc.queue[0].input[0].text, "Manual recovery");
  } finally {
    await f.close();
  }
});
test("native queued user events become conversation messages once and retain attachment identities", async () => {
  const f = await setup();
  try {
    const threadId = f.t.codexThreadId,
      turnId = f.store.thread(f.t.id).activeTurnId,
      clientId = randomUUID();
    const item = {
      type: "userMessage",
      id: "native-item",
      clientId,
      content: [{ type: "text", text: "Queued input" }],
    };
    f.rpc.emit("notification", "item/started", { threadId, turnId, item });
    f.rpc.emit("notification", "item/completed", { threadId, turnId, item });
    assert.equal(f.store.history(f.t.id).messages.filter((m) => m.id === clientId).length, 1);
    assert.equal(f.store.history(f.t.id).messages.at(-1).text, "Queued input");
  } finally {
    await f.close();
  }
});

test("queue attachment metadata exists before native auto-start; a lost enqueue acknowledgement reconciles without a duplicate", async () => {
  const f = await setup();
  try {
    const file = await f.sessions.attachments.put(
      f.t.id,
      "note.txt",
      Buffer.from("Queue attachment fixture"),
    );
    const original = f.rpc.request.bind(f.rpc);
    f.rpc.request = async (method, p) => {
      if (method === "thread/queue/add") {
        const response = await original(method, p);
        const bound = f.sessions.attachments.get(file.id);
        assert.equal(bound.messageId, p.clientUserMessageId);
        throw new HubError(504, "CODEX_REQUEST_TIMEOUT", "Lost enqueue acknowledgement");
      }
      return original(method, p);
    };
    await assert.rejects(f.queue.add(f.t.id, "Keep attachment", [file.id], randomUUID()), {
      code: "CODEX_REQUEST_TIMEOUT",
    });
    const list = await f.queue.list(f.t.id);
    assert.equal(list.items.length, 1);
    assert.equal(list.items[0].state, "queued");
    assert.equal(list.items[0].attachments[0].id, file.id);
    assert.equal(f.store.db.prepare("SELECT count(*) AS n FROM queue_transfers").get().n, 1);
    assert.equal(f.rpc.calls.filter((c) => c.method === "thread/queue/add").length, 1);
  } finally {
    await f.close();
  }
});

test("failed attachment staging preserves draft and releases both the queue and idempotency key", async () => {
  const f = await setup();
  try {
    const file = await f.sessions.attachments.put(
      f.t.id,
      "test.txt",
      Buffer.from("staging recovery"),
    );
    const { unlink } = await import("node:fs/promises");
    await unlink(join(f.sessions.attachments.root, file.id + ".bin"));
    const key = randomUUID(),
      body = { text: "Keep this", attachments: [file.id] };
    await assert.rejects(
      f.store.once("queue:" + f.t.id, key, body, () =>
        f.queue.add(f.t.id, body.text, body.attachments, key),
      ),
    );
    assert.equal(f.rpc.calls.filter((c) => c.method === "thread/queue/add").length, 0);
    assert.equal(f.sessions.attachments.pending(f.t.id)[0].messageId, null);
    assert.equal(f.store.db.prepare("SELECT COUNT(*) n FROM commands WHERE key=?").get(key).n, 0);
    const { writeFile } = await import("node:fs/promises");
    await writeFile(join(f.sessions.attachments.root, file.id + ".bin"), "staging recovery");
    await f.store.once("queue:" + f.t.id, key, body, () =>
      f.queue.add(f.t.id, body.text, body.attachments, key),
    );
    await f.store.once("queue:" + f.t.id, key, body, () =>
      f.queue.add(f.t.id, body.text, body.attachments, key),
    );
    assert.equal(f.rpc.calls.filter((c) => c.method === "thread/queue/add").length, 1);
  } finally {
    await f.close();
  }
});

test("queue revisions ignore native object key order but still reject changed input", async () => {
  const f = await setup();
  try {
    const item = await f.queue.add(f.t.id, "Answer", [], randomUUID());
    const turn = f.store.thread(f.t.id).activeTurnId;
    const native = f.rpc.queue[0];
    native.input = [{ text: "Answer", type: "text" }];
    native.transportMetadata = { transient: true };
    assert.equal((await f.queue.list(f.t.id)).items[0].revision, item.revision);
    await f.queue.change(f.t.id, item.id, item.revision, "steer", undefined, turn);
    assert.equal(f.rpc.calls.filter((c) => c.method === "turn/steer").length, 1);

    const changed = await f.queue.add(f.t.id, "Original", [], randomUUID());
    f.rpc.queue[0].input[0].text = "Edited elsewhere";
    await assert.rejects(
      f.queue.change(f.t.id, changed.id, changed.revision, "steer", undefined, turn),
      { code: "QUEUE_CHANGED" },
    );
    assert.equal(f.rpc.queue[0].input[0].text, "Edited elsewhere");
    assert.equal(f.rpc.calls.filter((c) => c.method === "turn/steer").length, 1);
    assert.equal(f.rpc.calls.filter((c) => c.method === "thread/queue/delete").length, 1);
  } finally {
    await f.close();
  }
});
