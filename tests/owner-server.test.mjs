import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { Catalog } from "../apps/hub/dist/catalog.js";
import { ExternalActivity } from "../apps/hub/dist/externalActivity.js";
import { Store } from "../apps/hub/dist/store.js";
import { configSchema } from "../packages/shared/dist/index.js";

function sample(root) {
  const ssh = { target: "hub-host", configFile: "/private/ssh/config" };
  return {
    hub: { publicBaseUrl: "https://example.test", databasePath: ":memory:", resultsPath: root },
    auth: {},
    devices: [{ id: "hub-host", name: "Сервер", ssh, platform: "linux" }],
    machines: [
      {
        id: "pc",
        name: "Mac",
        type: "ssh-linux",
        ssh: { target: "pc" },
        codex: { activityNode: "/usr/bin/node" },
      },
      {
        id: "hub-host",
        name: "Сервер",
        ownerServer: true,
        type: "ssh-linux",
        ssh,
        allowedProjectRoots: ["/storage/Projects"],
        codex: {
          activityNode: "/usr/bin/node",
          launcher: "/private/bridge.mjs",
          persistent: true,
          sqliteHome: "/private/state",
          appServerSocket: "/run/user/1000/private/codex.sock",
        },
        remote: { provider: "vnc", host: "desktop", port: 5900, passwordSecret: "DESKTOP_PRIVATE" },
      },
    ],
    projects: [
      { id: "pc-project", name: "PC", machineId: "pc", workingDirectory: "/work/pc" },
      {
        id: "owner",
        name: "Рабочая папка",
        machineId: "hub-host",
        workingDirectory: "/storage/Projects/Workspace",
      },
    ],
  };
}

test("only the matching direct owner device can become a server machine", () => {
  assert.doesNotThrow(() => configSchema.parse(sample("/tmp")));
  for (const change of [
    (c) => c.devices.pop(),
    (c) => {
      c.devices[0].workspaceMachineId = "other";
    },
    (c) => {
      c.devices[0].ssh = { ...c.devices[0].ssh, configFile: "/other" };
    },
    (c) => {
      c.machines[1].ssh = { ...c.machines[1].ssh, target: "unrelated" };
    },
    (c) => {
      delete c.machines[1].allowedProjectRoots;
    },
    (c) => {
      delete c.machines[1].codex.sqliteHome;
    },
  ]) {
    const c = sample("/tmp");
    change(c);
    assert.equal(configSchema.safeParse(c).success, false);
  }
});

test("a stalled PC cannot block the server, duplicate its reads or relabel PC work", {
  timeout: 4000,
}, async () => {
  const root = mkdtempSync(join(tmpdir(), "server-catalog-"));
  const config = configSchema.parse(sample(root));
  const store = new Store(":memory:");
  const stalled = Promise.withResolvers();
  let catalogReads = 0,
    activityReads = 0;
  const catalog = new Catalog(config, store, async (machineId) => ({
    request: async (method) => {
      if (machineId === "pc") await stalled.promise;
      if (method === "project/list" && machineId === "hub-host") catalogReads++;
      return { data: [] };
    },
  }));
  const first = store.createThread("pc-project", "pc-native", "PC");
  const observer = new ExternalActivity(
    config,
    store,
    catalog,
    async () => root,
    async () => false,
    () => {},
    async (m) => {
      if (m.id !== "hub-host") return [];
      activityReads++;
      return [
        {
          threadId: "pc-native",
          turnId: "server-turn",
          status: "inProgress",
          startedAt: 1,
          updatedAt: 1,
        },
      ];
    },
  );
  const pending = Promise.all([catalog.refresh(), observer.refresh()]);
  try {
    await Promise.all([catalog.refresh(false, "hub-host"), observer.refresh("hub-host")]);
    assert.equal(activityReads, 1);
    assert.equal(catalogReads, 1);
    assert.equal(store.thread(first.id).activeTurnId, null);
    const exposed = catalog.publicProjects().find((p) => p.id === "owner");
    assert.equal(exposed.ownerServer, true);
    assert.equal(exposed.remoteAvailable, true);
    assert.equal(exposed.machineId, "hub-host");
    assert.equal(catalog.machines().filter((m) => m.ownerServer).length, 1);
    assert.doesNotMatch(
      JSON.stringify([catalog.machines(), exposed]),
      /private\/|DESKTOP_PRIVATE|\.sock|\.mjs/,
    );
  } finally {
    stalled.resolve();
    await pending;
    await observer.close();
    await catalog.closeChatLogs();
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});
