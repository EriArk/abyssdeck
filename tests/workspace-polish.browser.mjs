import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { chromium, expect, webkit } from "@playwright/test";
import { handoffFixture } from "./handoff-fixture.mjs";

// Render all combinations through the production components and normal session.
// No owner history, account or project directories are involved.
const out = ".local/qa-workspace-polish";
await mkdir(out, { recursive: true });
const fast = !!process.env.DECK_BRIEF;
for (const type of fast ? [chromium] : [chromium, webkit]) {
  const origin = "http://127.0.0.1:18951";
  const f = await handoffFixture(origin, undefined, {
    configure(config) {
      config.machines[0].name = "Mac mini";
      config.projects[0].name = "Путеводитель";
      for (const name of ["Мастерская", "Домашний сервер", "Планировщик поездок"]) {
        config.projects.push({
          ...config.projects[0],
          id: "p" + config.projects.length,
          workingDirectory: "C:/Sandbox" + config.projects.length,
          name,
        });
      }
    },
  });
  const id = f.thread.id;
  f.store.db
    .prepare("UPDATE threads SET title=?, origin='web' WHERE id=?")
    .run("Карта на телефоне", id);
  for (const title of ["Подборка на выходные", "Настройки экспорта"])
    f.store.createThread("project", randomUUID(), title);
  f.store.setPreferences({
    projectId: "project",
    threadId: id,
    machineClients: { pc: "web" },
    theme: "crt-green",
    view: "chat",
  });
  f.store.append(
    id,
    "user.message",
    { id: "user", text: "Уместится весь маршрут на экране телефона?" },
    "answer",
  );
  f.store.append(
    id,
    "assistant.completed",
    { id: "check", phase: "commentary", text: "Проверяю карту в двух ориентациях." },
    "answer",
  );
  f.store.append(
    id,
    "assistant.completed",
    {
      id: "reply",
      phase: "final_answer",
      text: "Все пять остановок видны. На узком экране название последней точки **закрывало линию маршрута**. Я сдвинул подпись выше.",
    },
    "answer",
  );
  f.store.append(id, "turn.completed", { status: "completed" }, "answer");
  f.sessions.catalog.history = async (t) => ({ ...f.store.history(t.id), nextBefore: null });
  const browser = await type.launch();
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    serviceWorkers: "block",
    reducedMotion: "reduce",
  });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const shot = (tag) => page.screenshot({ path: out + "/" + type.name() + "-" + tag + ".png" });
  const btn = (name) =>
    page.getByRole("button", { name, exact: true }).filter({ visible: true }).first();
  try {
    await f.app.listen({ host: "127.0.0.1", port: 18951 });
    const [name, value] = f.headers.cookie.split("=");
    await page.context().addCookies([{ name, value, url: origin, httpOnly: true }]);
    await page.route(/\/api\/threads\/[^/]+\/context$/, (route) =>
      route.fulfill({
        json: { usage: { input: 78440, capacity: 258400, output: 101, cached: 71003 } },
      }),
    );
    await page.goto(origin);
    const editor = page.getByRole("textbox", { name: "Сообщение Codex", exact: true });
    await expect(editor).toBeVisible({ timeout: 22000 });
    await expect(page.locator('[data-message="reply"]')).toBeVisible({ timeout: 10000 });
    const theme = async (t, v, c) =>
      page.evaluate(
        ([theme, themeVariant, caseColor]) => {
          Object.assign(document.documentElement.dataset, { theme, themeVariant, caseColor });
        },
        [t, v, c],
      );
    const cases = [
      ["crt-green", "green", "purple"],
      ["crt-green", "light", "red"],
      ["crt-green", "dark", "silver"],
      ["classic-dark", "dark", "mint"],
      ["classic-dark", "light", "blue"],
      ["hitech-2000s", "light", "green"],
      ["hitech-2000s", "dark", "blue"],
      ["organizer", "light", "turquoise"],
      ["organizer", "dark", "orange"],
    ];
    for (const [t, v, c] of fast ? [cases[0], cases[1], cases[3]] : cases) {
      await page.setViewportSize({ width: 390, height: 844 });
      await theme(t, v, c);
      await page.evaluate(() => document.fonts.ready);
      await expect
        .poll(() =>
          page.evaluate(() =>
            parseInt(
              getComputedStyle(document.documentElement).getPropertyValue("--app-height"),
              10,
            ),
          ),
        )
        .toBe(844);
      await expect(editor).toBeVisible();
      await shot(t + "-" + v + "-chat");
      await btn("Открыть проекты").click();
      await expect(btn("Закрыть проекты")).toBeVisible();
      const nav = page.locator(".project-sheet[open]");
      await expect(nav.getByText("Карта на телефоне", { exact: true }).first()).toBeVisible();
      await shot(t + "-" + v + "-nav");
      await btn("Закрыть проекты").click();
      await expect(nav).toHaveCount(0);
      if (!fast || v === "green") {
        await page.setViewportSize({ width: 1366, height: 940 });
        await expect(page.locator(".desktop-nav")).toBeVisible();
        await shot(t + "-" + v + "-wide");
      }
    }
    await theme(...cases[0]);
    await editor.fill("Проверь названия ещё раз");
    for (const [width, height] of [
      [320, 640],
      [375, 812],
      [844, 390],
      [768, 1024],
      [1024, 768],
      [1280, 800],
      [1366, 1024],
    ]) {
      await page.setViewportSize({ width, height });
      await expect(page.locator("html")).toHaveAttribute(
        "data-chat-height",
        height < 540 ? "short" : "normal",
      );
      await expect
        .poll(() =>
          page.evaluate(() =>
            parseInt(
              getComputedStyle(document.documentElement).getPropertyValue("--app-height"),
              10,
            ),
          ),
        )
        .toBe(height);
      await expect(editor).toHaveValue("Проверь названия ещё раз");
      // WebKit publishes the visual-viewport value before grid layout has
      // reached that size. Wait for the actual shell before measuring its children.
      await expect
        .poll(() =>
          page
            .locator(".workspace:visible")
            .first()
            .evaluate((el) => Math.round(el.getBoundingClientRect().height)),
        )
        .toBe(height);
      await expect
        .poll(
          () =>
            page
              .locator(
                ".workspace-header:visible,.chat-pane .chat-scroll:visible,.chat-pane .composer:visible,.chat-pane .chat-status-row:visible,.mobile-tabs:visible",
              )
              .evaluateAll((nodes) =>
                nodes
                  .filter((n) => n.scrollWidth > n.clientWidth + 2)
                  .map((n) => [n.className, n.clientWidth, n.scrollWidth]),
              ),
          "overflow " + width,
        )
        .toEqual([]);
      if (!fast) await shot("chat-" + width);
    }
    assert.deepEqual(errors, []);
    console.log(
      type.name(),
      "verified workspace themes, navigation, chat, drafts and viewport bounds",
    );
  } catch (e) {
    await shot("failure");
    throw e;
  } finally {
    await browser.close();
    await f.close();
  }
}
