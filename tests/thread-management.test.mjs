import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { managedFixture, runningFixture } from "./thread-management.fixture.mjs";

test("managed groups are native only, revision bound, reserved-safe and empty-only", async (t) => {
  const f = await managedFixture();
  t.after(f.close);
  const { sections, reserved, calls } = f.state;
  const revision = (await f.snapshot()).json().revision;
  const post = (action) => f.manage(action, revision);
  const sectionId = sections[0].id;
  assert.equal((await post({ kind: "removeSection", sectionId: reserved.id })).statusCode, 409);
  assert.equal(
    (await post({ kind: "renameSection", sectionId: reserved.id, name: "busy" })).statusCode,
    409,
  );
  f.state.archived = true;
  assert.equal((await post({ kind: "removeSection", sectionId })).statusCode, 409);
  assert.equal(
    calls.some(([m]) => m === "threadSection/delete"),
    false,
  );
  assert.equal((await post({ kind: "move", sectionId })).statusCode, 200);
  assert.equal((await f.snapshot()).json().selected, sectionId);
  assert.equal((await post({ kind: "move", sectionId: null })).statusCode, 409);
  assert.equal(
    (await f.manage({ kind: "move", sectionId: null }, revision, randomUUID(), "other")).statusCode,
    404,
  );
  f.native.source.cwd = "C:/other";
  assert.equal((await f.snapshot()).statusCode, 409);
  assert.equal(calls.filter(([m]) => m === "thread/section/move").length, 1);
  assert.equal(f.requests("thread/resume").length, 0);
});

test("unknown group creation remains bound to its receipt and cannot be replayed", async (t) => {
  const f = await managedFixture();
  t.after(f.close);
  const revision = (await f.snapshot()).json().revision;
  f.state.lost = true;
  const id = randomUUID();
  const post = () => f.manage({ kind: "createSection", name: "Не повторять" }, revision, id);
  assert.equal((await post()).statusCode, 500);
  assert.equal((await post()).json().error.code, "COMMAND_OUTCOME_UNKNOWN");
  const r = await f.app.inject({
    url: f.path + "/receipt?projectId=project&operation=" + id,
    headers: f.headers,
  });
  assert.equal(r.json().state, "unknown");
  assert.equal(f.state.calls.filter(([m]) => m === "threadSection/create").length, 1);
});
test("process identity, owner, arguments and PID replacement", async (t) => {
  const f = await managedFixture();
  t.after(f.close);
  const first = await f.snapshot("processes");
  assert.doesNotMatch(first.body, /PRIVATE_ARGUMENT|proc-8|test\.js/);
  assert.equal(first.json().editable, false);
  const { token } = first.json().items[0];
  const stop = () => f.manage({ kind: "terminate", token }, first.json().revision);
  assert.equal((await stop()).statusCode, 409);
  (await f.sessions.runtime("project")).loaded.add(f.id);
  f.state.process.itemId = "replacement";
  assert.equal((await stop()).statusCode, 409);
  f.state.process.itemId = "i1";
  f.state.process.cpuPercent = 22;
  assert.equal((await stop()).json().terminated, true);
  assert.deepEqual(
    f.state.calls.filter(([m]) => m.endsWith("/terminate")),
    [["thread/backgroundTerminals/terminate", { threadId: f.threadId, processId: "proc-8" }]],
  );
  assert.equal((await stop()).statusCode, 409);
});
test("skills cannot be written with raw paths, stale identity or substituted workspace", async (t) => {
  const f = await managedFixture();
  t.after(f.close);
  const first = await f.snapshot("skills");
  assert.doesNotMatch(first.body, /SKILL.md|admin/);
  const { items, revision } = first.json();
  assert.equal(items.length, 1);
  const action = { kind: "skill", token: items[0].token, enabled: false };
  assert.equal((await f.manage({ ...action, path: "C:/other" }, revision)).statusCode, 400);
  f.state.skill.path = "C:/Project/different/SKILL.md";
  assert.equal((await f.manage(action, revision)).statusCode, 409);
  assert.equal(
    f.state.calls.some(([m]) => m === "skills/config/write"),
    false,
  );
  const fresh = (await f.snapshot("skills")).json();
  assert.equal(
    (await f.manage({ ...action, token: fresh.items[0].token }, fresh.revision)).json().enabled,
    false,
  );
  f.native.source.status.type = "notLoaded";
  assert.equal((await f.snapshot("memory")).json().loaded, false);
  assert.equal(f.requests("thread/resume").length, 0);
});
test("related chats expose only visible same-project checkouts, no arbitrary attachment transfer or repeated writes", async (t) => {
  const f = await managedFixture();
  t.after(f.close);
  const other = f.store.createThread("project", randomUUID(), "Parent");
  const wrong = f.store.createThread("project", randomUUID(), "Other checkout");
  const hidden = f.store.createThread("project", randomUUID(), "Archived");
  f.store.db.prepare("UPDATE threads SET archived=1 WHERE id=?").run(hidden.id);
  f.store.db.prepare("UPDATE threads SET workingDirectory=? WHERE id=?").run("C:/Else", wrong.id);
  f.native.source.forkedFromId = other.codexThreadId;
  const snap = async () => (await f.snapshot("related")).json();
  const a = await snap();
  assert.deepEqual(a.origin, { id: other.id, title: "Parent" });
  assert.deepEqual(a.topics, []);
  assert(!JSON.stringify(a).includes("private-key"));
  const op = randomUUID();
  const post = () => f.manage({ kind: "addTopic", name: "Ветка #1" }, a.revision, op);
  assert.equal((await post()).statusCode, 200);
  assert.equal((await post()).statusCode, 200);
  assert.equal(f.state.calls.filter(([m]) => m === "thread/attachment/add").length, 1);
  const b = await snap();
  assert.equal(b.topics[0].name, "ветка #1");
  f.state.owners = [
    f.threadId,
    other.codexThreadId,
    wrong.codexThreadId,
    hidden.codexThreadId,
    randomUUID(),
  ].map((threadId) => ({ threadId, archived: false }));
  const linked = async (topic) =>
    f.app.inject({
      url: f.path + "?projectId=project&tab=related&topic=" + topic,
      headers: f.headers,
    });
  const response = await linked(b.topics[0].token);
  assert.deepEqual(response.json().related, [{ id: other.id, title: "Parent" }]);
  assert.equal(response.payload.includes(other.codexThreadId), false);
  assert.equal((await linked("0".repeat(64))).statusCode, 409);
  assert.equal(f.state.calls.filter(([m]) => m === "thread/attachmentOwner/list").length, 1);
  assert.equal(
    (await f.manage({ kind: "removeTopic", token: "a".repeat(64) }, b.revision)).statusCode,
    409,
  );
  assert.equal(
    (await f.manage({ kind: "removeTopic", token: b.topics[0].token }, b.revision)).statusCode,
    200,
  );
  assert.equal(f.requests("thread/resume").length, 0);
});

