import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { mkdir, mkdtemp, rename, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { watchDirectory } from "../apps/hub/dist/directory-watch.js";
import { watchFixture } from "./directory-watch.fixture.mjs";

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), "deck-watch-"));
  await mkdir(join(root, "sub"));
  const f = await watchFixture(root, "http://127.0.0.1");
  await f.app.listen({ host: "127.0.0.1", port: 0 });
  const origin = "http://127.0.0.1:" + f.app.server.address().port;
  // Undici opens an unused replacement TCP socket on abort. It has never
  // sent headers, so Node's closeIdleConnections does not include it.
  t.after(async () => {
    f.app.server.closeAllConnections();
    await f.close();
    await rm(root, { recursive: true, force: true });
  });
  const base = origin + "/api/projects/project/files";
  const list = async (path = "") =>
    (await fetch(base + "?" + new URLSearchParams({ path }), { headers: f.headers })).json();
  const open = async (dir, controller) =>
    fetch(base + "/watch?" + new URLSearchParams({ path: dir.path, watch: dir.watch }), {
      headers: f.headers,
      signal: controller.signal,
    });
  return { ...f, root, base, list, open };
}

test("private listing grants a watch on exactly that directory and stops it on disconnect", async (t) => {
  const f = await fixture(t);
  const d = await f.list();
  assert.match(d.watch, /^[a-f0-9]{64}$/);
  const controller = new AbortController();
  t.after(() => controller.abort());
  const response = await f.open(d, controller);
  assert.equal(response.status, 200);
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  try {
    const first = await reader.read();
    assert.equal(JSON.parse(first.value).ready, true);
    assert.equal(f.watches.size, 1);
    const { watchId } = f.starts[0];
    f.event(join(f.root, "irrelevant"), randomUUID());
    f.event(join(f.root, "sub", "unlisted.txt"));
    f.event(join(f.root, "..", "unlisted.txt"));
    await delay(210);
    for (let i = 0; i < 16; i++) f.event(join(f.root, "changed.txt"));
    const changes = await reader.read();
    assert.equal(changes.value, '{"changed":true}\n');
    controller.abort();
    await reader.cancel().catch(() => {});
    await delay(90);
    assert.deepEqual(f.released, [watchId]);
    assert.equal(f.watches.size, 0);
    assert.equal(f.calls.filter((c) => /^(turn\/start|thread\/resume)$/.test(c.method)).length, 0);
  } finally {
    controller.abort();
  }
});

test("no grant for another path, another user, a protected path, or a symlink replacing a listed directory", async (t) => {
  const f = await fixture(t);
  const d = await f.list("sub");
  assert.match(d.watch, /^[a-f0-9]{64}$/);
  const controller = new AbortController();
  try {
    assert.equal((await fetch(f.base + "/watch?path=sub&watch=" + d.watch)).status, 401);
    for (const path of ["", "..", ".ssh", "/tmp", "sub/sibling"]) {
      assert.equal((await f.open({ ...d, path }, controller)).status, 409);
    }
    await rename(join(f.root, "sub"), join(f.root, "old"));
    await symlink(tmpdir(), join(f.root, "sub"));
    const response = await f.open(d, controller);
    assert.equal((await response.json()).available, false);
    assert.equal(f.starts.length, 0);
  } finally {
    controller.abort();
  }
});

function mock() {
  const state = { calls: [], invalidations: 0, lost: 0 };
  const rpc = Object.assign(new EventEmitter(), {
    closed: false,
    request: async (m, p) => {
      state.calls.push([m, p]);
      if (m === "fs/watch") {
        if (state.deferred) await state.deferred.promise;
        return { path: state.path ?? p.path };
      }
      if (m === "fs/getMetadata") return { isDirectory: true, isSymlink: false };
      return {};
    },
  });
  const controller = new AbortController();
  return {
    rpc,
    state,
    controller,
    open: () =>
      watchDirectory(rpc, {
        machine: { type: "ssh-windows" },
        root: "C:/Project",
        relative: "sub",
        signal: controller.signal,
        check: () => {
          if (state.denied) throw Error("expired");
        },
        changed: () => state.invalidations++,
        lost: () => state.lost++,
      }),
    event: (p) =>
      rpc.emit("notification", "fs/changed", {
        watchId: state.calls[0][1].watchId,
        changedPaths: [p],
      }),
  };
}
test("windows drive case normalization, event bursts, foreign paths and revoked scope", async () => {
  const f = mock();
  await f.open();
  f.event("D:/Project/sub/file");
  f.event("C:/Project/sub/dir/file");
  await delay(220);
  assert.equal(f.state.invalidations, 0);
  for (let i = 0; i < 20; i++) f.event("c:/project/SUB/New.txt");
  await delay(220);
  assert.equal(f.state.invalidations, 1);
  f.state.denied = true;
  f.event("c:/project/sub");
  await delay(230);
  assert.equal(f.state.invalidations, 1);
  assert.equal(f.state.lost, 1);
  assert.equal(f.rpc.listenerCount("notification"), 0);
  assert.equal(f.state.calls.at(-1)[0], "fs/unwatch");
});
test("mismatching canonical path and late registration are released once without showing events", async () => {
  for (const mismatch of [true, false]) {
    const f = mock();
    f.state.deferred = Promise.withResolvers();
    if (mismatch) f.state.path = "C:/Other";
    const pending = f.open();
    f.event("C:/Project/sub/test.txt");
    if (!mismatch) {
      f.controller.abort();
      assert.equal(f.state.calls.length, 1);
    }
    f.state.deferred.resolve();
    await assert.rejects(pending);
    f.controller.abort();
    assert.deepEqual(
      f.state.calls.map((c) => c[0]),
      ["fs/watch", "fs/unwatch"],
    );
    assert.equal(f.rpc.listenerCount("notification"), 0);
    assert.equal(f.state.invalidations, 0);
  }
});
