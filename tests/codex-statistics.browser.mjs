import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { chromium, expect, webkit } from "@playwright/test";
import { usageFixture } from "./usage-resets-fixture.mjs";

const out = ".local/qa-codex-statistics";
await mkdir(out, { recursive: true });
for (const engine of [chromium, webkit]) {
  const origin = "http://127.0.0.1:18935";
  const f = await usageFixture(origin);
  const browser = await engine.launch();
  const page = await browser.newPage({
    viewport: { width: 390, height: 843 },
    hasTouch: true,
    reducedMotion: "reduce",
    serviceWorkers: "block",
  });
  const [name, value] = f.headers.cookie.split("=");
  await page.context().addCookies([{ name, value, url: origin, httpOnly: true }]);
  const calls = [];
  f.store.setPreferences({
    projectId: "project",
    threadId: f.thread.id,
    view: "chat",
    theme: "crt-green",
  });
  const rpc = f.rpc.request.bind(f.rpc);
  f.rpc.request = async (m, p) => {
    if (m === "account/usage/read") {
      calls.push(m);
      return {
        summary: {
          lifetimeTokens: 45678987654,
          peakDailyTokens: 7777777,
          currentStreakDays: 8,
          longestStreakDays: 150,
          longestRunningTurnSec: 5800,
        },
        dailyUsageBuckets: Array.from({ length: 28 }, (_, i) => ({
          startDate: "2026-04-" + String(i + 1).padStart(2, "0"),
          tokens: (i * 452 + 61) % 1000,
        })),
      };
    }
    if (m === "server/diagnostics") {
      calls.push(m);
      return {
        process: { residentMemoryBytes: 512 * 1048576 },
        gauges: [{ name: "core.turns.active", value: 1 }],
      };
    }
    if (m === "thread/loaded/list") {
      calls.push(m);
      return { data: ["hiddenNativeId"], nextCursor: null };
    }
    return rpc(m, p);
  };
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const button = (name, scope = page) =>
    scope.getByRole("button", { name, exact: true }).filter({ visible: true }).first();
  const open = async (title) => {
    await button("Найти настройку").click();
    await page.getByRole("searchbox", { name: "Поиск по настройкам" }).fill(title);
    await page
      .locator(".settings-search-results .settings-link")
      .filter({ hasText: title })
      .first()
      .click();
  };
  try {
    await f.app.listen({ host: "127.0.0.1", port: 18935 });
    await page.goto(origin);
    const draft = page.getByRole("textbox", { name: "Сообщение Codex" });
    await draft.fill("Сохрани черновик");
    if (!(await button("Настройки").isVisible())) await button("Открыть проекты").click();
    await button("Настройки").click();
    await open("Лимиты и кредиты");
    const report = page.getByRole("region", { name: "Расход токенов" });
    await expect(report).toBeVisible();
    assert.deepEqual(calls, []);
    await button("Показать график", report).click();
    const slider = report.getByRole("slider");
    await expect(slider).toHaveValue("27");
    await slider.press("ArrowLeft");
    await expect(slider).toHaveValue("26");
    await button("Более ранние даты").click();
    await expect(slider).toHaveValue("13");
    await button("Более поздние даты").click();
    await expect(slider).toHaveValue("27");
    for (const [width, height] of [
      [390, 844],
      [320, 620],
      [844, 390],
      [1280, 850],
    ]) {
      await page.setViewportSize({ width, height });
      await expect
        .poll(() => report.evaluate((el) => el.scrollWidth - el.clientWidth))
        .toBeLessThanOrEqual(1);
      await slider.scrollIntoViewIfNeeded();
      await page.screenshot({ path: out + "/" + engine.name() + "-" + width + ".png" });
    }
    assert.deepEqual(calls, ["account/usage/read"]);
    await open("Управление Codex");
    const info = page.getByRole("region", { name: "Состояние клиента" });
    await expect(info).toBeVisible();
    await button("Проверить", info).click();
    await expect(info).toContainText("512 МБ");
    await expect(info).not.toContainText("hiddenNativeId");
    await expect(draft).toHaveValue("Сохрани черновик");
    assert.equal(f.state.consumes.length, 0);
    assert.deepEqual(errors, []);
    console.log(
      engine.name(),
      "on-demand statistics, chart controls, machine scope and drafts verified",
    );
  } finally {
    await browser.close();
    await f.close();
  }
}
