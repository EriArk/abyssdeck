import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import test from "node:test";
import {
  codexAccountHash,
  codexAccountMatches,
  codexRuntimeBinding,
  confirmCodexRuntime,
  confirmLinuxAccount,
} from "../apps/hub/dist/codex-runtime.js";
import { deploymentBlockers } from "../apps/hub/dist/deployment-status.js";
import { Store } from "../apps/hub/dist/store.js";
import { handoffFixture, settings } from "./handoff-fixture.mjs";

const machine = {
  id: "pc",
  type: "ssh-windows",
  ssh: { target: "private" },
  codex: { launcher: "C:/Bridge.exe", persistent: true },
  allowedProjectRoots: ["C:/Projects"],
};
const account = { type: "chatgpt", email: "fixture@example.test" };
test("maintenance identity refusal closes only an idle capability-bound candidate, allowing rollback", async (t) => {
  const f = await handoffFixture();
  t.after(() => f.close());
  const m = f.sessions.config.machines[0];
  m.codex.persistent = true;
  m.codex.launcher = "C:/Bridge.exe";
  const b = codexRuntimeBinding(f.store, m, "C:/Project");
  f.store.db
    .prepare("UPDATE codex_runtime_bindings SET accountHash=? WHERE machineId='pc'")
    .run(codexAccountHash(account));
  f.rpc.initialize = async () => ({
    companion: { protocol: 2, runtimeId: b.binding, instanceId: randomUUID() },
  });
  f.rpc.request = async (method) =>
    method === "account/read" ? { account: { ...account, email: "different@example.test" } } : {};
  let idleClose = 0;
  f.rpc.closeIdleCompanion = async () => {
    idleClose++;
    return { closed: true };
  };
  await assert.rejects(
    f.sessions.machineRuntime(m, "C:/Project", true),
    (e) => e.code === "RUNTIME_IDENTITY_CHANGED",
  );
  assert.equal(idleClose, 1);
  assert.equal(
    f.store.db.prepare("SELECT accountHash FROM codex_runtime_bindings WHERE machineId='pc'").get()
      .accountHash,
    codexAccountHash(account),
  );
  // Ordinary reconnection never closes a runtime as a side effect of a mismatch.
  f.rpc.closed = false;
  await assert.rejects(
    f.sessions.machineRuntime(m, "C:/Project"),
    (e) => e.code === "RUNTIME_IDENTITY_CHANGED",
  );
  assert.equal(idleClose, 1);
});
test("account presentation additions do not change identity; real identity changes still fail closed", () => {
  const original = codexAccountHash(account);
  for (const workspaceName of [null, "Personal", "Renamed workspace"]) {
    const candidate = { ...account, planType: "pro", workspaceName };
    assert(codexAccountMatches(original, candidate));
    assert.equal(codexAccountHash(candidate), original);
  }
  for (const changed of [
    null,
    { ...account, email: "other@example.test" },
    { ...account, type: "apiKey" },
    { ...account, accountId: "new-identity" },
  ]) {
    assert.equal(codexAccountMatches(original, changed), false);
  }
  const legacy = createHash("sha256")
    .update(JSON.stringify({ email: account.email, type: account.type, workspaceName: "Personal" }))
    .digest("hex");
  assert(codexAccountMatches(legacy, { ...account, workspaceName: "Personal" }));
  assert.equal(codexAccountMatches(legacy, { ...account, workspaceName: "Unknown" }), false);
  const store = new Store(":memory:");
  try {
    const b = codexRuntimeBinding(store, machine, "C:/Projects", "owner:1");
    store.db
      .prepare("UPDATE codex_runtime_bindings SET accountHash=? WHERE machineId='pc'")
      .run(legacy);
    confirmCodexRuntime(
      store,
      "pc",
      b,
      { protocol: 2, runtimeId: b.binding, instanceId: randomUUID() },
      { ...account, workspaceName: "Personal" },
    );
    assert.equal(
      store.db.prepare("SELECT accountHash FROM codex_runtime_bindings WHERE machineId='pc'").get()
        .accountHash,
      original,
    );
  } finally {
    store.close();
  }
});
test("private runtime capability survives Hub recreation and never adopts another instance/account/epoch", () => {
  const store = new Store(":memory:");
  try {
    const b = codexRuntimeBinding(store, machine, "C:/Projects", "owner:1"),
      instanceId = randomUUID();
    assert.equal(b.create, true);
    assert.match(b.capability, /^[a-f0-9]{64}$/);
    confirmCodexRuntime(store, "pc", b, { protocol: 2, runtimeId: b.binding, instanceId }, account);
    confirmCodexRuntime(
      store,
      "pc",
      b,
      { protocol: 2, runtimeId: b.binding, instanceId },
      { ...account, planType: "pro" },
    );
    const resumed = codexRuntimeBinding(store, machine, "C:/Projects", "owner:1");
    assert.equal(resumed.create, false);
    assert.equal(resumed.capability, b.capability);
    assert.throws(() =>
      confirmCodexRuntime(
        store,
        "pc",
        b,
        { protocol: 2, runtimeId: b.binding, instanceId: randomUUID() },
        account,
      ),
    );
    assert.throws(() =>
      confirmCodexRuntime(
        store,
        "pc",
        b,
        { protocol: 2, runtimeId: b.binding, instanceId },
        { type: "chatgpt", email: "other@example.test" },
      ),
    );
    assert.throws(() => codexRuntimeBinding(store, machine, "C:/Projects", "owner:2"));
    assert.throws(() =>
      codexRuntimeBinding(
        store,
        { ...machine, ssh: { target: "other" } },
        "C:/Projects",
        "owner:1",
      ),
    );
    assert.equal(
      codexRuntimeBinding(
        store,
        { ...machine, codex: { ...machine.codex, persistent: false } },
        "C:/Projects",
      ),
      undefined,
    );
  } finally {
    store.close();
  }
});
test("maintenance exemption is exact; unrelated unknown turns and receipts still block", () => {
  const store = new Store(":memory:");
  try {
    const a = store.createThread("p", randomUUID(), "A"),
      b = store.createThread("p", randomUUID(), "B");
    store.setStatus(a.id, "running", "turn-a");
    store.setStatus(b.id, "unknown", "turn-b");
    assert.equal(
      deploymentBlockers(store, { busy: 0, unknown: 0 }, new Set([a.id])).find(
        (b) => b.kind === "codex",
      ).count,
      1,
    );
    assert.equal(
      deploymentBlockers(store, { busy: 0, unknown: 0 }).find((b) => b.kind === "codex").count,
      2,
    );
  } finally {
    store.close();
  }
});
async function recoveryFixture(t) {
  const f = await handoffFixture();
  t.after(() => f.close());
  await f.release();
  f.sessions.config.machines[0].codex.persistent = true;
  f.store.db
    .prepare(
      "INSERT INTO codex_runtime_bindings(machineId,binding,capability,instanceId) VALUES(?,?,?,?)",
    )
    .run("pc", "binding", "capability", randomUUID());
  const runtime = {
    rpc: f.rpc,
    loaded: new Set(),
    active: new Set(),
    touched: Date.now(),
    binding: { binding: "binding" },
  };
  // Use an isolated RPC and existing fixture project; no SSH or native writer is acquired.
  f.sessions.runtime = async () => runtime;
  f.sessions.verifyThreadRoot = async () => {};
  f.sessions.catalog.history = async () => ({ messages: [], nextBefore: null });
  f.store.setStatus(f.thread.id, "unknown", "offline-turn");
  return { ...f, runtime };
}

