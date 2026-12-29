import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import test from "node:test";
import { CodexClient } from "../packages/codex/dist/index.js";

function channel() {
  const wire = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(),
    stdout: new PassThrough(),
    stderr: new PassThrough(),
  });
  const calls = [];
  wire.stdin.on("data", (v) => calls.push(JSON.parse(String(v))));
  return {
    calls,
    client: new CodexClient(wire, 2500),
    send: (v) => wire.stdout.write(JSON.stringify(v) + "\n"),
  };
}
for (const fallback of [false, true]) {
  test(
    "search cancellation only targets its own " +
      (fallback ? "fallback" : "streaming") +
      " request",
    async () => {
      const { calls, client, send } = channel();
      const a = new AbortController(),
        b = new AbortController(),
        rows = [];
      const query = { searchTerm: "first" };
      const pending = client.searchThreads(query, a.signal, () =>
        assert.fail("received stale data"),
      );
      const unaffected = client.searchThreads({ searchTerm: "second" }, b.signal, (v) =>
        rows.push(...v),
      );
      if (fallback) {
        send({ id: calls[0].id, error: { code: -32601, message: "unsupported" } });
        await new Promise(setImmediate);
        assert.equal(calls[2].method, "thread/search");
        assert.deepEqual(calls[2].params, query);
      }
      const target = calls.at(fallback ? 2 : 0);
      a.abort();
      await assert.rejects(pending, { name: "AbortError" });
      const cancel = calls.at(-1);
      assert.equal(cancel.method, target.method + "/cancel");
      assert.deepEqual(cancel.params, { requestId: target.id });
      send({ id: cancel.id, result: {} });
      send({ id: target.id, result: { data: ["stale"] } });
      send({ method: "thread/search/partial", params: { requestId: target.id, data: ["stale"] } });
      send({ id: calls[1].id, result: { data: ["fresh"] } });
      await unaffected;
      assert.deepEqual(rows, ["fresh"]);
      assert.equal(client.listenerCount("notification"), 0);
      assert.equal(calls.length, fallback ? 4 : 3);
    },
  );
}
test("a completed or cancelled lookup never opens a later fallback", async () => {
  const { calls, client, send } = channel();
  const a = new AbortController();
  const read = client.searchThreads({}, a.signal, () => assert.fail());
  send({ id: calls[0].id, error: { code: -32601 } });
  a.abort();
  await assert.rejects(read, { name: "AbortError" });
  assert.equal(calls.length, 1);
  assert.equal(client.listenerCount("notification"), 0);
});
