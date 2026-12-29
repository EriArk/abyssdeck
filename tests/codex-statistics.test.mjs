import assert from "node:assert/strict";
import test from "node:test";
import { codexStatistics } from "../apps/hub/dist/codex-statistics.js";
import { handoffFixture } from "./handoff-fixture.mjs";

test("one explicit read projects validated aggregates for the selected machine only", async (t) => {
  const f = await handoffFixture();
  t.after(f.close);
  const calls = [];
  const rpc = f.rpc.request.bind(f.rpc);
  f.rpc.request = async (m, p) => {
    if (m === "account/usage/read") {
      calls.push([m, p]);
      return {
        summary: {
          lifetimeTokens: 123456789,
          peakDailyTokens: -5,
          invalid: "secret",
          longestStreakDays: 0,
        },
        dailyUsageBuckets: [
          { startDate: "2024-02-29", tokens: 2 },
          { startDate: "2023-02-29", tokens: 4 },
          { startDate: "2024-02-27", tokens: 1 },
          { startDate: "2024-02-27", tokens: 1 },
          { startDate: "2024-02-28", tokens: 2 },
          { startDate: "2024-02-28", tokens: 12 },
          { startDate: "2024-02-26", tokens: "14" },
          { startDate: "2024-02-24", tokens: Number.MAX_SAFE_INTEGER + 1 },
        ],
        threadUsage: { name: "secret" },
      };
    }
    return rpc(m, p);
  };
  const read = (name, id = "pc") =>
    f.app.inject({ headers: f.headers, url: "/api/machines/" + id + "/codex-statistics/" + name });
  assert.equal((await read("all")).statusCode, 400);
  assert.equal((await read("usage?threadId=x")).statusCode, 400);
  assert.equal((await read("usage", "missing")).statusCode, 404);
  assert.equal(calls.length, 0);
  const r = await read("usage");
  assert.equal(r.statusCode, 200, r.body);
  assert.equal(r.json().machineId, "pc");
  assert.equal(r.json().total, 123456789);
  assert.equal(r.json().longestStreak, 0);
  assert.deepEqual(r.json().days, [
    { date: "2024-02-27", tokens: 1 },
    { date: "2024-02-29", tokens: 2 },
  ]);
  assert.match(r.headers["cache-control"], /no-store/);
  assert.doesNotMatch(r.body, /secret|peak/);
  assert.deepEqual(calls, [["account/usage/read", {}]]);
  for (const m of [
    "thread/start",
    "turn/start",
    "thread/resume",
    "thread/search",
    "account/rateLimitResetCredit/consume",
  ])
    assert.equal(f.calls.filter((row) => row.method === m).length, 0);
});

test("client diagnostics limit exposed metrics, even for an older backend", async () => {
  const metrics = async (m) => {
    if (m === "server/diagnostics")
      return {
        process: { id: 4567, residentMemoryBytes: 23456, secret: true },
        gauges: [
          { name: "core.turns.active", value: 0 },
          { name: "secret", value: 123 },
        ],
      };
    if (m === "thread/loaded/list")
      return { data: ["secret", "secret", "another"], nextCursor: "secret" };
    throw Error("unexpected call");
  };
  const result = await codexStatistics({ request: metrics }, "target", "process");
  assert.equal(result.active, 0);
  assert.equal(result.loaded, 2);
  assert.equal(result.additional, true);
  assert.equal(result.resident, 23456);
  assert.doesNotMatch(JSON.stringify(result), /secret|4567|another/);
  const partial = await codexStatistics(
    {
      request: async (m) => {
        if (m === "server/diagnostics") throw Error("not supported");
        return metrics(m);
      },
    },
    "target",
    "process",
  );
  assert.equal(partial.loaded, 2);
  assert.equal(partial.active, undefined);
  for (const kind of ["process", "usage"])
    await assert.rejects(
      codexStatistics(
        {
          request: async () => {
            throw Error("secret");
          },
        },
        "target",
        kind,
      ),
      (e) => e.statusCode === 409 && !e.message.includes("secret"),
    );
});

