import { randomUUID } from "node:crypto";
import { actionsFixture } from "./thread-actions.fixture.mjs";

export async function managedFixture(origin) {
  const f = await actionsFixture(origin);
  const { source } = f.native;
  const path = "/api/threads/" + f.id + "/manage";
  const original = f.rpc.request.bind(f.rpc);
  const state = {
    reserved: { id: "01984de2-8f74-7c91-a3b2-5c5e937cf318", name: "Pinned", appearance: null },
    sections: [{ id: randomUUID(), name: "Позже" }],
    topics: [],
    owners: [],
    calls: [],
    lost: false,
    archived: false,
    process: {
      command: "node test.js --secret PRIVATE_ARGUMENT",
      cwd: "C:/Project",
      processId: "proc-8",
      osPid: 123,
      itemId: "i1",
      cpuPercent: 2.4,
      rssKb: 10240,
    },
    skill: {
      name: "mobile-checks",
      path: "C:/Project/.agents/skills/mobile-checks/SKILL.md",
      scope: "repo",
      enabled: true,
    },
  };
  f.rpc.request = async (method, p) => {
    if (method === "thread/turns/list" && p.itemsView === "summary" && p.limit === 24)
      return {
        data: [
          {
            id: "turn1",
            startedAt: 1730000000,
            durationMs: 4000,
            status: "completed",
            items: [
              { type: "userMessage", content: [{ type: "text", text: "Первый тестовый запрос" }] },
              { type: "commandExecution", command: "PRIVATE_COMMAND" },
            ],
            metadata: {
              data: [{ turnId: "turn1", record: { type: "fileEdits", files: [{}, {}] } }],
            },
          },
          {
            id: "turn2",
            startedAt: 1729999999,
            status: "interrupted",
            items: [{ type: "userMessage", content: [{ type: "text", text: "Другой запрос" }] }],
            metadata: { data: [] },
          },
        ],
      };
    if (
      !method.startsWith("thread/attachment") &&
      ![
        "thread/section/move",
        "thread/memory/read",
        "thread/memoryMode/set",
        "skills/list",
        "skills/config/write",
      ].includes(method) &&
      !method.startsWith("threadSection/") &&
      !method.startsWith("thread/backgroundTerminals/") &&
      !(method === "thread/list" && p.sectionId)
    )
      return original(method, p);
    state.calls.push([method, p]);
    const find = () => state.sections.find((s) => s.id === p.sectionId);
    switch (method) {
      case "thread/attachment/list":
        return {
          data: [
            ...state.topics,
            { attachmentType: "foreign", identityKey: "private-key", payload: "secret" },
          ],
          nextCursor: null,
        };
      case "thread/attachment/add": {
        const attachment = { ...p, id: randomUUID() };
        state.topics.push(attachment);
        return { outcome: "created", attachment };
      }
      case "thread/attachment/remove":
        state.topics = state.topics.filter((tag) => tag.identityKey !== p.identityKey);
        return {};
      case "thread/attachmentOwner/list":
        return { data: state.owners, nextCursor: null };

      case "threadSection/list":
        return { data: [state.reserved, ...state.sections], nextCursor: null };
      case "threadSection/create": {
        const section = { id: randomUUID(), name: p.name };
        state.sections.push(section);
        if (state.lost) throw Error("acknowledgement lost");
        return { section };
      }
      case "threadSection/update":
        return { section: Object.assign(find(), { name: p.name }) };
      case "threadSection/delete":
        state.sections = state.sections.filter((s) => s.id !== p.sectionId);
        return {};
      case "thread/section/move":
        source.section = p.sectionId === state.reserved.id ? state.reserved : (find() ?? null);
        return {};
      case "thread/list":
        return { data: p.archived && state.archived ? [{ id: "other" }] : [], nextCursor: null };
      case "thread/memory/read":
        return { summary: "Запомнить настройки редактора" };
      case "thread/memoryMode/set":
        return {};
      case "thread/backgroundTerminals/list":
        return { data: state.process ? [state.process] : [], nextCursor: null };
      case "thread/backgroundTerminals/terminate":
        state.process = null;
        return { terminated: true };
      case "skills/list":
        return {
          data: [
            {
              cwd: "C:/Project",
              skills: [
                state.skill,
                { ...state.skill, name: "admin", scope: "admin", path: "C:/admin/SKILL.md" },
              ],
            },
          ],
        };
      case "skills/config/write":
        state.skill.enabled = p.enabled;
        return { effectiveEnabled: p.enabled };
    }
  };
  const snapshot = async (tab = "sections", projectId = "project") =>
    f.app.inject({ url: path + "?" + new URLSearchParams({ tab, projectId }), headers: f.headers });
  const manage = (action, revision, operation = randomUUID(), projectId = "project") =>
    f.app.inject({
      url: path,
      method: "POST",
      payload: { action, revision, projectId },
      headers: { ...f.headers, "idempotency-key": operation },
    });
  return { ...f, state, snapshot, manage, path };
}

// Synthetic native owner. This does not submit a user message or acquire a real writer.
export async function runningFixture(origin) {
  const f = await managedFixture(origin);
  const runtime = await f.sessions.runtime("project");
  const live = { id: randomUUID(), result: "applied", updates: [], reads: [] };
  runtime.loaded.add(f.id);
  runtime.active.add(f.id);
  f.store.setStatus(f.id, "running", live.id);
  f.store.db.prepare("UPDATE threads SET activitySource='hub' WHERE id=?").run(f.id);
  Object.assign(f.native.source, {
    model: "qa-model",
    status: { type: "active", activeFlags: [] },
  });
  const request = f.rpc.request.bind(f.rpc);
  f.rpc.request = async (method, p) => {
    if (method === "thread/turns/list" && p.limit === 1 && p.itemsView === "notLoaded") {
      live.reads.push(p);
      return { data: [{ id: live.id, status: "inProgress" }] };
    }
    if (method === "turn/settings/update") {
      live.updates.push(p);
      if (live.lost) throw Error("lost acknowledgement");
      return { status: live.result };
    }
    return request(method, p);
  };
  return { ...f, runtime, live };
}
