import { stat } from "node:fs/promises";
import { handoffFixture } from "./handoff-fixture.mjs";
export async function watchFixture(root, origin) {
  const f = await handoffFixture(origin, undefined, {
    configure(config) {
      config.machines[0].type = "local-linux";
      config.machines[0].allowedProjectRoots = [root];
      config.projects[0].workingDirectory = root;
    },
  });
  f.store.setPreferences({
    projectId: "project",
    threadId: f.thread.id,
    machineClients: { pc: "web" },
    view: "chat",
    theme: "crt-green",
  });
  const original = f.rpc.request.bind(f.rpc);
  const watches = new Map(),
    released = [];
  const starts = [];
  f.rpc.request = async (method, p) => {
    if (method === "fs/watch") {
      starts.push(p);
      watches.set(p.watchId, p.path);
      return { path: p.path };
    }
    if (method === "fs/getMetadata") {
      return {
        isDirectory: true,
        isSymlink: false,
        modifiedAtMs: Math.floor((await stat(p.path)).mtimeMs),
      };
    }
    if (method === "fs/unwatch") {
      released.push(p.watchId);
      watches.delete(p.watchId);
      return {};
    }
    return original(method, p);
  };
  const event = (file, watchId = starts.at(-1).watchId) =>
    f.rpc.emit("notification", "fs/changed", { watchId, changedPaths: [file] });
  return { ...f, event, watches, released, starts };
}