test("Check restores exact live ownership without resuming or interrupting the native writer", async (t) => {
  const f = await recoveryFixture(t);
  f.runtime.machineId = "pc";
  f.runtime.instanceId = "same-instance";
  f.rpc.inspectCompanion = async () => ({
    protocol: 2,
    runtimeId: "binding",
    instanceId: "same-instance",
    turns: { [f.thread.codexThreadId]: "offline-turn" },
  });
  f.rpc.request = async (method) => {
    throw Error("Status check must not invoke " + method);
  };
  const result = await f.sessions.resume(f.thread.id);
  assert.equal(result.status, "running");
  assert.equal(result.activitySource, "hub");
  assert.equal(result.activeTurnId, "offline-turn");
  assert(f.runtime.loaded.has(f.thread.id));
  assert.equal(f.rpc.closed, false);
});

test("explicit MCP refresh coalesces on the existing runtime without touching a chat", async (t) => {
  const f = await recoveryFixture(t);
  let reloaded = 0;
  let finish;
  const reload = new Promise((resolve) => {
    finish = resolve;
  });
  f.rpc.request = async (method) => {
    if (method === "config/mcpServer/reload") {
      reloaded++;
      return reload;
    }
    assert(["skills/list", "plugin/list", "mcpServerStatus/list"].includes(method));
    return { data: [], marketplaces: [] };
  };
  const first = f.sessions.inventory(f.thread.projectId, true);
  const second = f.sessions.inventory(f.thread.projectId, true);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(reloaded, 1);
  finish({});
  await Promise.all([first, second]);
  await f.sessions.inventory(f.thread.projectId);
  assert.equal(reloaded, 1);
  assert.equal(f.store.thread(f.thread.id).activeTurnId, "offline-turn");
  assert.equal(f.rpc.closed, false);
});

