import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { actionsFixture } from "./thread-actions.fixture.mjs";

const save = { kind: "saveGoal", objective: "Verify both layouts", tokenBudget: 500 };
const start = { kind: "startGoal" };
const compact = { kind: "compact" };
function ok(r) {
  assert.equal(r.statusCode, 200, r.body);
  return r.json();
}
async function setup(t) {
  const f = await actionsFixture();
  t.after(f.close);
  return f;
}
test("thread controls inspect a single source without taking a writer or reading a transcript", async (t) => {
  const f = await setup(t);
  const v = await f.view();
  assert.equal(v.idle, true);
  assert.equal(v.projectFolder, true);
  assert.equal(v.goal, null);
  assert.deepEqual(f.requests("thread/read"), [{ threadId: f.threadId, includeTurns: false }]);
  assert.equal(await f.sessions.owns(f.id), false);
  assert.equal((await f.read("foreign")).statusCode >= 400, true);
  const original = { ...f.native.source };
  for (const patch of [
    { id: randomUUID() },
    { cwd: "C:/Other" },
    { ephemeral: true },
    { parentThreadId: "foreign" },
    { canAcceptDirectInput: false },
  ]) {
    f.native.source = { ...original, ...patch };
    assert.equal((await f.read()).statusCode, 409);
    assert.equal((await f.post(compact, v.revision)).statusCode, 409);
  }
  f.native.source = original;
  f.native.goalsAvailable = false;
  assert.equal((await f.view()).goalsAvailable, false);
  assert.equal((await f.post(save)).statusCode, 409);
  assert.equal(f.requests("thread/resume").length, 0);
  assert.equal(f.requests("thread/goal/set").length, 0);
});
test("only an explicit start runs a goal, budgets preserve usage, events never expose the raw payload", async (t) => {
  const f = await setup(t);
  const v = await f.view();
  const a = ok(await f.post(save, v.revision));
  assert.equal(a.goal.status, "paused");
  assert.equal(a.goal.privateField, undefined);
  assert.equal(f.requests("thread/resume").length, 0);
  assert.equal((await f.post(start, v.revision)).statusCode, 409);
  f.native.goal.tokensUsed = 500;
  assert.equal((await f.post(start)).statusCode, 409);
  f.native.goal.status = "budgetLimited";
  const b = ok(await f.post({ ...save, tokenBudget: null }));
  assert.equal(b.goal.tokenBudget, null);
  assert.equal(b.goal.tokensUsed, 500);
  assert.equal("objective" in f.requests("thread/goal/set").at(-1), false);
  assert.equal((await f.post({ ...save, objective: "Other" })).statusCode, 409);
  assert.equal(ok(await f.post(start)).goal.status, "active");
  assert.equal(f.requests("thread/resume").length, 1);
  assert.equal(f.store.thread(f.id).status, "running");
  assert.equal((await f.post(compact)).statusCode, 409);
  const running = await f.view();
  assert.equal(running.pauseAvailable, true);
  f.native.goal.tokensUsed++;
  f.native.source.updatedAt++;
  assert.equal(ok(await f.post({ kind: "pauseGoal" }, running.revision)).goal.status, "paused");
  assert.equal(f.requests("turn/interrupt").length, 0);
  f.finishTurn();
  assert.equal(ok(await f.post({ kind: "clearGoal" })).goal, null);
  assert.equal((await f.view()).goal, null);
  const events = f.store.db
    .prepare("SELECT payload FROM events WHERE threadId=? AND type='thread.goal'")
    .all(f.id);
  assert.ok(events.length >= 4);
  assert.doesNotMatch(JSON.stringify(events), /never forward/);
  assert.equal(f.requests("turn/start").length, 0);
});
test("compaction admission is distinct from native completion and never repeated on lost HTTP ack", async (t) => {
  const f = await setup(t);
  const key = randomUUID();
  const v = await f.view();
  const result = ok(await f.post(compact, v.revision, key));
  assert.deepEqual(result, { kind: "compact" });
  assert.deepEqual(ok(await f.post(compact, v.revision, key)), result);
  assert.equal(f.requests("thread/compact/start").length, 1);
  assert.deepEqual(ok(await f.receipt(key)), { state: "complete", result });
  assert.notEqual((await f.receipt(key, "other")).statusCode, 200);
  assert.equal((await f.post(save, v.revision, key)).statusCode, 409);
  const turnId = f.store.thread(f.id).activeTurnId;
  assert.ok(turnId);
  for (const method of ["item/started", "item/completed"])
    f.notify(method, {
      turnId,
      item: { type: "contextCompaction", id: "cmp", privateField: "secret" },
    });
  const events = f.store.db
    .prepare(
      "SELECT payload FROM events WHERE threadId=? AND type='thread.compaction' ORDER BY seq",
    )
    .all(f.id);
  assert.deepEqual(
    events.map((r) => JSON.parse(r.payload)),
    [{ completed: false }, { completed: true }],
  );
  f.finishTurn();
  assert.equal(f.store.thread(f.id).status, "completed");
});
test("uncertain receipt persists and source or activity changes stop new actions before dispatch", async (t) => {
  const f = await setup(t);
  const key = randomUUID();
  const v = await f.view();
  f.native.source.updatedAt++;
  assert.equal((await f.post(compact, v.revision, key)).statusCode, 409);
  assert.equal(ok(await f.receipt(key)).state, "missing");
  f.native.source.status = { type: "active" };
  assert.equal((await f.post(compact)).statusCode, 409);
  f.native.source.status = { type: "idle" };
  const next = await f.view();
  f.native.loseAck = true;
  assert.ok((await f.post(compact, next.revision, key)).statusCode >= 500);
  assert.equal(f.store.thread(f.id).status, "unknown");
  assert.equal((await f.post(compact, next.revision, key)).statusCode, 409);
  assert.equal(ok(await f.receipt(key)).state, "unknown");
  assert.equal(f.requests("thread/compact/start").length, 1);
  assert.equal((await f.view()).idle, false);
});
test("inline review supports four explicit targets, binds its turn and avoids duplicate assistant output", async (t) => {
  const f = await setup(t);
  for (const target of [
    { type: "uncommittedChanges" },
    { type: "baseBranch", branch: "release/test" },
    { type: "commit", sha: "deaffab1" },
    { type: "custom", instructions: "Find regressions" },
  ]) {
    const result = ok(await f.post({ kind: "review", target }));
    assert.deepEqual(f.requests("review/start").at(-1), {
      threadId: f.threadId,
      delivery: "inline",
      target,
    });
    assert.equal(f.store.thread(f.id).activeTurnId, result.turnId);
    f.notify("item/completed", {
      turnId: result.turnId,
      item: { type: "exitedReviewMode", review: "Report", id: randomUUID() },
    });
    f.notify("item/completed", {
      turnId: result.turnId,
      item: { type: "agentMessage", text: "Report", id: randomUUID() },
    });
    f.finishTurn();
  }
  assert.equal(
    f.store.db
      .prepare("SELECT COUNT(*) n FROM messages WHERE threadId=? AND text='Report'")
      .get(f.id).n,
    4,
  );
  assert.equal(f.requests("thread/resume").length, 1);
  for (const target of [
    { type: "commit", sha: "HEAD" },
    { type: "baseBranch", branch: "--exec" },
    { type: "baseBranch", branch: "a/../c" },
    { type: "baseBranch", branch: "name\na" },
    { type: "uncommittedChanges", cwd: "bad" },
  ])
    assert.equal((await f.post({ kind: "review", target })).statusCode, 400);
  assert.equal(f.requests("review/start").length, 4);
});
test("saved, diagnostic, archived and external work cannot be taken over by a thread control", async (t) => {
  const f = await setup(t);
  const v = await f.view();
  for (const patch of [
    "historyMode='saved'",
    "archived=1",
    "diagnostic=1",
    "status='running',activitySource='external'",
  ]) {
    f.store.db.prepare("UPDATE threads SET " + patch + " WHERE id=?").run(f.id);
    assert.notEqual((await f.post(compact, v.revision)).statusCode, 200);
    f.store.db
      .prepare(
        "UPDATE threads SET historyMode='paginated',archived=0,diagnostic=0,status='idle',activitySource='hub' WHERE id=?",
      )
      .run(f.id);
  }
  assert.equal(f.requests("thread/resume").length, 0);
  assert.equal(f.requests("thread/compact/start").length, 0);
});