test("current-turn effort requires a matching live Hub task, never changes chat defaults, and has one receipt", async (t) => {
  const f = await runningFixture();
  t.after(f.close);
  const settings = f.store.threadSettings(f.id);
  const initial = await f.snapshot("turn");
  assert.equal(initial.statusCode, 200, initial.body);
  assert(!initial.body.includes(f.live.id));
  const { revision, editable, efforts } = initial.json();
  assert.equal(editable, true);
  assert.deepEqual(efforts, ["low", "high", "xhigh"]);
  assert.deepEqual(f.live.reads[0], {
    threadId: f.threadId,
    limit: 1,
    sortDirection: "desc",
    itemsView: "notLoaded",
  });
  const update = { kind: "turnEffort", effort: "low" };
  const act = (op) => f.manage(update, revision, op);
  assert.equal((await f.manage({ ...update, turnId: f.live.id }, revision)).statusCode, 400);
  assert.equal((await f.manage({ ...update, effort: "unsupported" }, revision)).statusCode, 409);
  await f
    .manage({ ...update, effort: "low", model: "other" }, revision)
    .then((r) => assert.equal(r.statusCode, 400));
  const old = f.live.id;
  f.live.id = randomUUID();
  assert.equal((await act()).statusCode, 409);
  f.store.setStatus(f.id, "running", f.live.id);
  assert.equal((await act()).statusCode, 409);
  f.live.id = old;
  f.store.setStatus(f.id, "running", old);
  f.runtime.loaded.delete(f.id);
  assert.equal((await act()).statusCode, 409);
  f.runtime.loaded.add(f.id);
  f.runtime.active.delete(f.id);
  assert.equal((await act()).statusCode, 409);
  f.runtime.active.add(f.id);
  f.store.db.prepare("UPDATE threads SET activitySource='external' WHERE id=?").run(f.id);
  assert.equal((await act()).statusCode, 409);
  f.store.db.prepare("UPDATE threads SET activitySource='hub' WHERE id=?").run(f.id);
  f.native.source.model = "foreign";
  assert.equal((await act()).statusCode, 409);
  f.native.source.model = "qa-model";
  assert.deepEqual(f.live.updates, []);
  const op = randomUUID();
  const applied = await act(op);
  assert.equal(applied.statusCode, 200, applied.body);
  assert.equal(applied.json().turnUpdate, "applied");
  assert.deepEqual((await act(op)).json(), applied.json());
  assert.deepEqual(f.live.updates, [{ threadId: f.threadId, turnId: old, effort: "low" }]);
  f.live.result = "targetUnavailable";
  assert.equal((await act()).json().turnUpdate, "targetUnavailable");
  assert.deepEqual(f.store.threadSettings(f.id), settings);
  for (const method of [
    "turn/start",
    "thread/resume",
    "thread/settings/update",
    "turn/interrupt",
    "turn/steer",
  ])
    assert.equal(f.requests(method).length, 0);
});

test("a lost turn-effort response cannot replay even when the same turn is still running", async (t) => {
  const f = await runningFixture();
  t.after(f.close);
  const { revision } = (await f.snapshot("turn")).json();
  f.live.lost = true;
  const op = randomUUID();
  const act = () => f.manage({ kind: "turnEffort", effort: "low" }, revision, op);
  assert((await act()).statusCode >= 400);
  assert((await act()).statusCode >= 400);
  assert.equal(f.live.updates.length, 1);
});
