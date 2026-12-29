import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { gptHistory } from "../apps/hub/dist/gpt-history.js";
import { readNativeInventory } from "../apps/hub/dist/native-inventory.js";
import { NativeWorkStore } from "../apps/hub/dist/native-work.js";
import { Store } from "../apps/hub/dist/store.js";
import { handoffFixture } from "./handoff-fixture.mjs";

test("native inventory isolates project skills, reports unavailable methods and omits credentials", async () => {
  const calls = [];
  const groups = await readNativeInventory(async (method, params) => {
    calls.push({ method, params });
    if (method === "skills/list")
      return {
        data: [
          {
            cwd: "c:\\Project\\",
            skills: [
              { name: "files", description: "Read files", enabled: true, private: "SECRET" },
            ],
          },
          { cwd: "C:/Other", skills: [{ name: "WRONG_PROJECT" }] },
        ],
      };
    if (method === "plugin/list") throw Error("SECRET native diagnostics");
    return {
      data: [
        {
          name: "Calendar",
          authStatus: "notLoggedIn",
          tools: { read: {} },
          credentials: "SECRET",
          resources: [{ uri: "SECRET" }],
        },
      ],
      nextCursor: "PRIVATE_CURSOR",
    };
  }, "C:/Project");
  assert.equal(groups[0].items[0].name, "files");
  assert.equal(groups[1].available, false);
  assert.equal(groups[2].items[0].state, "Требуется вход");
  assert.equal(groups[2].more, true);
  assert.doesNotMatch(JSON.stringify(groups), /SECRET|WRONG_PROJECT|PRIVATE_CURSOR/);
  assert(calls.every((call) => !call.method.includes("resume") && !call.method.includes("start")));
});

test("visible unsupported GPT parts remain source-bound without private content", () => {
  const node = (id, parent, role, content, channel = "final", metadata = {}) => ({
    id,
    parent,
    message: { id, author: { role }, channel, content, metadata },
  });
  const value = {
    current_node: "mixed",
    mapping: {
      audio: node("audio", null, "user", { content_type: "audio", asset_pointer: "PRIVATE_URL" }),
      hidden: node(
        "hidden",
        "audio",
        "assistant",
        { content_type: "thoughts", parts: ["PRIVATE_THOUGHT"] },
        null,
      ),
      analysis: node(
        "analysis",
        "hidden",
        "assistant",
        { content_type: "text", parts: ["PRIVATE_ANALYSIS"] },
        "analysis",
      ),
      tool: node("tool", "analysis", "tool", { content_type: "text", parts: ["PRIVATE_TOOL"] }),
      mixed: node("mixed", "tool", "assistant", {
        content_type: "multimodal_text",
        parts: [
          "Visible",
          { content_type: "video", url: "PRIVATE_URL" },
          { content_type: "novel_type_PRIVATE", opaque: "PRIVATE_DATA" },
          { content_type: "image_asset_pointer", asset_pointer: "file-service://file-image" },
        ],
      }),
    },
  };
  const messages = gptHistory(value);
  assert.deepEqual(
    messages.map((m) => m.id),
    ["audio", "mixed"],
  );
  assert.deepEqual(messages[0].unsupported, ["audio"]);
  assert.deepEqual(messages[1].unsupported, ["video", "other"]);
  assert.equal(messages[1].text, "Visible");
  assert.equal(messages[1].files.length, 1);
  assert.doesNotMatch(JSON.stringify(messages), /PRIVATE/);
  value.mapping.mixed.message.metadata.is_visually_hidden_from_conversation = true;
  assert.equal(gptHistory(value).length, 1);
});

