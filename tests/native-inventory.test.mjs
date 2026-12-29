import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { nativeMentions, readNativeInventory } from "../apps/hub/dist/native-inventory.js";
import { HubError } from "../packages/shared/dist/index.js";
import { settings } from "./handoff-fixture.mjs";
import { inventoryReply } from "./native-inventory.fixture.mjs";
import { actionsFixture } from "./thread-actions.fixture.mjs";

const cwd = "C:/Project";
const reply = async (method, p) => inventoryReply(method, p) ?? { data: [] };
test("a slow plugin read cannot hold back skills, only unsupported clients fall back", async () => {
  const slow = Promise.withResolvers(),
    fast = Promise.withResolvers();
  const calls = [];
  let finished = false;
  const read = readNativeInventory(
    async (m, p) => {
      calls.push(m);
      if (m === "plugin/installed") {
        await slow.promise;
        throw new Error("PRIVATE");
      }
      return reply(m, p);
    },
    cwd,
    "native",
    (group) => {
      if (group.kind === "skills") fast.resolve(group);
    },
  ).then((groups) => {
    finished = true;
    return groups;
  });
  assert.equal((await fast.promise).items[0].insert, "$pdf");
  assert.equal(finished, false);
  slow.resolve();
  const groups = await read;
  assert.equal(groups.length, 9);
  assert.equal(groups[1].available, false);
  assert.ok(!calls.includes("plugin/list"));
  assert.doesNotMatch(JSON.stringify(groups), /PRIVATE|SKILL.md|secret|hidden/);
  const legacy = await readNativeInventory(async (m, p) => {
    if (m === "plugin/installed") throw new HubError(400, "CODEX_METHOD_UNSUPPORTED", "unknown");
    return reply(m, p);
  }, cwd);
  assert.equal(legacy[1].items[0].insert, "[@places](plugin://places@market)");
  assert.equal(legacy[1].items[1].insert, undefined);
  assert.equal(legacy[1].items.length, 2);
});
test("stream and last use are bound to this machine and thread even for the same tool in adjacent chats", async (t) => {
  const f = await actionsFixture();
  t.after(f.close);
  const extra = f.store.createThread("project", randomUUID(), "second");
  const calls = [];
  const real = f.rpc.request.bind(f.rpc);
  f.rpc.request = async (m, p) => {
    calls.push([m, p]);
    return inventoryReply(m, p) ?? real(m, p);
  };
  f.store.append(f.id, "activity.tool", {
    server: "codexweb_browser",
    tool: "observe",
    status: "failed",
    args: "PRIVATE",
  });
  f.store.append(extra.id, "activity.tool", {
    server: "codexweb_browser",
    tool: "tabs",
    status: "completed",
  });
  const prefix = "/api/projects/project/native-inventory";
  const get = (url) => f.app.inject({ url, headers: f.headers });
  const r = await get(prefix + "/stream?threadId=" + f.id);
  assert.equal(r.statusCode, 200);
  assert.match(r.headers["content-type"], /ndjson/);
  assert.doesNotMatch(r.body, /PRIVATE|SKILL.md|hidden/);
  const rows = r.body
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  assert.equal(rows.pop().done, true);
  const groups = Object.fromEntries(rows.map(({ group }) => [group.kind, group]));
  assert.equal(Object.keys(groups).length, 9);
  assert.deepEqual(
    groups.apps.items.map((a) => a.insert),
    ["[$Таблицы](app://sheets)", undefined, undefined],
  );
  assert.deepEqual(groups.mcp.items[0].tools, ["observe", "tabs"]);
  assert.equal(groups.mcp.items[0].state, "Подключён");
  assert.equal(groups.mcp.items[0].lastUse.name, "observe");
  assert.equal(groups.mcp.items[0].lastUse.success, false);
  assert.equal(groups.hooks.problems, 1);
  for (const method of ["app/installed", "mcpServerStatus/list", "experimentalFeature/list"])
    assert.equal(calls.find(([m]) => m === method)[1].threadId, f.threadId);
  assert.equal((await get(prefix)).json().groups.length, 3);
  assert.equal((await get(prefix + "/stream?threadId=" + randomUUID())).statusCode, 404);
  assert.ok(!calls.some(([m]) => /resume|reload|start|config\/write|tools\/call/.test(m)));
  const refreshed = await f.app.inject({
    url: prefix + "/stream?threadId=" + f.id,
    headers: f.headers,
    method: "POST",
  });
  assert.equal(refreshed.statusCode, 200);
  assert.equal(calls.filter(([m]) => m === "config/mcpServer/reload").length, 1);
});
test("only explicit prefix mentions use the matching enabled skill from the exact folder and callable app", async () => {
  const calls = [];
  const resolve = (text) =>
    nativeMentions(
      async (m, p) => {
        calls.push([m, p]);
        return reply(m, p);
      },
      cwd,
      "native",
      text,
    );
  for (const text of ["open $pdf", " \n```$pdf", "a [$Таблицы](app://sheets)", "$900"]) {
    assert.deepEqual(await resolve(text), []);
  }
  assert.deepEqual(calls, []);
  const refs = await resolve(
    "  [@places](plugin://places@market) $pdf $pdf [$Таблицы](app://sheets) проверка",
  );
  assert.deepEqual(refs, [
    { type: "skill", name: "pdf", path: "C:/Tools/pdf/SKILL.md" },
    { type: "mention", name: "Таблицы", path: "app://sheets" },
  ]);
  assert.equal(calls[0][1].cwds[0], cwd);
  assert.equal(calls[1][1].threadId, "native");
  assert.equal(calls.length, 2);
  assert.deepEqual(await resolve("$hidden $disabled test"), []);
  assert.deepEqual(
    await nativeMentions(
      async () => ({
        data: [{ cwd: "/srv/X", skills: [{ name: "pdf", enabled: true, path: "/foreign" }] }],
      }),
      "/srv/x",
      "native",
      "$pdf",
    ),
    [],
  );
  await assert.rejects(resolve("[$Фото](app://offline)"), { code: "APP_UNAVAILABLE" });
  await assert.rejects(resolve("[$Фото](app://sheets)"), { code: "APP_UNAVAILABLE" });
});
test("a marker enters the explicit turn once while unavailable apps cause no dispatch", async (t) => {
  const f = await actionsFixture();
  t.after(f.close);
  const real = f.rpc.request.bind(f.rpc);
  f.rpc.request = async (m, p) => inventoryReply(m, p) ?? real(m, p);
  const denied = await f.send(randomUUID(), { settings, text: "[$Фото](app://offline) test" });
  assert.equal(denied.statusCode, 409, denied.body);
  assert.equal(f.requests("turn/start").length, 0);
  const text = "$pdf [$Таблицы](app://sheets) test";
  const r = await f.send(randomUUID(), { settings, text });
  assert.equal(r.statusCode, 200, r.body);
  const [params] = f.requests("turn/start");
  assert.deepEqual(
    params.input.map((t) => t.type),
    ["text", "skill", "mention"],
  );
  assert.match(params.input[0].text, /\$pdf/);
  assert.equal(params.input[1].path, "C:/Tools/pdf/SKILL.md");
  assert.equal(params.input[2].path, "app://sheets");
});

