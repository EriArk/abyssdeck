import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { handoffFixture, settings } from "./handoff-fixture.mjs";

test("catalog levels, Fast and audio are checked per model and survive a settings reload", async (t) => {
  const f = await handoffFixture();
  t.after(() => f.close());
  await f.release();
  const original = f.rpc.request.bind(f.rpc);
  f.rpc.request = async (method, params) => {
    const reply = await original(method, params);
    if (method === "model/list") {
      const model = reply.data[0];
      model.serviceTiers = [{ id: "priority", name: "Fast" }];
      model.inputModalities.push("audio");
      model.supportedReasoningEfforts.push(
        { reasoningEffort: "persistent" },
        { reasoningEffort: "future_level" },
      );
    }
    return reply;
  };
  const caps = await f.sessions.capabilities("project");
  assert.equal(caps.models[0].supportsAudio, true);
  assert.deepEqual(caps.models[0].efforts.slice(-2), ["persistent", "future_level"]);
  const value = { ...settings, effort: "persistent", fast: true };
  const answer = await f.send(randomUUID(), { text: "Test", settings: value });
  assert.equal(answer.statusCode, 200, answer.body);
  assert.equal(f.calls.find((c) => c.method === "turn/start").params.serviceTier, "priority");
  await f.sessions.setSettings(f.thread.id, { ...value, fast: false });
  await f.sessions.setSettings(f.thread.id, value);
  assert.deepEqual(f.store.threadSettings(f.thread.id), value);
  const update = () => f.calls.findLast((c) => c.method === "thread/settings/update").params;
  assert.equal(update().serviceTier, "priority");
  assert.equal(update().collaborationMode.settings.reasoning_effort, "persistent");
  await assert.rejects(f.sessions.setSettings(f.thread.id, { ...value, model: "qa-text" }), {
    code: "FAST_UNAVAILABLE",
  });
  await assert.rejects(f.sessions.setSettings(f.thread.id, { ...value, effort: "not_offered" }), {
    code: "EFFORT_UNAVAILABLE",
  });
  await f.sessions.setSettings(f.thread.id, { ...value, fast: false });
  assert.equal(update().serviceTier, null);
});

test("native search streams only visible exact project threads and skips server archives", async (t) => {
  const f = await handoffFixture();
  t.after(() => f.close());
  const old = f.store.createThread("project", randomUUID(), "Recovered");
  f.store.db.prepare("UPDATE threads SET historyMode='saved' WHERE id=?").run(old.id);
  let reads = 0;
  f.rpc.searchThreads = async (params, signal, receive) => {
    assert.equal(params.currentAccountOnly, true);
    assert(!signal.aborted);
    reads++;
    const visible = {
      thread: { id: f.thread.codexThreadId, cwd: "C:/Project" },
      snippet: "unique match",
    };
    receive([
      { thread: { id: old.codexThreadId, cwd: "C:/Project" }, snippet: "old" },
      { thread: { id: f.thread.codexThreadId, cwd: "C:/Other" }, snippet: "wrong path" },
      { thread: { id: "unknown", cwd: "C:/Project" }, snippet: "unknown" },
      visible,
    ]);
    receive([visible]);
    return {};
  };
  const url = "/api/workspace/search/native?q=unique";
  assert.equal((await f.app.inject({ url })).statusCode, 401);
  const run = async (extra) =>
    (await f.app.inject({ url: url + extra, headers: f.headers })).body
      .trim()
      .split("\n")
      .map((x) => JSON.parse(x));
  const page = await run("&projectId=project");
  assert.equal(page.length, 2);
  assert.equal(page[0].target.id, f.thread.id);
  assert.equal(page[0].snippet, "unique match");
  assert.equal(page[1].done, true);
  assert.deepEqual(await run("&threadId=" + old.id), [{ done: true, truncated: false }]);
  assert.equal(reads, 1);
  assert(!f.calls.some((c) => c.method === "thread/resume"));
});

test("media preview supplies image and PCM only when supported and keeps the original", {
  skip: process.platform === "win32",
}, async (t) => {
  const f = await handoffFixture();
  t.after(() => f.close());
  const bytes = execFileSync("ffmpeg", [
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    "color=c=green:s=160x120:r=10:d=1",
    "-f",
    "lavfi",
    "-i",
    "sine=frequency=440:duration=1",
    "-c:v",
    "mpeg4",
    "-c:a",
    "aac",
    "-movflags",
    "frag_keyframe+empty_moov",
    "-f",
    "mp4",
    "pipe:1",
  ]);
  const a = f.sessions.attachments;
  const file = await a.put(f.thread.id, "screen.mp4", bytes);
  for (const [images, audio, expected] of [
    [true, true, ["text", "localImage", "localAudio"]],
    [true, false, ["text", "localImage"]],
    [false, false, ["text"]],
  ]) {
    const result = await a.prepare(f.sessions.config, f.thread.id, [file.id], images, audio);
    try {
      assert.deepEqual(
        result.input.map((p) => p.type),
        expected,
      );
      const [ref] = JSON.parse(result.input[0].text.split("\n")[1]);
      assert.deepEqual(await readFile(ref.path), bytes);
      for (const input of result.input.slice(1)) {
        const preview = await readFile(input.path);
        if (input.type === "localAudio") assert.equal(preview.readUInt32LE(4), preview.length - 8);
        else assert.equal(preview.readUInt16BE(0), 0xffd8);
      }
    } finally {
      result.release();
    }
  }
});
