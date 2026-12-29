import assert from "node:assert/strict";
import test from "node:test";
import {
  inventoryToolName,
  nativeMentions,
  previewCatalog,
  readNativeInventory,
} from "../apps/hub/dist/native-inventory.js";
import { HubError } from "../packages/shared/dist/index.js";
import { catalogReply } from "./native-inventory-catalog.fixture.mjs";

const cwd = "/work/Case";
test("stored and live tool names share a bounded public alphabet", () => {
  for (const input of [
    null,
    1,
    "/PRIVATE",
    "C:\\PRIVATE",
    "sk-1234567890abcdef",
    "x".repeat(201),
    "Authorization:PRIVATE",
    "https://example.invalid/?signature=PRIVATE",
    "x\nother",
  ]) {
    assert.equal(inventoryToolName(input), "");
  }
  assert.equal(inventoryToolName("mcp__office__find-v2"), "mcp__office__find-v2");
});
function sections(packets) {
  return Object.fromEntries(
    packets.flatMap((p) => [p, ...(p.related ?? [])]).map((g) => [g.kind, g]),
  );
}

test("concurrent snapshots never mix connector tools between chats, even if one arrives late", async () => {
  const late = Promise.withResolvers();
  const rpc = async (method, params) => {
    if (method !== "mcpServerStatus/list") return catalogReply(method, params);
    if (params.threadId === "first") await late.promise;
    return {
      data: [
        {
          name: "same_toolbox",
          runtimeStatus: "connected",
          tools: {
            [params.threadId + "_read"]: { _meta: { connector_id: "sheets" } },
            other_app: { _meta: { connectorId: "other" } },
          },
        },
        {
          name: "stale",
          runtimeStatus: "disabled",
          tools: {
            stale_read: { _meta: { connectorId: "sheets" } },
          },
        },
      ],
    };
  };
  const first = readNativeInventory(rpc, cwd, "first");
  const second = sections(await readNativeInventory(rpc, cwd, "second"));
  late.resolve();
  const previous = sections(await first);
  assert.deepEqual(previous.apps.items[0].tools, ["first_read"]);
  assert.deepEqual(second.apps.items[0].tools, ["second_read"]);
  assert.doesNotMatch(JSON.stringify(previous), /second_read/);
  assert.doesNotMatch(JSON.stringify(second), /first_read/);
});

test("public catalog uses only bounded snapshot reads, exact sources and closed config fields", async () => {
  const calls = [];
  const packets = await readNativeInventory(
    async (method, params) => {
      calls.push([method, params]);
      return catalogReply(method, params);
    },
    cwd,
    "native-id",
  );
  const groups = sections(packets);
  assert.deepEqual(
    packets.slice(0, 3).map((g) => g.kind),
    ["skills", "plugins", "mcp"],
  );
  assert.deepEqual(Object.keys(groups).sort(), [
    "apps",
    "capabilities",
    "config",
    "features",
    "hooks",
    "mcp",
    "models",
    "modes",
    "plugins",
    "profiles",
    "providers",
    "skills",
  ]);
  const byMethod = Object.fromEntries(calls);
  assert.equal(calls.length, 13);
  assert.deepEqual(byMethod["app/installed"], { forceRefresh: false, threadId: "native-id" });
  assert.deepEqual(byMethod["plugin/installed"], { cwds: [cwd] });
  assert.deepEqual(byMethod["skills/list"], { cwds: [cwd], forceReload: false });
  assert.deepEqual(byMethod["hooks/list"], { cwds: [cwd] });
  assert.deepEqual(byMethod["config/read"], { cwd, includeLayers: false, excludeOrigins: true });
  assert.deepEqual(byMethod["permissionProfile/list"], { cwd, limit: 100 });
  assert.deepEqual(byMethod["mcpServerStatus/list"], {
    detail: "toolsAndAuthOnly",
    limit: 100,
    threadId: "native-id",
  });
  assert.deepEqual(byMethod["modelProvider/capabilities/read"], {});
  assert.deepEqual(byMethod["experimentalFeature/list"], {
    limit: 100,
    compact: true,
    threadId: "native-id",
    cursor: "PRIVATE",
  });
  assert.doesNotMatch(
    JSON.stringify(packets),
    /PRIVATE|otherHook|https?:|SKILL\.md|Signature|example\.invalid/,
  );
  assert.equal(groups.skills.items[0].pluginId, "places@market");
  assert.equal(groups.skills.items[0].insert, "$map-reports");
  assert.equal(groups.plugins.items[1].insert, undefined);
  assert.equal(groups.plugins.items[1].unavailable, true);
  assert.equal(groups.hooks.items[0].name, "Перед вызовом инструмента");
  assert.equal(groups.hooks.items[1].unavailable, true);
  assert.equal(groups.hooks.problems, 1);
  assert.equal(groups.mcp.items[0].pluginId, groups.plugins.items[0].pluginId);
  assert.deepEqual(groups.apps.items[0].tools, ["address_lookup", "route_preview"]);
  assert.equal(groups.apps.items[1].tools, undefined);
  assert.match(JSON.stringify(groups.models.items[0]), /Очень высокое, Длительный режим/);
  assert.equal(groups.models.items.length, 1);
  assert.equal(groups.providers.items[0].description, "Собственный шлюз");
  assert.deepEqual(
    groups.capabilities.items.map((i) => i.unavailable),
    [false, true],
  );
  assert.equal(groups.modes.items[0].name, "План");
  assert.equal(groups.profiles.items[1].unavailable, true);
  assert.equal(groups.features.items[0].unavailable, true);
  assert.equal(groups.features.items[2].name, "Локальный поиск");
  assert.equal(groups.features.more, false);
  assert.match(JSON.stringify(groups.config), /Запись в проекте/);
});

