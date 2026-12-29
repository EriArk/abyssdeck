import assert from "node:assert/strict";
import { PassThrough } from "node:stream";
import test from "node:test";
import { NativePipe, nativeAppPage } from "../ops/gpt-native/pipe.mjs";
import { NativeRendererReader } from "../ops/gpt-native/renderer.mjs";

test("only the exact original and restored native main pages qualify", () => {
  const url = "app://-/index.html";
  for (const suffix of ["", "?restoreLastRoute=1"])
    assert.ok(nativeAppPage({ type: "page", url: url + suffix }));
  for (const suffix of ["?restoreLastRoute=0", "?restoreLastRoute=1&extra=1", "#other", "/other"])
    assert.equal(nativeAppPage({ type: "page", url: url + suffix }), false);
  assert.equal(nativeAppPage({ type: "iframe", url }), false);
  assert.equal(nativeAppPage({ type: "page", url: "https://example.com/index.html" }), false);
});

function fixture(t, respond) {
  const input = new PassThrough(),
    output = new PassThrough(),
    calls = [];
  const pipe = new NativePipe(input, output);
  input.on("data", (frame) => {
    const call = JSON.parse(frame.subarray(0, -1).toString());
    calls.push(call);
    const result = respond?.(call);
    if (result !== undefined) {
      const frame = Buffer.from(
        JSON.stringify({
          id: call.id,
          ...(call.sessionId ? { sessionId: call.sessionId } : {}),
          result,
        }) + "\0",
      );
      output.write(frame.subarray(0, 7));
      output.write(frame.subarray(7));
    }
  });
  t.after(() => pipe.close());
  return { pipe, input, output, calls };
}

test("inherited pipe selects only the guarded native renderer and detaches without any TCP discovery", async (t) => {
  const f = fixture(t, (call) => {
    if (call.method === "Target.getTargets")
      return {
        targetInfos: [
          { type: "page", url: "app://-/index.html", targetId: "main" },
          { type: "page", url: "https://other.test", targetId: "other" },
        ],
      };
    if (call.method === "Target.attachToTarget") return { sessionId: "session" };
    if (call.method === "Runtime.evaluate")
      return {
        result: {
          value: call.params.expression.startsWith("!!")
            ? true
            : { ok: true, value: { writesEnabled: false } },
        },
      };
    return {};
  });
  const reader = new NativeRendererReader({ transport: f.pipe });
  assert.deepEqual(await reader.inspectAccount(), { writesEnabled: false });
  assert.equal(f.calls.at(-1).method, "Target.detachFromTarget");
  assert.equal(f.calls.filter((c) => c.method === "Target.attachToTarget").length, 1);
});

test("pipe abort and EOF reject pending reads without resending", async (t) => {
  const f = fixture(t),
    abort = new AbortController();
  const pending = f.pipe.call("Target.getTargets", {}, abort.signal);
  abort.abort();
  await assert.rejects(pending, /CANCELLED/);
  assert.equal(f.calls.length, 1);
  const lost = f.pipe.call("Target.getTargets", {}, AbortSignal.timeout(1000));
  f.output.end();
  await assert.rejects(lost, /PIPE_CLOSED/);
  assert.equal(f.calls.length, 2);
});

test("history-sized pipe responses do not close the native connection", async (t) => {
  const text = "x".repeat(5 * 1024 ** 2);
  const f = fixture(t, (call) => ({ text: call.method === "Runtime.evaluate" ? text : "ok" }));
  const large = await f.pipe.call(
    "Runtime.evaluate",
    {},
    AbortSignal.timeout(3000),
    "main",
    20 * 1024 ** 2,
  );
  assert.equal(large.text, text);
  assert.equal(f.pipe.closed, false);
  await assert.rejects(
    f.pipe.call("Runtime.evaluate", {}, AbortSignal.timeout(3000), "main", 2 * 1024 ** 2),
    /RESPONSE_TOO_LARGE|PIPE_CLOSED/,
  );
});

test("cross-session responses and oversized pipe frames close the transport", async (t) => {
  const f = fixture(t);
  const pending = f.pipe.call("Runtime.evaluate", {}, AbortSignal.timeout(1000), "expected");
  f.output.write(JSON.stringify({ id: 1, sessionId: "other", result: {} }) + "\0");
  await assert.rejects(pending, /PIPE_CLOSED/);
  const other = fixture(t),
    huge = other.pipe.call("Target.getTargets", {}, AbortSignal.timeout(1000));
  other.output.write(Buffer.alloc(4 * 1024 * 1024 + 1));
  await assert.rejects(huge, /PIPE_CLOSED/);
});