test("loaded chat count follows opaque cursors, deduplicates IDs and marks incomplete reads", async () => {
  for (const mode of ["normal", "loop", "loss", "invalid", "endless"]) {
    const calls = [];
    const result = await codexStatistics(
      {
        request: async (method, params) => {
          if (method === "server/diagnostics") return { process: { physicalFootprintBytes: 0 } };
          assert.equal(method, "thread/loaded/list");
          calls.push(params);
          if (calls.length === 1) return { data: ["alpha", "beta"], nextCursor: "private" };
          if (mode === "loss") throw Error("private");
          if (mode === "invalid") return { data: ["gamma", {}] };
          return {
            data: ["beta", "gamma"],
            nextCursor:
              mode === "normal" ? null : mode === "loop" ? "private" : "key" + calls.length,
          };
        },
      },
      "machine",
      "process",
    );
    assert.deepEqual(calls.slice(0, 2), [{ limit: 100 }, { limit: 100, cursor: "private" }]);
    assert.equal(calls.length, mode === "endless" ? 20 : 2);
    assert.equal(result.loaded, mode === "loss" || mode === "invalid" ? 2 : 3);
    assert.equal(result.footprint, 0);
    assert.equal(result.additional, mode !== "normal");
    assert.doesNotMatch(JSON.stringify(result), /private|alpha|beta|gamma/);
  }
});

test("chat usage is an explicit, identity-checked read with no account fallback or native writes", async (t) => {
  const f = await handoffFixture();
  t.after(f.close);
  const requests = [];
  let response, after;
  const original = f.rpc.request.bind(f.rpc);
  f.rpc.request = async (m, p) => {
    if (m !== "account/usage/read") return original(m, p);
    requests.push(p);
    after?.();
    return { summary: { lifetimeTokens: 55555 }, threadUsage: response };
  };
  const read = (query = "projectId=project") =>
    f.app.inject({ url: "/api/threads/" + f.thread.id + "/usage?" + query, headers: f.headers });
  assert.equal((await read("projectId=wrong")).statusCode, 404);
  assert.equal((await read("projectId=project&threadId=forged")).statusCode, 400);
  assert.equal(requests.length, 0);
  const id = f.thread.codexThreadId;
  const valid = {
    threadId: id,
    estimatedUsageCreditsMicros: 1200000,
    nativeUsageUsdMicros: null,
    estimatedUsageUsdMicros: 0,
    groups: [
      {
        estimatedUsageCreditsMicros: 0,
        model: "gpt-qa",
        reasoningEffort: "high",
        speed: "fast",
        totalTokens: 0,
        inputTokens: 11,
        cachedInputTokens: -2,
        outputTokens: null,
        apiKey: "PRIVATE",
      },
      { model: "/PRIVATE/path", estimatedUsageCreditsMicros: 10, outputTokens: 2 },
      { estimatedUsageCreditsMicros: -1 },
    ],
  };
  for (const bad of [
    null,
    { ...valid, threadId: "other" },
    { ...valid, estimatedUsageCreditsMicros: 1.2 },
    { ...valid, groups: null },
  ]) {
    response = bad;
    const r = await read();
    assert.equal(r.statusCode, 409, r.body);
    assert.doesNotMatch(r.body, /55555|PRIVATE|other/);
  }
  response = valid;
  const r = await read();
  assert.equal(r.statusCode, 200, r.body);
  assert.match(r.headers["cache-control"], /no-store/);
  assert.deepEqual(r.json(), {
    creditsMicros: 1200000,
    estimatedUsdMicros: 0,
    incomplete: true,
    groups: [
      { creditsMicros: 0, model: "gpt-qa", effort: "high", speed: "fast", total: 0, input: 11 },
      { creditsMicros: 10, output: 2 },
    ],
  });
  assert(!r.body.includes(id));
  after = () => f.store.db.prepare("UPDATE threads SET archived=1 WHERE id=?").run(f.thread.id);
  const changed = await read();
  assert.equal(changed.statusCode, 409);
  assert.equal((await read()).statusCode, 409);
  assert.equal(requests.length, 6);
  assert(requests.every((p) => p.threadId === id));
  assert(
    !f.calls.some((c) =>
      [
        "turn/start",
        "thread/resume",
        "thread/start",
        "account/rateLimitResetCredit/consume",
      ].includes(c.method),
    ),
  );
});
