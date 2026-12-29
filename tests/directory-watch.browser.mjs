import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { chromium, expect, webkit } from "@playwright/test";
import { localCodex } from "./codex-local.fixture.mjs";
import { watchFixture } from "./directory-watch.fixture.mjs";

for (const type of [chromium, webkit]) {
  const home = await mkdtemp(join(tmpdir(), "deck-browser-watch-"));
  const root = join(home, "project");
  await mkdir(join(root, "docs"), { recursive: true });
  await writeFile(join(root, "original.txt"), "Original preview");
  const origin = "http://127.0.0.1:18940";
  const f = await watchFixture(root, origin);
  const browser = await type.launch();
  const page = await browser.newPage({
    viewport: { width: 1280, height: 900 },
    serviceWorkers: "block",
    reducedMotion: "reduce",
  });
  const errors = [];
  const traffic = [];
  let native;
  try {
    if (process.env.ABYSSDECK_TEST_CODEX) {
      const rpc = await localCodex(home, root);
      native = rpc;
      rpc.on("notification", (m, p) => {
        if (m === "fs/changed") f.rpc.emit("notification", m, p);
      });
      const mock = f.rpc.request.bind(f.rpc);
      f.rpc.request = async (m, p) => {
        const result = await mock(m, p);
        if (m.startsWith("fs/")) return rpc.request(m, p);
        return result;
      };
    }
    const publish = async (rel, body) => {
      const file = join(root, rel);
      await writeFile(file, body);
      if (!native) for (let i = 0; i < 8; i++) f.event(file);
    };
    await f.app.listen({ host: "127.0.0.1", port: 18940 });
    const [name, value] = f.headers.cookie.split("=");
    await page.context().addCookies([{ name, value, url: origin, httpOnly: true }]);
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("request", (r) => {
      if (r.url().includes("/project/files")) traffic.push(new URL(r.url()).pathname);
    });
    await page.route("**/api/projects/project/files/content?**", async (route) => {
      const path = new URL(route.request().url()).searchParams.get("path");
      assert.ok(["original.txt", "docs/внутри.md"].includes(path));
      await route.fulfill({ body: await readFile(join(root, path)), contentType: "text/plain" });
    });
    await page.goto(origin);
    const editor = page.getByRole("textbox", { name: "Сообщение Codex" });
    await editor.fill("Черновик родительского чата");
    await page.getByRole("button", { name: "Файлы проекта", exact: true }).click();
    const dlg = page.getByRole("dialog", { name: "Файлы проекта", exact: true });
    const button = (name) => dlg.getByRole("button", { name, exact: true });
    const entry = (name) => dlg.locator('[data-file-path="' + name + '"]');
    const active = (path) =>
      expect.poll(() => [...f.watches.values()], { timeout: 12000 }).toEqual(path ? [path] : []);
    await expect(entry("original.txt")).toBeVisible();
    await active(root);
    await dlg.getByRole("button", { name: /^original.txt/ }).click();
    await expect(dlg.locator(".readable-file")).toContainText("Original preview");
    const previews = () => traffic.filter((t) => t.endsWith("/files/content")).length;
    const list = () => traffic.filter((t) => t.endsWith("/files")).length;
    const reads = previews(),
      before = list();
    await publish("file one.txt", "one");
    await expect(entry("file one.txt")).toBeVisible({ timeout: 8000 });
    await delay(400);
    assert.equal(list(), before + 1);
    assert.equal(previews(), reads);
    await publish("original.txt", "A different revision on disk");
    await expect.poll(list).toBeGreaterThan(before + 1);
    await expect(dlg.locator(".readable-file")).toContainText("Original preview");
    assert.equal(previews(), reads);
    await dlg.getByRole("button", { name: /Файл изменён/ }).click();
    await expect(dlg.locator(".readable-file")).toContainText("A different revision on disk");
    await button("Свернуть окно").click();
    await active("");
    await writeFile(join(root, "while-parked.txt"), "changed while parked");
    await page.getByRole("button", { name: /Восстановить: Файлы/ }).click();
    await active(root);
    await expect(entry("while-parked.txt")).toBeVisible({ timeout: 7500 });
    await button("Ввести путь").click();
    await dlg.getByLabel("Путь в проекте").fill("docs");
    await button("Открыть папку").click();
    await active(join(root, "docs"));
    const prior = list();
    f.event(join(root, "outside.txt"), f.starts[0].watchId);
    await delay(450);
    assert.equal(list(), prior);
    await publish("docs/внутри.md", "text");
    await expect(entry("docs/внутри.md")).toBeVisible();
    await page.setViewportSize({ width: 390, height: 844 });
    await dlg.getByRole("button", { name: /^внутри.md/ }).click();
    await button("Разблокировать файлы").click();
    await dlg
      .getByRole("button", { name: "Редактировать", exact: true })
      .filter({ visible: true })
      .first()
      .click();
    const editing = page.locator(".file-editor-embedded");
    const field = editing.locator(".cm-content");
    await field.click();
    await page.keyboard.press("ControlOrMeta+A");
    await page.keyboard.insertText("Важный черновик");
    const startReads = list();
    await publish("docs/внутри.md", "Внешняя версия");
    await expect.poll(list).toBeGreaterThan(startReads);
    await expect(field).toContainText("Важный черновик");
    await editing.getByRole("button", { name: "Сохранить", exact: true }).click();
    await expect(editing.locator(".file-editor-conflict")).toContainText("Внешняя версия");
    await expect(field).toContainText("Важный черновик");
    assert.equal(await readFile(join(root, "docs/внутри.md"), "utf8"), "Внешняя версия");
    await editing.getByRole("button", { name: "Закрыть редактор", exact: true }).click();
    await editing.getByRole("button", { name: "Закрыть с черновиком", exact: true }).click();
    if (await page.locator(".file-viewer-dialog[open]").isVisible())
      await page.keyboard.press("Escape");
    await button("Закрыть файлы").click();
    await active("");
    assert.equal(f.starts.length, f.released.length);
    assert.deepEqual(errors, []);
    await expect(editor).toHaveValue("Черновик родительского чата");
    console.log(
      type.name(),
      native ? "Codex" : "fixture",
      "directory watch passed",
      f.starts.length,
    );
  } catch (error) {
    await mkdir(".local/qa-watch", { recursive: true });
    await page
      .screenshot({ path: ".local/qa-watch/" + type.name() + "-error.png" })
      .catch(() => {});
    console.error(
      "traffic",
      traffic.slice(-8),
      "watches",
      f.starts.length,
      f.released.length,
      errors,
    );
    throw error;
  } finally {
    await browser.close();
    native?.close();
    f.app.server.closeAllConnections();
    await f.close();
    await rm(home, { recursive: true, force: true });
  }
}