test("GPT tool-directed assistant records never become content notices or exposed commands", () => {
  const mapping = {};
  let parent = null;
  const add = (id, recipient, channel, content, metadata = {}) => {
    mapping[id] = {
      id,
      parent,
      message: { id, author: { role: "assistant" }, recipient, channel, content, metadata },
    };
    parent = id;
  };
  add(
    "preamble",
    "all",
    "commentary",
    { content_type: "text", parts: ["Проверяю материалы"] },
    { hide_inline_actions: true },
  );
  for (const channel of [null, "commentary", "final"])
    for (const content of [
      { content_type: "code", text: "PRIVATE_TOOL_ARGUMENTS" },
      { content_type: "text", parts: ["PRIVATE_TOOL_ARGUMENTS"] },
    ])
      add("tool-" + Object.keys(mapping).length, "api_tool.call_tool", channel, content);
  add(
    "legacy-call",
    null,
    null,
    { content_type: "code", text: "PRIVATE_TOOL_ARGUMENTS" },
    { tool_invoking_message: true },
  );
  add("final", "all", "final", { content_type: "text", parts: ["Настоящий ответ"] });
  const messages = gptHistory({ mapping, current_node: parent });
  assert.deepEqual(
    messages.map((m) => m.id),
    ["preamble", "final"],
  );
  assert(messages.every((m) => !m.unsupported));
  assert.doesNotMatch(JSON.stringify(messages), /PRIVATE_/);
});

test("native snapshots and logs survive reconstruction, keep a bounded tail and isolate identities", () => {
  const store = new Store(":memory:");
  const thread = store.createThread("p", randomUUID(), "test"),
    other = store.createThread("p", randomUUID(), "other");
  let work = new NativeWorkStore(store);
  try {
    work.update(thread.id, "turn", "plan", {
      plan: [
        { step: "Check", status: "inProgress" },
        { step: "Invalid", status: "invented" },
      ],
      private: "HIDDEN",
    });
    work.update(thread.id, "turn", "usage", {
      tokenUsage: {
        last: { inputTokens: 123, outputTokens: 20, cachedInputTokens: 80, totalTokens: 143 },
        total: { totalTokens: 999999 },
        modelContextWindow: null,
      },
    });
    work.update(thread.id, "turn", "usage", { tokenUsage: {} }); // sparse event cannot clear canonical data
    work.update(thread.id, "turn", "diff", { diff: "x".repeat(260000) });
    work.command(thread.id, "turn", "cmd", { command: "build", status: "inProgress" });
    work.command(thread.id, "turn", "cmd", {}, "a".repeat(300000) + "TAIL");
    assert.equal(work.read(other.id, "turn", "cmd"), null);
    assert.equal(work.read(thread.id, "other-turn", "cmd"), null);
    assert.equal(work.read(thread.id, "turn", "cmd").text.length, 64000);
    assert.equal(work.read(thread.id, "turn", "cmd").truncated, true);
    assert(work.read(thread.id, "turn", "cmd").text.endsWith("TAIL"));
    work.close();
    work = new NativeWorkStore(store);
    assert.equal(work.read(thread.id, "turn", "cmd").status, "unknown");
    assert.equal(work.read(thread.id, "turn", "cmd", true).text.length, 256000);
    const snapshot = work.snapshot(thread.id, "turn");
    assert.equal(snapshot.plan.steps.length, 1);
    assert.equal(snapshot.usage.total, 143);
    assert.equal(snapshot.usage.capacity, null);
    assert.equal(snapshot.diff.truncated, true);
    assert.doesNotMatch(JSON.stringify(snapshot), /HIDDEN/);
    work.command(thread.id, "turn", "cmd", {
      status: "completed",
      exitCode: 0,
      aggregatedOutput: "\u001b[31mcanonical final\u001b[0m",
    });
    assert.equal(work.read(thread.id, "turn", "cmd").text, "canonical final");
    assert.equal(work.read(thread.id, "turn", "cmd").truncated, false);
    assert.equal(store.db.prepare("SELECT count(*) AS n FROM events").get().n, 0);
  } finally {
    work.close();
    store.close();
  }
});

function activityFixture(t) {
  const store = new Store(":memory:");
  const thread = store.createThread("p", randomUUID(), "activity");
  const work = new NativeWorkStore(store);
  t.after(() => {
    work.close();
    store.close();
  });
  const observe = (method, data, target = thread) =>
    work.observe(target, method, { threadId: target.codexThreadId, turnId: "one", ...data });
  const current = () => work.snapshot(thread.id, "one").activity;
  return { store, thread, work, observe, current };
}