test("MCP inventory checks the selected thread, not just global configuration", async (t) => {
  const f = await recoveryFixture(t);
  const calls = [];
  f.rpc.request = async (method, params) => {
    calls.push({ method, params });
    assert(["skills/list", "plugin/list", "mcpServerStatus/list"].includes(method));
    return method === "mcpServerStatus/list"
      ? {
          data: [
            {
              name: "codexweb_browser",
              runtimeStatus: "connected",
              tools: { open: {}, tabs: {}, observe: {}, act: {} },
            },
          ],
        }
      : { data: [], marketplaces: [] };
  };
  const result = await f.sessions.inventory(f.thread.projectId, false, f.thread.id);
  assert.equal(
    calls.find((c) => c.method === "mcpServerStatus/list").params.threadId,
    f.thread.codexThreadId,
  );
  assert.equal(result.groups.find((g) => g.kind === "mcp").items[0].state, "Подключён");
  assert.equal(f.store.thread(f.thread.id).activeTurnId, "offline-turn");
  const before = calls.length;
  await assert.rejects(f.sessions.inventory("other-project", true, f.thread.id), {
    code: "THREAD_NOT_FOUND",
  });
  assert.equal(calls.length, before);
  assert.equal(f.rpc.closed, false);
});

test("Check observes external work without acquiring its writer; terminal checks use a bounded summary", async (t) => {
  const f = await recoveryFixture(t);
  f.runtime.machineId = "pc";
  f.runtime.instanceId = "same-instance";
  f.rpc.inspectCompanion = async () => ({
    protocol: 2,
    runtimeId: "binding",
    instanceId: "same-instance",
    turns: {},
  });
  f.store.db.prepare("UPDATE threads SET activitySource='external' WHERE id=?").run(f.thread.id);
  f.store.setStatus(f.thread.id, "running", "elsewhere");
  let reads = 0;
  f.rpc.request = async (method, params) => {
    assert.equal(method, "thread/turns/list");
    assert.equal(params.itemsView, "summary");
    assert.equal(params.limit, 1);
    reads++;
    return { data: [{ id: "offline-turn", status: reads === 1 ? "inProgress" : "interrupted" }] };
  };
  assert.equal((await f.sessions.resume(f.thread.id)).activitySource, "external");
  assert.equal(reads, 1);
  assert.equal(f.store.thread(f.thread.id).status, "running");
  f.store.setStatus(f.thread.id, "unknown", "offline-turn");
  assert.equal((await f.sessions.resume(f.thread.id)).status, "interrupted");
  assert.equal(reads, 2);
  f.sessions.externalActivity.apply(f.thread.id, {
    threadId: f.thread.codexThreadId,
    turnId: "offline-turn",
    status: "inProgress",
    startedAt: Date.now() / 1000,
    updatedAt: Date.now() / 1000,
    completedAt: 0,
  });
  assert.equal(f.store.thread(f.thread.id).status, "interrupted");
  assert.equal(f.runtime.loaded.size, 0);
  assert.equal(f.rpc.closed, false);
});
test("canonical completed output and results recover once without starting or resuming a turn", async (t) => {
  const f = await recoveryFixture(t);
  f.store.db.prepare("UPDATE threads SET activitySource='external' WHERE id=?").run(f.thread.id);
  let reads = 0;
  f.rpc.request = async (method, params) => {
    if (method === "thread/turns/list") {
      assert.equal(params.itemsView, "notLoaded");
      reads++;
      return { data: [{ id: "offline-turn", status: "completed" }] };
    }
    assert.equal(method, "thread/items/list");
    assert.equal(params.turnId, "offline-turn");
    assert.equal(params.limit, 20);
    return {
      data: [
        { id: "answer", type: "agentMessage", phase: "final_answer", text: "Finished offline" },
        {
          id: "check",
          type: "commandExecution",
          command: "npm test",
          status: "completed",
          exitCode: 0,
          aggregatedOutput: "pass",
        },
      ],
    };
  };
  await f.sessions.recoverPersistent();
  await f.sessions.recoverPersistent();
  assert.equal(reads, 1);
  assert.equal(f.store.thread(f.thread.id).activeTurnId, null);
  assert.equal(f.runtime.loaded.has(f.thread.id), false, "history read does not acquire a writer");
  assert(f.store.history(f.thread.id).messages.some((m) => m.text === "Finished offline"));
  assert.equal(
    f.store.db
      .prepare("SELECT count(*) n FROM results WHERE threadId=? AND type='check'")
      .get(f.thread.id).n,
    1,
  );
});

