import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { forkFixture } from "./thread-fork.fixture.mjs";

async function setup(t) {
  const f = await forkFixture();
  t.after(f.close);
  return f;
}
for (const direct of [true, false])
  test(
    "branch uses the exact older final answer and never resumes the parent (direct " + direct + ")",
    async (t) => {
      const f = await setup(t),
        operation = randomUUID();
      f.fixture.single = direct;
      const r = await f.fork(f.source, operation);
      assert.equal(r.statusCode, 200, r.body);
      assert.equal(f.requests("thread/fork").length, 1);
      assert.deepEqual(f.requests("thread/fork")[0], {
        threadId: f.threadId,
        lastTurnId: "first",
        excludeTurns: true,
        deferGoalContinuation: true,
        cwd: "C:/Project",
        approvalPolicy: "on-request",
        sandbox: "workspace-write",
      });
      assert.equal(f.requests("thread/items/list").length, direct ? 0 : 1);
      assert.equal(r.json().projectId, "project");
      assert.equal(r.json().settings.access, "workspace");
      assert.notEqual(r.json().id, f.id);
      assert.equal((await f.fork(f.source, operation)).json().id, r.json().id);
      assert.equal((await f.status(operation)).json().result.id, r.json().id);
      assert.equal((await f.status(operation, "wrong")).statusCode, 404);
      assert.equal(f.created.length, 1);
      assert.equal(f.requests("thread/resume").length + f.requests("turn/start").length, 0);
    },
  );
test("missing or changed answer, interrupted work, mismatched project or path cannot silently use latest", async (t) => {
  const f = await setup(t);
  for (const delta of [
    { turnId: "gone" },
    { messageId: "latest" },
    { messageId: "comment" },
    { messageId: "first-user" },
    { projectId: "wrong" },
  ]) {
    const key = randomUUID();
    assert.ok((await f.fork({ ...f.source, ...delta }, key)).statusCode >= 400);
    assert.equal((await f.status(key)).json().state, "missing");
  }
  f.first.status = "failed";
  assert.equal((await f.fork()).statusCode, 409);
  f.first.status = "completed";
  f.fixture.record = { turnId: "second", item: f.first.items[2] };
  assert.equal((await f.fork()).statusCode, 409);
  f.fixture.record = undefined;
  f.native.source.cwd = "D:/Elsewhere";
  assert.equal((await f.fork()).statusCode, 409);
  assert.equal(
    (await f.fork(f.source, randomUUID(), { attachments: [randomUUID()] })).statusCode,
    400,
  );
  assert.equal(f.created.length, 0);
});
for (const mode of ["lost", "wrong parent", "wrong path"])
  test("ambiguous branch result " + mode + " stays protected", async (t) => {
    const f = await setup(t),
      key = randomUUID();
    if (mode === "lost") f.fixture.lost = true;
    else
      f.fixture.result =
        mode === "wrong path" ? { cwd: "D:/Elsewhere" } : { forkedFromId: randomUUID() };
    const response = await f.fork(f.source, key);
    assert.ok(response.statusCode >= 500);
    assert.equal((await f.status(key)).json().state, "unknown");
    assert.ok((await f.fork(f.source, key)).statusCode >= 400);
    assert.equal(f.created.length, 1);
    assert.equal(f.store.threadByCodex(f.created[0]), undefined);
  });
test("archived history is never acquired to branch", async (t) => {
  const f = await setup(t);
  f.store.db.prepare("UPDATE threads SET historyMode='saved' WHERE id=?").run(f.id);
  assert.equal((await f.fork()).statusCode, 409);
  assert.equal(f.requests("thread/read").length, 0);
  assert.equal(f.requests("thread/fork").length, 0);
});