test("agent calls and lifecycle items share exact recipients without exposing private data", (t) => {
  const { store, thread, work, observe, current } = activityFixture(t);
  const first = "PRIVATE_agent",
    second = "PRIVATE_other";
  const spawn = {
    type: "collabAgentToolCall",
    id: "PRIVATE_call",
    senderThreadId: thread.codexThreadId,
    receiverThreadIds: [first, first],
    tool: "spawnAgent",
    status: "inProgress",
    prompt: "PRIVATE_prompt",
    model: "PRIVATE_model",
    reasoningEffort: "PRIVATE_effort",
    agentsStates: { [first]: { status: "pendingInit", message: "PRIVATE_reply" } },
  };
  assert.equal(observe("item/started", { item: spawn }), true);
  const key = current().steps[0].key;
  assert.deepEqual(current().agents, [{ number: 1, status: "pendingInit" }]);
  const done = { ...spawn, status: "completed", agentsStates: { [first]: { status: "running" } } };
  observe("item/completed", { item: done, completedAtMs: 10 });
  observe("item/completed", { item: done, completedAtMs: 10 });
  observe("item/started", { item: spawn });
  assert.equal(current().steps.length, 1);
  assert.equal(current().steps[0].key, key);
  assert.equal(current().steps[0].status, "completed");
  assert.deepEqual(current().agents, [{ number: 1, status: "running" }]);
  const activity = (id, kind, agentThreadId, completedAtMs) =>
    observe("item/completed", {
      item: {
        type: "subAgentActivity",
        id,
        kind,
        agentThreadId,
        agentPath: "PRIVATE_path",
        model: "PRIVATE",
      },
      completedAtMs,
    });
  activity("new", "started", second, 12);
  assert.equal(current().agents[1].status, "started");
  observe("item/completed", {
    item: {
      ...done,
      tool: "wait",
      id: "wait",
      receiverThreadIds: [first, second],
      agentsStates: {
        [first]: { status: "completed", message: "PRIVATE" },
        [second]: { status: "running" },
      },
    },
    completedAtMs: 20,
  });
  activity("late", "started", second, 13);
  activity("interaction", "interacted", first, 24);
  activity("stop", "interrupted", second, 30);
  assert.deepEqual(current().agents, [
    { number: 1, status: "completed" },
    { number: 2, status: "interrupted" },
  ]);
  assert.deepEqual(
    current().steps.map((s) => s.agentNumbers),
    [[1, 2], [1]],
  );
  assert.equal(work.snapshot(thread.id, "two").activity, undefined);
  assert.equal(
    work.snapshot(store.createThread("p", randomUUID(), "other").id, "one").activity,
    undefined,
  );
  const other = store.createThread("p", randomUUID(), "other");
  observe("item/started", { item: { ...spawn, senderThreadId: other.codexThreadId } }, other);
  assert.notEqual(work.snapshot(other.id, "one").activity.steps[0].key, key);
  assert.doesNotMatch(
    JSON.stringify(current()),
    /PRIVATE|senderThreadId|message|prompt|model|agentPath/,
  );
  assert.doesNotMatch(
    JSON.stringify(store.db.prepare("SELECT value FROM native_work").all()),
    /PRIVATE/,
  );
  assert.equal(store.lastSeq(thread.id), 0);
});

test("hooks and automatic reviews use run identity, fixed labels and terminal statuses only", (t) => {
  const { store, thread, observe, current } = activityFixture(t);
  const run = {
    id: "PRIVATE_run",
    scope: "turn",
    eventName: "postToolUse",
    handlerType: "command",
    executionMode: "async",
    status: "running",
    entries: [{ kind: "context", text: "PRIVATE_context" }],
    statusMessage: "PRIVATE_message",
    sourcePath: "PRIVATE_path",
    command: "PRIVATE_command",
  };
  observe("hook/started", { run });
  observe("hook/started", { run });
  assert.equal(current().steps[0].status, "inProgress");
  observe("hook/completed", { run: { ...run, status: "blocked", durationMs: 0 } });
  observe("hook/started", { run });
  const review = {
    reviewId: run.id,
    targetItemId: "PRIVATE_item",
    action: { type: "command", command: "PRIVATE_command" },
    review: { status: "inProgress", rationale: "PRIVATE_reasoning" },
  };
  observe("item/autoApprovalReview/started", review);
  observe("item/autoApprovalReview/completed", {
    ...review,
    review: { status: "denied", rationale: "PRIVATE" },
  });
  observe("hook/completed", { run: { ...run, id: "another", status: "failed", durationMs: -1 } });
  const { steps } = current();
  assert.deepEqual(
    steps.map((s) => [s.kind, s.status]),
    [
      ["hook", "failed"],
      ["review", "denied"],
      ["hook", "blocked"],
    ],
  );
  assert.equal(steps[0].durationMs, undefined);
  assert.equal(steps[2].durationMs, 0);
  assert.match(steps[2].label, /После вызова/);
  assert.notEqual(steps[1].key, steps[2].key);
  assert.doesNotMatch(JSON.stringify(current()), /PRIVATE/);
  assert.doesNotMatch(
    String(store.db.prepare("SELECT value FROM native_work WHERE threadId=?").get(thread.id).value),
    /PRIVATE/,
  );
});

