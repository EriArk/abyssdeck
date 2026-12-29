import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { chromium, expect, webkit } from "@playwright/test";
import { handoffFixture } from "./handoff-fixture.mjs";
import { remoteCanvas } from "./remote-canvas.fixture.mjs";

for (const type of [chromium, webkit]) {
  const origin = "http://127.0.0.1:18937",
    f = await handoffFixture(origin);
  f.store.setPreferences({
    projectId: "project",
    threadId: f.thread.id,
    view: "chat",
    theme: "crt-green",
  });
  const browser = await type.launch(),
    context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      serviceWorkers: "block",
      reducedMotion: "reduce",
    });
  try {
    await f.app.listen({ port: 18937, host: "127.0.0.1" });
    const [name, value] = f.headers.cookie.split("=");
    await context.addCookies([{ name, value, url: origin, httpOnly: true }]);
    await remoteCanvas(context);
    const page = await context.newPage(),
      errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.route(/\/api\/projects(?:\?|$)/, async (route) => {
      const response = await route.fetch(),
        data = await response.json();
      for (const project of data.projects) project.remoteAvailable = true;
      await route.fulfill({ response, json: data });
    });
    await page.route(/\/api\/machines(?:\?|$)/, async (route) => {
      const response = await route.fetch(),
        data = await response.json();
      for (const machine of data.machines) machine.type = "ssh-linux";
      await route.fulfill({ response, json: data });
    });
    await page.goto(origin);
    const editor = page.getByRole("textbox", { name: "Сообщение Codex" });
    await expect(editor).toBeVisible();
    await editor.fill("Черновик Linux остаётся");
    await editor.evaluate((el) => (window.originalEditor = el));
    const button = (name) =>
      page.getByRole("button", { name, exact: true }).filter({ visible: true }).first();
    await mkdir(".local/qa-linux-remote", { recursive: true });
    for (const [width, height] of [
      [390, 844],
      [844, 390],
      [1366, 844],
    ]) {
      await page.setViewportSize({ width, height });
      if (!(await button("Настройки").isVisible())) await button("Открыть проекты").click();
      await button("Открыть Remote").click();
      const remote = page.getByRole("dialog", { name: "Remote ПК", exact: true });
      await expect(remote.getByRole("application")).toHaveAttribute("data-ready", "true");
      assert.equal(
        await page.evaluate(() => new URL(window.remoteUrls.at(-1)).pathname),
        "/api/projects/project/remote",
      );
      const canvas = remote.locator(".remote-canvas canvas");
      const checkFit = async () => {
        await expect
          .poll(() =>
            canvas.evaluate((el) => {
              const box = el.getBoundingClientRect();
              const area = el.closest(".remote-display").getBoundingClientRect();
              const scale = Math.min(area.width / el.width, area.height / el.height, 1);
              return (
                el.width >= 2560 &&
                el.height >= 1440 &&
                el.width >= el.height &&
                Math.abs(box.width - el.width * scale) < 2 &&
                Math.abs(box.height - el.height * scale) < 2 &&
                Math.abs(box.left + box.right - area.left - area.right) < 3 &&
                Math.abs(box.top + box.bottom - area.top - area.bottom) < 3 &&
                box.top >= area.top - 1 &&
                box.bottom <= area.bottom + 1 &&
                box.top + (30 + 1270) * scale < area.bottom &&
                area.width >= window.innerWidth * 0.95 &&
                box.width >= window.innerWidth * 0.75
              );
            }),
          )
          .toBe(true);
      };
      await checkFit();
      if (width === 390) {
        const count = await page.evaluate(() => window.remoteConnections);
        await page.setViewportSize({ width: 844, height: 390 });
        await checkFit();
        // A button near the bottom of a restored window must remain clickable.
        const bounds = await canvas.boundingBox();
        await page.mouse.click(
          bounds.x + bounds.width / 2,
          bounds.y + (1290 / 1440) * bounds.height,
        );
        const click = await page.evaluate(() => window.remoteClick);
        assert(Math.abs(click.x - 1280) < 5 && Math.abs(click.y - 1290) < 5);
        await page.setViewportSize({ width, height });
        await checkFit();
        assert.equal(await page.evaluate(() => window.remoteConnections), count);
      }
      await page.screenshot({ path: `.local/qa-linux-remote/${type.name()}-${width}.png` });
      await remote.getByRole("button", { name: "Свернуть Remote", exact: true }).click();
      await expect(remote).toHaveCount(0);
      await expect(editor).toHaveValue("Черновик Linux остаётся");
      assert(await editor.evaluate((el) => el === window.originalEditor));
    }
    assert.deepEqual(errors, []);
    console.log(`${type.name()} verified Linux Remote rotation, connection size and mounted draft`);
  } finally {
    await browser.close();
    await f.close();
  }
}
