import assert from "node:assert/strict";
import test from "node:test";
import { controlsLab } from "./native-controls.fixture.mjs";

test("installed Codex through Hub: cold read, goal, older branch, review and compaction with loopback model", {
  skip: !process.env.ABYSSDECK_TEST_CODEX,
}, async (t) => {
  const { f, id, methods, events, requests, request, read, until, close } = await controlsLab();
  t.after(close);
  const path = "threads/" + id;
  const view = () => request(path + "/actions?projectId=project");
  const act = async (action) =>
    request(path + "/actions", { projectId: "project", revision: (await view()).revision, action });
  assert.equal((await view()).idle, true);
  const raw = await read();
  assert.equal(raw.turns.length, 2);
  const first = raw.turns[0];
  const reply = first.items.find((x) => x.type === "agentMessage");
  const child = await request(path + "/fork", {
    from: { projectId: "project", turnId: first.id, messageId: reply.id },
  });
  const copy = await read(f.store.thread(child.id).codexThreadId);
  const relations = (thread) =>
    request("threads/" + thread + "/manage?projectId=project&tab=related");
  assert.equal((await relations(child.id)).origin.id, id);
  assert.deepEqual(
    (await relations(id)).branches.map((row) => row.id),
    [child.id],
  );
  assert.deepEqual(
    copy.turns.map((row) => row.id),
    [first.id],
  );
  assert.equal((await read()).turns.length, 2);
  assert.equal(
    (await act({ kind: "saveGoal", objective: "Check temporary files", tokenBudget: 500 })).goal
      .status,
    "paused",
  );
  assert.equal((await view()).goal.objective, "Check temporary files");
  assert.equal((await act({ kind: "clearGoal" })).goal, null);
  assert.equal((await view()).goal, null);
  assert.equal(methods.includes("thread/resume"), false);
  assert.equal(requests.length, 2);
  const review = await act({
    kind: "review",
    target: { type: "custom", instructions: "Review local README" },
  });
  assert.ok(review.turnId);
  await until(() => events.includes("turn/completed") && !f.store.thread(id).activeTurnId);
  assert.equal((await view()).idle, true);
  assert.equal(methods.filter((m) => m === "thread/resume").length, 1);
  assert.ok((await read()).turns.some((turn) => turn.id === review.turnId));
  const n = events.length;
  assert.equal((await act({ kind: "compact" })).kind, "compact");
  await until(() => events.slice(n).includes("turn/completed") && !f.store.thread(id).activeTurnId);
  assert.equal((await view()).idle, true);
  assert.equal(methods.filter((m) => m === "thread/resume").length, 1);
  assert.equal(methods.filter((m) => m === "thread/compact/start").length, 1);
  assert.equal(methods.includes("turn/start"), false);
  assert.equal((await read()).id, raw.id);
});