test("manual continuation after recovered interruption loads the writer before starting; old uncertain sends stay untouched", async (t) => {
  const f = await recoveryFixture(t);
  const nativeRequest = f.rpc.request.bind(f.rpc);
  const calls = [];
  let loaded = false;
  f.rpc.request = async (method, params) => {
    calls.push(method);
    if (method === "thread/turns/list")
      return { data: [{ id: "offline-turn", status: "interrupted" }] };
    if (method === "thread/items/list") return { data: [] };
    if (method === "thread/resume") loaded = true;
    if (method === "turn/start") assert(loaded, "native refuses a thread only read from history");
    return nativeRequest(method, params);
  };
  const oldKey = randomUUID();
  f.store.db
    .prepare("INSERT INTO commands(scope,key,digest,state,createdAt) VALUES(?,?,?,'unknown',?)")
    .run("turn:" + f.thread.id, oldKey, "old-digest", new Date().toISOString());
  await f.sessions.recoverPersistent();
  assert.equal(f.store.thread(f.thread.id).status, "interrupted");
  assert.equal(f.runtime.loaded.has(f.thread.id), false);
  f.sessions.externalActivity.apply(f.thread.id, {
    threadId: f.thread.codexThreadId,
    turnId: "offline-turn",
    status: "inProgress",
    startedAt: Date.now() / 1000,
    updatedAt: Date.now() / 1000,
    completedAt: 0,
  });
  assert.equal(f.store.thread(f.thread.id).status, "interrupted", "disk poll cannot revive it");
  assert(!calls.includes("thread/resume"), "background recovery never acquires a writer");
  assert(!calls.includes("turn/start"));
  const response = await f.send(randomUUID(), { text: "Continue after accidental stop", settings });
  assert.equal(response.statusCode, 200, response.body);
  assert(calls.indexOf("thread/resume") < calls.indexOf("turn/start"));
  assert.equal(calls.filter((method) => method === "turn/start").length, 1);
  assert.equal(
    f.store.db
      .prepare("SELECT state FROM commands WHERE scope=? AND key=?")
      .get("turn:" + f.thread.id, oldKey).state,
    "unknown",
  );
});
test("unavailable exact turn stops after three read checks and retains uncertain state", async (t) => {
  const f = await recoveryFixture(t);
  let reads = 0;
  f.rpc.request = async () => {
    reads++;
    return { data: [{ id: "another-turn", status: "completed", items: [] }] };
  };
  for (let i = 0; i < 5; i++) await f.sessions.recoverPersistent();
  assert.equal(reads, 3);
  assert.equal(f.store.thread(f.thread.id).activeTurnId, "offline-turn");
  assert.equal(f.store.thread(f.thread.id).status, "unknown");
});
test("pending question marks recovered live turn waiting; maintenance requires live instance and exact turn", async (t) => {
  const f = await recoveryFixture(t);
  f.sessions.pending = () => [{ id: "approval" }];
  f.rpc.request = async (method) => ({
    data: method === "thread/items/list" ? [] : [{ id: "offline-turn", status: "inProgress" }],
  });
  f.runtime.instanceId = randomUUID();
  f.rpc.inspectCompanion = async () => ({
    protocol: 2,
    runtimeId: "binding",
    instanceId: f.runtime.instanceId,
    turns: { [f.thread.codexThreadId]: "offline-turn" },
  });
  await f.sessions.recoverPersistent();
  assert.equal(f.store.thread(f.thread.id).status, "waiting_approval");
  f.sessions.runtimes.set("pc", Promise.resolve(f.runtime));
  let turns = { [f.thread.codexThreadId]: "offline-turn" };
  f.rpc.inspectCompanion = async (authorize) => {
    authorize();
    return { protocol: 2, runtimeId: "binding", instanceId: f.runtime.instanceId, turns };
  };
  assert((await f.sessions.persistentThreadIds()).has(f.thread.id));
  turns = { [f.thread.codexThreadId]: "another-turn" };
  assert.equal((await f.sessions.persistentThreadIds()).size, 0);
  f.sessions.authorizeInspection = () => {
    throw Error("revoked");
  };
  assert.equal((await f.sessions.persistentThreadIds()).size, 0);
});

