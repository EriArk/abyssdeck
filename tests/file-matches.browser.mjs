import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, expect, webkit } from "@playwright/test";
import { watchFixture } from "./directory-watch.fixture.mjs";

const out = ".local/qa-file-matches";
await mkdir(out, { recursive: true });
for (const type of [chromium, webkit]) {
  const origin = "http://127.0.0.1:18972";
  const root = await mkdtemp(join(tmpdir(), "find-file-"));
  await mkdir(join(root, "notes"));
  const name = "План запуска.md",
    file = "notes/" + name;
  await writeFile(join(root, file), "# Цели проекта");
  const f = await watchFixture(root, origin);
  const searches = [],
    errors = [];
  const original = f.rpc.request.bind(f.rpc);
  const late = Promise.withResolvers();
  f.rpc.request = async (m, p) => {
    if (m !== "fuzzyFileSearch") return original(m, p);
    searches.push(p);
    if (p.query === "first") await late.promise;
    return {
      files: [
        { root, path: file, file_name: name, match_type: "file" },
        { root, path: ".env", file_name: ".env", match_type: "file" },
      ],
    };
  };
  const browser = await type.launch();
  const page = await browser.newPage({
    viewport: { width: 375, height: 812 },
    reducedMotion: "reduce",
    serviceWorkers: "block",
  });
  const shot = (tag) => page.screenshot({ path: out + "/" + type.name() + "-" + tag + ".png" });
  try {
    await f.app.listen({ port: 18972, host: "127.0.0.1" });
    const [key, value] = f.headers.cookie.split("=");
    await page.context().addCookies([{ name: key, value, url: origin, httpOnly: true }]);
    page.on("pageerror", (e) => errors.push(e.message));
    await page.route("**/api/projects/project/files/content?**", (route) =>
      route.fulfill({ body: "# Цели проекта" }),
    );
    await page.goto(origin);
    const editor = page.getByRole("textbox", { name: "Сообщение Codex" });
    await editor.fill("Без отправки");
    await page.keyboard.press("Control+k");
    const palette = page.getByRole("dialog", { name: "Поиск и команды" });
    const box = palette.getByRole("combobox");
    await box.fill("файлы");
    await expect(palette.getByRole("option", { name: "Файлы проекта", exact: true })).toBeVisible();
    assert.equal(searches.length, 0);
    await palette.getByRole("button", { name: "Файлы в этом проекте" }).click();
    await box.fill("first");
    await expect.poll(() => searches.some((p) => p.query === "first")).toBe(true);
    await box.fill("запуск");
    const match = palette.getByRole("option", { name: /План запуска.md/ });
    await expect(match).toBeVisible();
    late.resolve();
    await expect(palette.getByRole("option")).toHaveCount(1);
    await expect(palette).not.toContainText(".env");
    await expect(match).toContainText("notes");
    await shot("search");
    await match.click();
    const files = page.getByRole("dialog", { name: "Файлы проекта", exact: true });
    await expect(files).toBeVisible();
    await expect.poll(() => [...f.watches.values()]).toEqual([join(root, "notes")]);
    await expect(files).toContainText(name);
    await shot("open");
    await expect(editor).toHaveValue("Без отправки");
    assert.equal(
      f.calls.some((c) => ["thread/resume", "turn/start", "turn/steer"].includes(c.method)),
      false,
    );
    assert.deepEqual(errors, []);
    console.log(
      type.name(),
      "verified explicit search, disclosure, stale results, exact file, folder and draft",
    );
  } catch (e) {
    await shot("failure");
    throw e;
  } finally {
    late.resolve();
    await browser.close();
    await f.close();
    await rm(root, { recursive: true, force: true });
  }
}