test("activity never borrows the active turn, another sender, saved history or unknown fields", (t) => {
  const { store, thread, observe, current } = activityFixture(t);
  thread.activeTurnId = "one";
  const run = { id: "h", eventName: "preToolUse", status: "running", scope: "turn" };
  for (const turnId of [undefined, null, "", " ", "x".repeat(101)])
    assert(observe("hook/started", { turnId, run }));
  observe("hook/started", { run }, { ...thread, historyMode: "saved" });
  observe("hook/started", { threadId: randomUUID(), run });
  for (const bad of [
    { scope: "thread" },
    { eventName: "__proto__" },
    { id: "" },
    { id: "x".repeat(201) },
    { status: "PRIVATE" },
  ])
    observe("hook/started", { run: { ...run, ...bad } });
  observe("hook/completed", { run });
  observe("item/started", {
    item: {
      type: "collabAgentToolCall",
      id: "call",
      tool: "spawnAgent",
      status: "inProgress",
      senderThreadId: "other",
    },
  });
  assert(
    observe("item/started", { item: { type: "hookPrompt", id: "p", fragments: ["PRIVATE"] } }),
  );
  for (const type of [
    "commandExecution",
    "userMessage",
    "agentMessage",
    "fileChange",
    "mcpToolCall",
    "reasoning",
    "imageGeneration",
    "functionCallOutput",
  ])
    assert.equal(
      observe("item/completed", { item: { type, id: "original", content: "PRIVATE" } }),
      false,
    );
  assert.equal(observe("item/reasoning/textDelta", { delta: "PRIVATE" }), false);
  assert.equal(current(), undefined);
  assert.equal(store.db.prepare("SELECT count(*) n FROM native_work").get().n, 0);
});

test("bounded activity preserves commands, receives late completions and loses stale live claims", (t) => {
  const { work, store, thread, observe, current } = activityFixture(t);
  work.command(thread.id, "one", "same", { status: "completed", aggregatedOutput: "kept" });
  for (let i = 0; i < 42; i++)
    observe("item/completed", {
      item: {
        id: `start${i}`,
        type: "collabAgentToolCall",
        tool: "sendMessage",
        status: "completed",
        receiverThreadIds: [`agent${i}`],
        agentsStates: { [`agent${i}`]: { status: "running" } },
      },
    });
  const dynamic = {
    type: "dynamicToolCall",
    id: "same",
    arguments: "PRIVATE",
    tool: "PRIVATE",
    contentItems: ["PRIVATE"],
  };
  assert(observe("item/started", { item: { ...dynamic, status: "inProgress" } }));
  // The image and preview adapters still receive the completed native tool.
  assert.equal(
    observe("item/completed", { item: { ...dynamic, status: "completed", durationMs: 360 } }),
    false,
  );
  const pause = { type: "sleep", durationMs: 3000, id: "same" };
  observe("item/started", { item: pause });
  observe("item/started", { turnId: "two", item: pause });
  assert.equal(current().truncated, true);
  assert.equal(current().steps.length, 16);
  assert.equal(current().agents.length, 32);
  assert.equal(new Set(current().agents.map((a) => a.number)).size, 32);
  assert.equal(current().agents.at(-1).number, 42);
  assert.equal(current().steps[1].durationMs, 360);
  assert.doesNotMatch(JSON.stringify(current()), /PRIVATE/);
  assert.equal(store.db.prepare("SELECT count(*) n FROM native_work").get().n, 2);
  work.finish(thread.id, "one");
  assert.equal(current().steps[0].status, "unknown");
  assert(current().agents.every((a) => a.status === "unknown"));
  observe("item/started", { item: { ...pause, id: "late-start" } });
  assert.equal(current().steps[0].status, "unknown");
  assert.equal(work.snapshot(thread.id, "two").activity.steps[0].status, "inProgress");
  observe("item/completed", { item: pause });
  assert.equal(current().steps[0].status, "completed");
  work.close();
  const restored = new NativeWorkStore(store);
  try {
    assert.equal(restored.snapshot(thread.id, "two").activity.steps[0].status, "unknown");
    assert.equal(restored.snapshot(thread.id, "one").activity.steps[0].status, "completed");
    assert.equal(restored.read(thread.id, "one", "same").text, "kept");
  } finally {
    restored.close();
  }
});