test("stale native inProgress history without live Companion proof stays uncertain", async (t) => {
  const f = await recoveryFixture(t);
  let reads = 0;
  f.rpc.request = async (method) => {
    if (method === "thread/items/list") return { data: [] };
    reads++;
    return { data: [{ id: "offline-turn", status: "inProgress", items: [] }] };
  };
  f.rpc.inspectCompanion = async () => ({
    protocol: 2,
    runtimeId: "binding",
    instanceId: "wrong",
    turns: {},
  });
  for (let i = 0; i < 4; i++) await f.sessions.recoverPersistent();
  assert.equal(reads, 1);
  assert.equal(f.store.thread(f.thread.id).status, "unknown");
  assert.equal(f.runtime.loaded.size, 0);
});

test("Linux replacement preserves the previous binding and refuses another account", () => {
  const store = new Store(":memory:");
  try {
    codexRuntimeBinding(store, machine, "C:/Projects");
    store.db
      .prepare("UPDATE codex_runtime_bindings SET accountHash=? WHERE machineId='pc'")
      .run(codexAccountHash(account));
    const before = store.db.prepare("SELECT * FROM codex_runtime_bindings").get();
    confirmLinuxAccount(
      store,
      { ...machine, type: "ssh-linux" },
      { ...account, planType: "pro", workspaceName: "Personal" },
    );
    assert.deepEqual(store.db.prepare("SELECT * FROM codex_runtime_bindings").get(), before);
    assert.throws(
      () =>
        confirmLinuxAccount(
          store,
          { ...machine, type: "ssh-linux" },
          { ...account, email: "other@example.test" },
        ),
      (e) => e.code === "RUNTIME_IDENTITY_CHANGED",
    );
    assert.deepEqual(store.db.prepare("SELECT * FROM codex_runtime_bindings").get(), before);
  } finally {
    store.close();
  }
});