test("unsupported, opaque and timed-out catalogs fail independently, keeping adjacent reads", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const late = Promise.withResolvers();
  const observed = [];
  const output = readNativeInventory(
    async (method, params) => {
      if (method === "modelProvider/list")
        throw new HubError(400, "CODEX_METHOD_UNSUPPORTED", "PRIVATE");
      if (method === "plugin/installed") return late.promise;
      if (method === "config/read") return { unknown: "PRIVATE" };
      if (method === "experimentalFeature/list" && params.cursor) throw new Error("PRIVATE");
      return catalogReply(method, params);
    },
    cwd,
    undefined,
    (group) => observed.push(group),
  );
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(observed.length, 8);
  t.mock.timers.tick(10001);
  const groups = sections(await output);
  assert.equal(groups.plugins.failure, "timeout");
  assert.equal(groups.providers.failure, "unsupported");
  assert.equal(groups.capabilities.available, true);
  assert.equal(groups.config.failure, "unavailable");
  assert.equal(groups.profiles.available, true);
  assert.equal(groups.features.more, true);
  assert.equal(groups.features.items.length, 2);
  late.resolve({ marketplaces: [] });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(observed.length, 9);
  assert.doesNotMatch(JSON.stringify(observed), /PRIVATE/);
});

test("exact directory comparison never aliases truncated native roots or inserts ambiguous skills", async () => {
  const answer = async () => ({
    data: [
      { cwd: cwd.toLowerCase(), skills: [{ name: "lowercase", enabled: true, path: "/PRIVATE" }] },
      {
        cwd,
        skills: [
          { name: "pdf", enabled: true, path: "/first" },
          { name: "pdf", enabled: true, path: "/second" },
          {
            name: "clean",
            enabled: true,
            path: "/third",
            interface: { shortDescription: "Authorization: Bearer PRIVATE" },
          },
          { name: "local", description: "C:\\PRIVATE\\folder", enabled: false },
          { name: "$900", description: "token=PRIVATE", enabled: true, path: "/fourth" },
        ],
      },
    ],
  });
  const groups = sections(await readNativeInventory(answer, cwd));
  assert.deepEqual(
    groups.skills.items.map((i) => i.insert),
    [undefined, undefined, "$clean", undefined, undefined],
  );
  assert.doesNotMatch(JSON.stringify(groups.skills), /PRIVATE|lowercase|first|second/);
  assert.deepEqual(await nativeMentions(answer, cwd, "native", "$pdf"), []);
  const prefix = "/" + "x".repeat(4096);
  const wrong = async () => ({
    data: [{ cwd: prefix + "1", skills: [{ name: "pdf", enabled: true, path: "/secret" }] }],
  });
  assert.deepEqual(await nativeMentions(wrong, prefix + "2", "native", "$pdf"), []);
  assert.equal(sections(await readNativeInventory(wrong, prefix + "2")).skills.available, false);
});

test("caps feature cursors and tool lists, restricting legacy plugin discovery to local marketplaces", async () => {
  const calls = [];
  const data = await readNativeInventory(async (m, p) => {
    calls.push([m, p]);
    if (m === "experimentalFeature/list")
      return { data: [{ name: "test", enabled: true }], nextCursor: "PRIVATE" };
    if (m === "plugin/installed") throw new HubError(400, "CODEX_METHOD_UNSUPPORTED", "PRIVATE");
    if (m === "mcpServerStatus/list")
      return {
        data: [
          {
            name: "stress",
            runtimeStatus: "connected",
            tools: Object.fromEntries(Array.from({ length: 450 }, (_, i) => ["command_" + i, {}])),
          },
        ],
      };
    return catalogReply(m, p);
  }, cwd);
  assert.deepEqual(calls.find(([m]) => m === "plugin/list")[1], {
    cwds: [cwd],
    forceRefetch: false,
    marketplaceKinds: ["local"],
  });
  assert.equal(calls.filter(([m]) => m === "experimentalFeature/list").length, 2);
  assert.equal(sections(data).features.more, true);
  assert.equal(sections(data).mcp.items[0].tools.length, 400);
  assert.match(sections(data).mcp.items[0].detail, /частично/);
});