test("the existing authorized progress route keeps native activity separate from command rows", async () => {
  const f = await handoffFixture();
  try {
    const { id, codexThreadId } = f.thread;
    f.store.setStatus(id, "running", "current");
    f.store.append(
      id,
      "turn.progress",
      { itemId: "same", label: "Выполняет команду", command: "test" },
      "current",
    );
    const observe = (turnId, status) =>
      f.sessions.nativeWork.observe(f.store.thread(id), "hook/completed", {
        threadId: codexThreadId,
        turnId,
        run: {
          id: "same",
          eventName: "subagentStart",
          handlerType: "agent",
          scope: "turn",
          entries: [{ kind: "context", text: "PRIVATE" }],
          status,
        },
      });
    observe("current", "completed");
    observe("older", "failed");
    observe(null, "stopped");
    const url = `/api/threads/${id}/progress`;
    assert.equal((await f.app.inject({ url })).statusCode, 401);
    const progress = async (query) => {
      const response = await f.app.inject({ url: url + query, headers: f.headers });
      assert.equal(response.statusCode, 200);
      assert.doesNotMatch(response.body, /PRIVATE/);
      return response.json();
    };
    const current = await progress("");
    assert.equal(current.turnId, "current");
    assert.equal(current.items.length, 1);
    assert.equal(current.items[0].text, "test");
    assert.equal(current.activity.steps.length, 1);
    assert.equal(current.activity.steps[0].status, "completed");
    const older = await progress("?turnId=older");
    assert.equal(older.items.length, 0);
    assert.equal(older.activity.steps[0].status, "failed");
    assert.equal((await progress("?turnId=missing")).activity, undefined);
  } finally {
    await f.close();
  }
});

test("native events feed progress and authenticated log downloads; account events stay machine-scoped", async () => {
  const f = await handoffFixture();
  try {
    const r = {
      rpc: f.rpc,
      loaded: new Set([f.thread.id]),
      active: new Set(),
      machineId: "pc",
      touched: 0,
    };
    const emit = (method, p) =>
      f.sessions.notification(r, method, {
        threadId: f.thread.codexThreadId,
        turnId: "turn",
        ...p,
      });
    emit("turn/started", { turn: { id: "turn" } });
    emit("item/started", {
      item: { id: "cmd", type: "commandExecution", command: "pnpm test", status: "inProgress" },
    });
    emit("item/commandExecution/outputDelta", { itemId: "cmd", delta: "working" });
    emit("turn/plan/updated", { plan: [{ step: "Validate", status: "inProgress" }] });
    emit("thread/tokenUsage/updated", {
      tokenUsage: {
        last: { inputTokens: 100, outputTokens: 1, cachedInputTokens: 0, totalTokens: 101 },
        modelContextWindow: 1000,
      },
    });
    emit("turn/diff/updated", { diff: "diff --git a/x b/x\n+change" });
    const url = `/api/threads/${f.thread.id}/commands/cmd?turnId=turn`;
    assert.equal((await f.app.inject({ url })).statusCode, 401);
    const log = await f.app.inject({ url, headers: f.headers });
    assert.equal(log.json().text, "working");
    const progress = (
      await f.app.inject({ url: `/api/threads/${f.thread.id}/progress`, headers: f.headers })
    ).json();
    assert.equal(progress.items[0].itemId, "cmd");
    assert.equal(progress.plan.steps[0].text, "Validate");
    assert.equal(progress.usage.capacity, 1000);
    assert.match(progress.diff.text, /change/);
    const download = await f.app.inject({ url: url + "&download=1", headers: f.headers });
    assert.equal(download.body, "working");
    assert.match(download.headers["content-disposition"], /attachment/);
    f.sessions.notification(r, "account/rateLimits/updated", {
      rateLimits: { credentials: "PRIVATE_ACCOUNT" },
    });
    assert.equal(f.sessions.usageRevision.get("pc"), 1);
    const navigation = (await f.app.inject({ url: "/api/navigation", headers: f.headers })).body;
    assert.doesNotMatch(navigation, /PRIVATE_ACCOUNT|credentials/);
    assert.equal(JSON.parse(navigation).usageRevision.pc, 1);
    emit("item/completed", {
      item: {
        type: "commandExecution",
        id: "cmd",
        command: "pnpm test",
        status: "completed",
        exitCode: 0,
        aggregatedOutput: "done",
      },
    });
    const result = f.store.results(f.thread.id).items[0];
    const output = (
      await f.app.inject({
        url: `/api/threads/${f.thread.id}/results/${result.id}/output`,
        headers: f.headers,
      })
    ).json();
    assert.equal(output.text, "done");
    assert.match(output.downloadUrl, /download=1/);
  } finally {
    await f.close();
  }
});