async function linuxRecoveryFixture(t) {
  const f = await recoveryFixture(t);
  Object.assign(f.sessions.config.machines[0], {
    type: "ssh-linux",
    codex: { persistent: true, appServerSocket: "/run/user/1000/codex.sock" },
  });
  f.store.db
    .prepare("UPDATE codex_runtime_bindings SET instanceId=NULL WHERE machineId='pc'")
    .run();
  f.store.db.prepare("UPDATE threads SET activitySource='hub' WHERE id=?").run(f.thread.id);
  f.runtime.machineId = "pc";
  delete f.runtime.binding;
  f.sessions.runtimes.set("pc", Promise.resolve(f.runtime));
  const calls = [];
  let state = "active",
    turn = "offline-turn",
    cwd = "C:/Project";
  f.rpc.inspectCompanion = async () => {
    throw Error("Windows broker must not be queried on Linux");
  };
  f.rpc.request = async (method, params) => {
    calls.push({ method, params });
    if (method === "thread/read")
      return {
        thread: { id: f.thread.codexThreadId, cwd, status: { type: state, activeFlags: [] } },
      };
    if (method === "thread/turns/list") return { data: [{ id: turn, status: "inProgress" }] };
    if (method === "thread/items/list") return { data: [] };
    if (method === "thread/resume") return { thread: { id: f.thread.codexThreadId } };
    throw Error("Unexpected mutation: " + method);
  };
  f.rpc.inspectLiveThread = async (id, authorize) => {
    authorize();
    const latest = await f.rpc.request("thread/turns/list", { threadId: id });
    authorize();
    return { latest, state: await f.rpc.request("thread/read", { threadId: id }) };
  };
  return {
    ...f,
    calls,
    change: (value) => {
      state = value.state ?? state;
      turn = value.turn ?? turn;
      cwd = value.cwd ?? cwd;
    },
  };
}

test("Linux status proves a running turn without resuming or acquiring its subscription", async (t) => {
  const f = await linuxRecoveryFixture(t);
  const result = await f.sessions.inspect(f.thread.id);
  assert.equal(result.status, "running");
  assert.equal(result.activeTurnId, "offline-turn");
  assert.equal(f.runtime.loaded.has(f.thread.id), false);
  assert(f.calls.every((c) => ["thread/read", "thread/turns/list"].includes(c.method)));
});

test("Linux recovery restores only the exact live subscription after Hub memory is lost", async (t) => {
  const f = await linuxRecoveryFixture(t);
  await f.sessions.recoverPersistent();
  assert.equal(f.store.thread(f.thread.id).status, "running");
  assert(f.runtime.loaded.has(f.thread.id));
  assert.deepEqual(
    f.calls.filter((c) => c.method === "thread/resume"),
    [{ method: "thread/resume", params: { threadId: f.thread.codexThreadId, excludeTurns: true } }],
  );
  await f.sessions.recoverPersistent();
  assert.equal(f.calls.filter((c) => c.method === "thread/resume").length, 1);
  assert(f.calls.every((c) => !/turn\/start|turn\/steer|thread\/start/.test(c.method)));
});

for (const value of [
  { state: "notLoaded" },
  { state: "idle" },
  { turn: "different-turn" },
  { cwd: "/different/project" },
]) {
  test("Linux recovery rejects stale or mismatched proof " + JSON.stringify(value), async (t) => {
    const f = await linuxRecoveryFixture(t);
    f.change(value);
    await f.sessions.recoverPersistent();
    assert.equal(f.store.thread(f.thread.id).status, "unknown");
    assert.equal(f.runtime.loaded.size, 0);
    assert(!f.calls.some((c) => c.method === "thread/resume"));
    assert.equal((await f.sessions.persistentThreadIds()).size, 0);
  });
}

