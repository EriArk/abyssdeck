import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { chromium, expect, webkit } from "@playwright/test";
import { runningFixture } from "./thread-management.fixture.mjs";

const out = ".local/qa-turn-effort";
await mkdir(out, { recursive: true });
const origin = "http://127.0.0.1:18976";
for (const type of [chromium, webkit]) {
  const f = await runningFixture(origin);
  f.store.setPreferences({
    projectId: "project",
    threadId: f.id,
    machineClients: { pc: "web" },
    view: "chat",
    theme: "crt-green",
  });
  const browser = await type.launch();
  const page = await browser.newPage({
    viewport: { width: 440, height: 956 },
    hasTouch: true,
    reducedMotion: "reduce",
    serviceWorkers: "block",
  });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const button = (label, scope = page) =>
    scope.getByRole("button", { name: label, exact: true }).filter({ visible: true }).first();
  const editor = page.getByRole("textbox", { name: "Сообщение Codex", exact: true });
  const shot = (tag) => page.screenshot({ path: out + "/" + type.name() + "-" + tag + ".png" });
  try {
    await f.app.listen({ host: "127.0.0.1", port: 18976 });
    const [name, value] = f.headers.cookie.split("=");
    await page.context().addCookies([{ name, value, url: origin, httpOnly: true }]);
    await page.goto(origin);
    await expect(editor).toBeVisible({ timeout: 15000 });
    const draft = "Отдельное сообщение на потом";
    await editor.fill(draft);
    await editor.blur();
    await button("Инструменты Codex").tap();
    const panel = page.getByRole("dialog", { name: "Инструменты Codex" });
    await button("Другие инструменты Codex", panel).tap();
    await button("Текущий ход", panel).tap();
    const low = button("Низкое", panel);
    await expect(low).toBeVisible();
    await shot("levels");
    await low.tap();
    await expect(panel.getByText(/только к текущему ходу/)).toBeVisible();
    await button("Отмена", panel).tap();
    assert.equal(f.live.updates.length, 0);
    await low.tap();
    await shot("confirm");
    await button("Применить к ходу", panel).tap();
    await expect(panel.getByRole("status")).toContainText("принял уровень");
    await expect(low).toBeEnabled();
    await page.setViewportSize({ width: 1032, height: 1376 });
    await shot("ack");
    await page.keyboard.press("Escape");
    await expect(panel).toHaveCount(0);
    assert.deepEqual(f.live.updates, [{ threadId: f.threadId, turnId: f.live.id, effort: "low" }]);
    await expect(editor).toHaveValue(draft);
    await expect(
      page.getByRole("combobox", { name: "Уровень размышления", exact: true }),
    ).toHaveValue("high");
    for (const m of [
      "turn/start",
      "thread/resume",
      "thread/settings/update",
      "turn/interrupt",
      "turn/steer",
    ])
      assert.equal(f.requests(m).length, 0, m);
    assert.deepEqual(errors, []);
    console.log(
      type.name(),
      "only one confirmed turn effort changed, future settings and draft intact",
    );
  } catch (e) {
    await shot("failure");
    throw e;
  } finally {
    await browser.close();
    await f.close();
  }
}
