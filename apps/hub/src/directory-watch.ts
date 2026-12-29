import { randomUUID } from "node:crypto";
import { posix, win32 } from "node:path";
import type { CodexClient } from "@codex-web/codex";
import { normalizedProjectPath } from "@codex-web/machines";
import type { MachineConfig } from "@codex-web/shared";

type Listener = Pick<CodexClient, "request" | "on" | "off" | "closed">;
type WatchOptions = {
  machine: MachineConfig;
  root: string;
  relative: string;
  signal: AbortSignal;
  check: () => void;
  changed: () => void;
  lost: () => void;
};

// Only the invalidation leaves this adapter. Native event paths can include
// private or unlisted entries. They are never logged, cached or sent to the page.
export async function watchDirectory(rpc: Listener, options: WatchOptions) {
  const { machine, root, relative, signal, check, changed, lost } = options;
  const windows = machine.type === "ssh-windows";
  const path = windows ? win32 : posix;
  const base = normalizedProjectPath(machine, root);
  const directory = normalizedProjectPath(machine, path.resolve(base, relative));
  const key = (s: string) => (windows ? s.toLowerCase() : s);
  const canonical = (s: unknown) => {
    if (typeof s !== "string" || !path.isAbsolute(s)) return "";
    try {
      return key(normalizedProjectPath(machine, s));
    } catch {
      return "";
    }
  };
  const scoped = path.relative(base, directory).split(path.sep).join("/");
  if (scoped !== relative || scoped.startsWith("../") || scoped === ".." || path.isAbsolute(scoped))
    throw new Error("Invalid scope");
  const watchId = randomUUID();
  let subscribed = false,
    released = false,
    registered = false,
    dirty = false;
  const unwatch = () => {
    if (!registered || rpc.closed) return;
    registered = false;
    void rpc.request("fs/unwatch", { watchId }).catch(() => {});
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const release = () => {
    if (released) return;
    released = true;
    if (timer) clearTimeout(timer);
    rpc.off("notification", observe);
    rpc.off("fault", fault);
    signal.removeEventListener("abort", release);
    // The same connection owns the handle. Never unwatch on its replacement.
    unwatch();
  };
  const fault = () => {
    release();
    lost();
  };
  const flush = () => {
    timer = undefined;
    if (released || !subscribed || signal.aborted) return;
    try {
      check();
      changed();
    } catch {
      fault();
    }
  };
  const observe = (method: string, params: Record<string, unknown>) => {
    if (
      method !== "fs/changed" ||
      params.watchId !== watchId ||
      released ||
      !Array.isArray(params.changedPaths)
    )
      return;
    if (
      !params.changedPaths.some((raw) => {
        const file = canonical(raw);
        return !!file && (file === key(directory) || path.dirname(file) === key(directory));
      })
    )
      return;
    if (!subscribed) {
      dirty = true;
      return;
    }
    timer ??= setTimeout(flush, 175);
  };
  signal.throwIfAborted();
  check();
  rpc.on("notification", observe);
  rpc.on("fault", fault);
  signal.addEventListener("abort", release, { once: true });
  try {
    const result = await rpc.request("fs/watch", { watchId, path: directory }).finally(() => {
      // Unwatch after registration settles, even if the viewer left earlier.
      // An RPC timeout might mean a lost acknowledgement.
      registered = true;
      if (released) unwatch();
    });
    signal.throwIfAborted();
    check();
    if (released || canonical(result.path) !== key(directory))
      throw new Error("Unverified watch path");
    const metadata = await rpc.request("fs/getMetadata", { path: directory }).catch(() => null);
    signal.throwIfAborted();
    check();
    if (released || (metadata && (metadata.isDirectory !== true || metadata.isSymlink !== false)))
      throw new Error("Changed watch path");
    subscribed = true;
    if (dirty) timer = setTimeout(flush, 175);
    return {
      modifiedAtMs: typeof metadata?.modifiedAtMs === "number" ? metadata.modifiedAtMs : null,
      release,
    };
  } catch (error) {
    release();
    throw error;
  }
}