test("Linux reconciles a missed completion on an open socket despite an oversized history page", async (t) => {
  const f = await linuxRecoveryFixture(t);
  await f.sessions.recoverPersistent();
  assert(f.runtime.active.has(f.thread.id));
  f.sessions.linuxChecks.clear();
  f.rpc.request = async (method) => {
    if (method === "thread/turns/list")
      return { data: [{ id: "offline-turn", status: "completed" }] };
    if (method === "thread/items/list") throw Error("oversized");
    assert.fail("unexpected call " + method);
  };
  await f.sessions.recoverPersistent();
  assert.equal(f.store.thread(f.thread.id).status, "completed");
  assert(!f.runtime.active.has(f.thread.id));
});

test("Linux resumes after prolonged loss without replaying an instruction", async (t) => {
  const f = await linuxRecoveryFixture(t);
  const request = f.rpc.request;
  f.rpc.request = async () => {
    throw Error("offline");
  };
  for (let i = 0; i < 5; i++) await f.sessions.recoverPersistent();
  f.rpc.request = request;
  await f.sessions.recoverPersistent();
  assert.equal(f.store.thread(f.thread.id).status, "running");
  assert.equal(f.calls.filter((c) => c.method === "thread/resume").length, 1);
  assert(!f.calls.some((c) => c.method === "turn/start"));
});

test("Linux engine replacement admission requires exact live proof and authority", async (t) => {
  const f = await linuxRecoveryFixture(t);
  assert((await f.sessions.persistentThreadIds()).has(f.thread.id));
  f.sessions.authorizeInspection = () => {
    throw Error("Revoked");
  };
  assert.equal((await f.sessions.persistentThreadIds()).size, 0);
});

test("Linux recovery does not claim or attach external work", async (t) => {
  const f = await linuxRecoveryFixture(t);
  f.store.db.prepare("UPDATE threads SET activitySource='external' WHERE id=?").run(f.thread.id);
  await f.sessions.recoverPersistent();
  assert(!f.calls.some((c) => c.method === "thread/resume"));
  assert.equal(f.runtime.loaded.size, 0);
});

test("Linux terminal history recovers without attaching a stopped native thread", async (t) => {
  const f = await linuxRecoveryFixture(t);
  f.rpc.request = async (method) => {
    f.calls.push({ method });
    if (method === "thread/turns/list")
      return { data: [{ id: "offline-turn", status: "completed" }] };
    if (method === "thread/items/list")
      return {
        data: [
          {
            type: "agentMessage",
            id: "linux-final",
            text: "Finished offline",
            phase: "final_answer",
          },
        ],
      };
    throw Error("Must not attach finished history: " + method);
  };
  await f.sessions.recoverPersistent();
  assert.equal(f.store.thread(f.thread.id).status, "completed");
  assert.equal(f.store.thread(f.thread.id).activeTurnId, null);
  assert(f.store.history(f.thread.id).messages.some((m) => m.text === "Finished offline"));
  assert(!f.calls.some((c) => c.method === "thread/resume"));
});

test("Linux read-only proof remains usable during execution freeze, never after revocation", async () => {
  const { CodexClient } = await import("../packages/codex/dist/index.js");
  const { PassThrough } = await import("node:stream");
  const { EventEmitter } = await import("node:events");
  const child = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(),
    stdout: new PassThrough(),
    stderr: new PassThrough(),
  });
  const rpc = new CodexClient(child, 500);
  rpc.authorize = () => {
    throw Error("Execution frozen");
  };
  const calls = [];
  child.stdin.on("data", (bytes) => {
    const request = JSON.parse(bytes.toString());
    calls.push(request.method);
    child.stdout.write(JSON.stringify({ id: request.id, result: {} }) + "\n");
  });
  await rpc.inspectLiveThread("native-id", () => {});
  assert.deepEqual(calls, ["thread/turns/list", "thread/read"]);
  await assert.rejects(rpc.request("turn/start", {}), /Execution frozen/);
  await assert.rejects(
    rpc.inspectLiveThread("native-id", () => {
      throw Error("Revoked");
    }),
    /Revoked/,
  );
  assert.equal(calls.length, 2);
});