test("later MCP, model and permission pages preserve the exact request and keep cursors private", async () => {
  const counts = new Map();
  const groups = sections(
    await readNativeInventory(
      async (method, params) => {
        if (!["mcpServerStatus/list", "model/list", "permissionProfile/list"].includes(method))
          return catalogReply(method, params);
        counts.set(method, (counts.get(method) ?? 0) + 1);
        const cursor = "PRIVATE-" + method;
        if (params.cursor) assert.equal(params.cursor, cursor);
        assert.equal(params.limit, 100);
        if (method === "mcpServerStatus/list") {
          assert.equal(params.threadId, "this-chat");
          assert.equal(params.detail, "toolsAndAuthOnly");
          return params.cursor
            ? {
                data: [
                  {
                    name: "second",
                    runtimeStatus: "connected",
                    tools: { read: { _meta: { connector_id: "sheets" } } },
                  },
                ],
              }
            : { data: [{ name: "first", tools: {} }], nextCursor: cursor };
        }
        if (method === "model/list") {
          assert.equal(params.includeHidden, false);
          if (params.cursor) throw new Error("PRIVATE");
          return {
            data: [{ id: "visible", model: "visible", displayName: "Visible" }],
            nextCursor: cursor,
          };
        }
        assert.equal(params.cwd, cwd);
        return { data: [{ id: params.cursor ? "two" : "one", allowed: true }], nextCursor: cursor };
      },
      cwd,
      "this-chat",
    ),
  );
  assert.deepEqual([...counts.values()], [2, 2, 2]);
  assert.deepEqual(
    groups.mcp.items.map((i) => i.name),
    ["first", "second"],
  );
  assert.equal(groups.mcp.more, false);
  assert.deepEqual(groups.apps.items[0].tools, ["read"]);
  assert.equal(groups.models.problems, 1);
  assert.equal(groups.models.items.length, 1);
  assert.equal(groups.models.more, true);
  assert.equal(groups.profiles.items.length, 2);
  assert.equal(groups.profiles.more, true);
  assert.doesNotMatch(JSON.stringify(groups), /PRIVATE/);
});

test("catalog preview projects read-only details for exact enabled IDs and omits marketplace paths", async () => {
  const calls = [];
  const lookup = (kind, id, source = catalogReply) =>
    previewCatalog(
      async (m, p) => {
        calls.push([m, p]);
        return source(m, p);
      },
      cwd,
      "native",
      { kind, id },
    );
  const app = await lookup("app", "sheets");
  assert.deepEqual(calls.at(-1), [
    "app/read",
    { threadId: "native", appIds: ["sheets"], includeTools: true },
  ]);
  assert.equal(app.items[0].label, "Только чтение");
  assert.equal(app.items[1].label, "Выключено");
  const plugin = await lookup("plugin", "places@market");
  assert.deepEqual(calls.at(-1), [
    "plugin/read",
    { marketplacePath: "/PRIVATE", pluginName: "places" },
  ]);
  assert.deepEqual(
    plugin.items.map((e) => e.name),
    ["map-draw", "Поиск маршрутов", "map_lookup"],
  );
  assert.doesNotMatch(JSON.stringify([app, plugin]), /PRIVATE|https?:|installUrl|onboarding/);
  const cutoff = calls.length;
  for (const [kind, id] of [
    ["app", "offline"],
    ["app", "absent"],
    ["plugin", "locked@another"],
    ["plugin", "places@other"],
  ]) {
    await assert.rejects(lookup(kind, id), { code: "CATALOG_CHANGED" });
  }
  assert.ok(calls.slice(cutoff).every(([m]) => m.endsWith("/installed")));
  await assert.rejects(
    lookup("app", "sheets", (m, p) =>
      m === "app/read" ? { apps: [{ id: "other" }] } : catalogReply(m, p),
    ),
    { code: "CATALOG_CHANGED" },
  );
  await assert.rejects(
    lookup("plugin", "places@market", (m, p) => {
      const value = catalogReply(m, p);
      if (m === "plugin/read") value.plugin.marketplacePath = "/WRONG";
      return value;
    }),
    { code: "CATALOG_CHANGED" },
  );
});
test("explicit discovery is scoped to one catalog, tolerates a missing provider and doesn't disclose cursors", async () => {
  const calls = [];
  const query = { kind: "search", scope: "all", query: "Atlas" };
  const result = await previewCatalog(
    async (m, p) => {
      calls.push([m, p]);
      return catalogReply(m, p);
    },
    cwd,
    "native",
    query,
  );
  assert.deepEqual(
    result.items.map((i) => i.name),
    ["Atlas Карты", "Atlas Схемы"],
  );
  assert.equal(result.incomplete, false);
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE|https?:|insert|onboarding/);
  assert.deepEqual(calls.find(([m]) => m === "plugin/search")[1], {
    limit: 30,
    searchTerm: "Atlas",
    cwds: [cwd],
  });
  assert.deepEqual(
    calls.filter(([m]) => m === "app/list").map(([, p]) => p.threadId),
    ["native", "native"],
  );
  const partial = await previewCatalog(
    async (m, p) => {
      if (m === "plugin/search") throw new Error("PRIVATE");
      return catalogReply(m, p);
    },
    cwd,
    "native",
    query,
  );
  assert.equal(partial.incomplete, true);
  assert.equal(partial.items.length, 1);
  assert.doesNotMatch(JSON.stringify(partial), /PRIVATE/);
});
