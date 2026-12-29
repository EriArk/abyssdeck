import { randomUUID } from "node:crypto";
import { HubError } from "../packages/shared/dist/index.js";
import { actionsFixture } from "./thread-actions.fixture.mjs";

export async function forkFixture(origin) {
  const f = await actionsFixture(origin);
  f.store.db.prepare("UPDATE threads SET origin='web' WHERE id=?").run(f.id);
  const first = {
    id: "first",
    status: "completed",
    items: [
      {
        id: "first-user",
        type: "userMessage",
        content: [{ type: "text", text: "Что сейчас работает?" }],
      },
      { id: "comment", type: "agentMessage", phase: "commentary", text: "Проверяю соединение…" },
      {
        id: "answer",
        type: "agentMessage",
        phase: "final_answer",
        text: "Сервер доступен, можно работать с телефона.",
      },
    ],
  };
  const second = {
    id: "second",
    status: "completed",
    items: [
      {
        id: "second-user",
        type: "userMessage",
        content: [{ type: "text", text: "А что с компьютером?" }],
      },
      {
        id: "latest",
        type: "agentMessage",
        phase: "final_answer",
        text: "Компьютер сейчас выключен.",
      },
    ],
  };
  const source = { projectId: "project", turnId: first.id, messageId: "answer" };
  for (const turn of [first, second])
    for (const item of turn.items) {
      if (item.type === "agentMessage") f.store.append(f.id, "assistant.completed", item, turn.id);
      else
        f.store.append(f.id, "user.message", { id: item.id, text: item.content[0].text }, turn.id);
    }
  const original = f.rpc.request.bind(f.rpc);
  const fixture = { single: true, result: {}, lost: false, record: undefined };
  const created = [];
  f.rpc.request = async (method, params) => {
    if (method === "thread/read" && created.includes(params.threadId))
      return { thread: { ...f.native.source, id: params.threadId, turns: [] } };
    if (method === "thread/items/list" && !params.turnId) {
      const turns = params.threadId === f.threadId ? [second, first] : [first];
      return {
        data: turns.flatMap((t) => [...t.items].reverse().map((item) => ({ item, turnId: t.id }))),
      };
    }
    if (
      !["thread/turns/list", "thread/items/list", "thread/items/read", "thread/fork"].includes(
        method,
      )
    )
      return original(method, params);
    f.calls.push({ method, params });
    if (method === "thread/turns/list") {
      if (params.threadId !== f.threadId) return { data: [first] };
      if (params.itemsView === "notLoaded" && !params.cursor)
        return { data: [second], nextCursor: "p2" };
      return { data: params.cursor ? [first] : [second, first] };
    }
    if (method === "thread/items/read" && !fixture.single)
      throw new HubError(400, "CODEX_METHOD_UNSUPPORTED", "unavailable");
    if (method === "thread/items/read" || method === "thread/items/list") {
      const turn = params.turnId === "first" ? first : second;
      return {
        data: fixture.record
          ? [fixture.record]
          : turn.items.map((item) => ({ turnId: turn.id, item })),
      };
    }
    const child = {
      ...f.native.source,
      id: randomUUID(),
      forkedFromId: f.threadId,
      ...fixture.result,
    };
    created.push(child.id);
    if (fixture.lost) throw Error("lost ack");
    return { thread: child };
  };
  const path = "/api/threads/" + f.id + "/fork";
  const fork = (from = source, operation = randomUUID(), other = {}) =>
    f.app.inject({
      method: "POST",
      url: path,
      headers: { ...f.headers, "idempotency-key": operation },
      payload: { from, ...other },
    });
  const status = (operation, projectId = "project") =>
    f.app.inject({
      url: path + "/receipt?operation=" + operation + "&projectId=" + projectId,
      headers: f.headers,
    });
  return { ...f, fixture, first, source, created, fork, status };
}
