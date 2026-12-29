import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";
import test from "node:test";

const source = await readFile(new URL("../apps/web/src/remoteSize.ts", import.meta.url), "utf8");
const { remoteDesktopSize } = await import(
  `data:text/javascript;base64,${Buffer.from(stripTypeScriptTypes(source)).toString("base64")}`
);

test("phone and small panels negotiate a desktop even before layout settles", () => {
  for (const [w, h] of [
    [440, 894],
    [390, 844],
    [320, 568],
    [600, 350],
    [0, 0],
  ]) {
    assert.deepEqual(remoteDesktopSize(w, h), { width: 2560, height: 1440 });
    assert.deepEqual(remoteDesktopSize(h, w), remoteDesktopSize(w, h));
  }
});

test("a restored 1270px window fits between the desktop panel and dock", () => {
  for (const [w, h] of [
    [440, 894],
    [844, 390],
    [1024, 1366],
    [1920, 1080],
  ]) {
    assert.ok(remoteDesktopSize(w, h).height - 30 - 100 >= 1270);
  }
});

test("larger surfaces retain desktop resolution within the remote API bounds", () => {
  assert.deepEqual(remoteDesktopSize(3200, 1800), { width: 3200, height: 1800 });
  assert.deepEqual(remoteDesktopSize(5120, 2880), { width: 3840, height: 2160 });
});