test("preview rejects another project, the wrong thread and raw sources before any native catalog read", async (t) => {
  const f = await actionsFixture();
  t.after(f.close);
  const calls = [];
  const real = f.rpc.request.bind(f.rpc);
  f.rpc.request = async (m, p) => {
    calls.push(m);
    return inventoryReply(m, p) ?? real(m, p);
  };
  const post = (body, project = "project", thread = f.id) =>
    f.app.inject({
      method: "POST",
      url: "/api/projects/" + project + "/native-inventory/preview?threadId=" + thread,
      headers: f.headers,
      payload: body,
    });
  const q = { kind: "app", id: "sheets" };
  assert.equal((await post({ ...q, path: "/PRIVATE" })).statusCode, 400);
  assert.equal((await post({ ...q, method: "app/read" })).statusCode, 400);
  assert.equal((await post({ kind: "plugin", id: "../../x" })).statusCode, 400);
  assert.equal((await post(q, "other")).statusCode, 404);
  assert.equal((await post(q, "project", randomUUID())).statusCode, 404);
  assert.equal(calls.length, 0);
  const offline = await post({ kind: "app", id: "offline" });
  assert.equal(offline.statusCode, 409);
  assert.ok(!calls.includes("app/read"));
  assert.ok(!calls.includes("thread/resume"));
});