test("late native work from a loaded writer survives a removed catalog project", async () => {
  const f = await handoffFixture();
  try {
    const runtime = {
      rpc: f.rpc,
      loaded: new Set([f.thread.id]),
      active: new Set(),
      machineId: "pc",
      touched: 0,
    };
    f.sessions.catalog.projects = () => [];
    const event = {
      threadId: f.thread.codexThreadId,
      turnId: "late-turn",
      plan: [{ step: "Complete", status: "completed" }],
    };
    assert.doesNotThrow(() => f.sessions.notification(runtime, "turn/plan/updated", event));
    assert.equal(
      f.sessions.nativeWork.snapshot(f.thread.id, "late-turn").plan.steps[0].text,
      "Complete",
    );
    f.sessions.notification({ ...runtime, loaded: new Set() }, "turn/plan/updated", {
      ...event,
      turnId: "foreign",
    });
    assert.equal(f.sessions.nativeWork.snapshot(f.thread.id, "foreign").plan, undefined);
  } finally {
    await f.close();
  }
});

test("history retains exact failed turn reasons after later turns, isolated from other chats", async () => {
  const f = await handoffFixture();
  try {
    f.store.db.prepare("UPDATE threads SET origin='web' WHERE id=?").run(f.thread.id);
    const other = f.store.createThread("project", randomUUID(), "Other chat");
    for (const turn of ["first", "second"]) {
      f.store.append(f.thread.id, "user.message", { id: turn, text: "Continue" }, turn);
      f.store.append(
        f.thread.id,
        "error",
        {
          code: "CODEX_ERROR",
          message: "Selected model is at capacity. Please try a different model.",
        },
        turn,
      );
      f.store.append(f.thread.id, "turn.completed", { status: "failed" }, turn);
    }
    f.store.append(
      other.id,
      "turn.completed",
      { status: "failed", error: "OTHER PRIVATE ERROR" },
      "first",
    );
    f.store.append(f.thread.id, "user.message", { id: "third", text: "Continue" }, "third");
    f.store.append(f.thread.id, "turn.completed", { status: "completed" }, "third");
    const response = await f.app.inject({
      method: "GET",
      url: `/api/threads/${f.thread.id}/history`,
      headers: f.headers,
    });
    assert.equal(response.statusCode, 200);
    const { turnOutcomes } = response.json();
    assert.equal(turnOutcomes.first.status, "failed");
    assert.match(turnOutcomes.first.error, /at capacity/);
    assert.equal(turnOutcomes.second.status, "failed");
    assert.equal(turnOutcomes.third.status, "completed");
    assert.doesNotMatch(JSON.stringify(turnOutcomes), /OTHER PRIVATE/);
    assert.deepEqual(f.store.turnOutcomes(f.thread.id, ["third"]), { third: turnOutcomes.third });
    assert.deepEqual(f.store.turnOutcomes(f.thread.id, []), {});
  } finally {
    await f.close();
  }
});
