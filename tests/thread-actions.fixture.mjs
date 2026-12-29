import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { HubError } from "../packages/shared/dist/index.js";
import { handoffFixture, origin, settings } from "./handoff-fixture.mjs";

export async function actionsFixture(publicOrigin = origin, options = {}) {
  const f = await handoffFixture(publicOrigin, undefined, options);
  const id = f.thread.id;
  const threadId = f.thread.codexThreadId;
  f.store.setPreferences({ machineClients: { pc: "web" } });
  f.store.setThreadSettings(id, settings);
  const native = {
    source: {
      id: threadId,
      cwd: "C:/Project",
      updatedAt: 51,
      canAcceptDirectInput: true,
      status: { type: "idle" },
    },
    goal: null,
    loseAck: false,
    goalsAvailable: true,
    reviewThreadId: threadId,
  };
  const original = f.rpc.request.bind(f.rpc);
  const methods = new Set([
    "thread/read",
    "thread/resume",
    "thread/goal/get",
    "thread/goal/set",
    "thread/goal/clear",
    "review/start",
    "thread/compact/start",
  ]);
  const notify = (method, p) => f.rpc.emit("notification", method, { threadId, ...p });
  f.rpc.request = async (method, params) => {
    if (!methods.has(method) || params.threadId !== threadId) return original(method, params);
    f.calls.push({ method, params });
    if (method === "thread/read" || method === "thread/resume")
      return { thread: { ...native.source, turns: [] } };
    if (method === "thread/goal/get") {
      if (!native.goalsAvailable) throw new HubError(400, "CODEX_METHOD_UNSUPPORTED", "fixture");
      return { goal: native.goal };
    }
    if (native.loseAck) throw new Error("lost acknowledgement");
    if (method === "thread/goal/set") {
      const goal = {
        threadId,
        tokensUsed: 0,
        timeUsedSeconds: 0,
        createdAt: 1,
        updatedAt: 1,
        ...(params.objective ? {} : native.goal),
        ...params,
        privateField: "never forward this",
      };
      native.goal = goal;
      notify("thread/goal/updated", { goal });
      if (params.status === "active")
        notify("turn/started", { turn: { id: randomUUID(), status: "inProgress" } });
      return { goal };
    }
    if (method === "thread/goal/clear") {
      native.goal = null;
      notify("thread/goal/cleared", {});
      return { cleared: true };
    }
    if (method === "review/start")
      return {
        reviewThreadId: native.reviewThreadId,
        turn: { id: randomUUID(), status: "inProgress" },
      };
    if (method === "thread/compact/start") {
      notify("turn/started", { turn: { id: randomUUID(), status: "inProgress" } });
      return {};
    }
  };
  const path = "/api/threads/" + id + "/actions";
  const read = (projectId = "project") =>
    f.app.inject({ url: path + "?projectId=" + projectId, headers: f.headers });
  const view = async () => {
    const r = await read();
    assert.equal(r.statusCode, 200, r.body);
    return r.json();
  };
  const post = async (action, revision, key = randomUUID(), projectId = "project") =>
    f.app.inject({
      method: "POST",
      url: path,
      headers: { ...f.headers, "idempotency-key": key },
      payload: { action, projectId, revision: revision ?? (await view()).revision },
    });
  const receipt = (key, projectId = "project") =>
    f.app.inject({
      url: path + "/receipt?projectId=" + projectId + "&operation=" + key,
      headers: f.headers,
    });
  const requests = (method) => f.calls.filter((c) => c.method === method).map((c) => c.params);
  return { ...f, id, threadId, native, requests, notify, read, view, post, receipt };
}
