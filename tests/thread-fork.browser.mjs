import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { chromium, expect, webkit } from "@playwright/test";
import { forkFixture } from "./thread-fork.fixture.mjs";

const output = ".local/qa-thread-fork";
await mkdir(output, { recursive: true });
for (const type of [chromium, webkit]) {
  const origin = "http://127.0.0.1:18944";
  const f = await forkFixture(origin);
  f.store.setPreferences({
    projectId: "project",
    threadId: f.id,
    theme: "crt-green",
    view: "chat",
    machineClients: { pc: "web" },
  });
  const browser = await type.launch();
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    serviceWorkers: "block",
    reducedMotion: "reduce",
  });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const shot = (tag) => page.screenshot({ path: output + "/" + type.name() + "-" + tag + ".png" });
  try {
    await f.app.listen({ host: "127.0.0.1", port: 18944 });
    const [name, value] = f.headers.cookie.split("=");
    await page.context().addCookies([{ name, value, url: origin, httpOnly: true }]);
    await page.goto(origin);
    const open = page.getByRole("button", { name: "Новая ветка с этим ответом", exact: true });
    const dialog = page.getByRole("dialog", { name: "Новая ветка" });
    const editor = page.getByRole("textbox", { name: "Сообщение Codex" });
    await expect(editor).toBeVisible({ timeout: 20000 });
    await expect(open).toHaveCount(2);
    await editor.fill("Черновик останется в исходном чате");
    for (const [width, height] of [
      [390, 844],
      [320, 640],
      [844, 390],
    ]) {
      await page.setViewportSize({ width, height });
      await expect(page.locator("html")).toHaveAttribute(
        "data-chat-height",
        height < 540 ? "short" : "normal",
      );
      if (height < 540)
        await expect
          .poll(() => page.locator(".chat-scroll").evaluate((el) => el.clientHeight))
          .toBeGreaterThan(90);
      await open.first().scrollIntoViewIfNeeded();
      const rows = page.locator(".message-meta:has(.branch-answer)");
      assert.deepEqual(
        await rows.evaluateAll((nodes) =>
          nodes.filter((n) => n.scrollWidth > n.clientWidth + 2).map((n) => n.clientWidth),
        ),
        [],
      );
      await shot("messages-" + width);
      await open.first().click();
      await expect(dialog).toBeVisible();
      await expect(dialog.locator("blockquote")).toContainText("Сервер доступен");
      const bounds = await dialog.boundingBox();
      assert.ok(bounds.y >= 0 && bounds.y + bounds.height <= height + 1);
      if (height > 600) assert.ok(bounds.height < height * 0.83);
      await shot("dialog-" + width);
      if (width === 390) {
        for (const theme of ["hitech-2000s", "organizer", "classic-dark", "crt-green"]) {
          await page.evaluate((theme) => {
            document.documentElement.dataset.theme = theme;
          }, theme);
          await expect
            .poll(() =>
              dialog.evaluate((el) =>
                [el, el.querySelector(".branch-preview"), el.querySelector("footer")].every(
                  (s) => s.scrollWidth <= s.clientWidth + 1,
                ),
              ),
            )
            .toBe(true);
          await shot(theme);
        }
      }
      await dialog.getByRole("button", { name: "Отмена" }).click();
      assert.equal(f.created.length, 0);
    }
    const phrase = "Строка черновика\n".repeat(12);
    await editor.fill(phrase);
    await expect
      .poll(() =>
        editor.evaluate((el) => getComputedStyle(el).overflowY === "auto" && el.clientHeight <= 78),
      )
      .toBe(true);
    await page.setViewportSize({ width: 390, height: 844 });
    await expect.poll(() => editor.evaluate((el) => el.clientHeight)).toBeGreaterThan(115);
    await expect(editor).toHaveValue(phrase);
    await editor.fill("Черновик останется в исходном чате");
    await page.route("**/api/threads/*/fork", async (route) => {
      const response = await route.fetch();
      assert.equal(response.status(), 200);
      await route.abort("failed");
    });
    await open.first().click();
    await dialog.getByRole("button", { name: "Создать ветку" }).click();
    await expect(dialog.getByRole("button", { name: "Открыть ветку" })).toBeVisible();
    await dialog.getByRole("button", { name: "Закрыть", exact: true }).first().click();
    await expect(editor).toHaveValue("Черновик останется в исходном чате");
    await open.first().click();
    await dialog.getByRole("button", { name: "Открыть ветку" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(editor).toHaveValue("");
    await expect(open).toHaveCount(1);
    assert.equal(f.created.length, 1);
    assert.equal(f.requests("thread/fork")[0].lastTurnId, "first");
    assert.equal(f.requests("turn/start").length, 0);
    assert.deepEqual(errors, []);
    console.log(
      type.name() + " verified selected reply, abandoned acknowledgement, draft and mobile layout",
    );
  } catch (e) {
    await shot("failure");
    throw e;
  } finally {
    await browser.close();
    await f.close();
  }
}
