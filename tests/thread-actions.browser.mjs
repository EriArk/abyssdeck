import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { chromium, expect, webkit } from "@playwright/test";
import { inventoryReply } from "./native-inventory.fixture.mjs";
import { actionsFixture } from "./thread-actions.fixture.mjs";

const out = ".local/qa-thread-actions";
await mkdir(out, { recursive: true });
for (const type of [chromium, webkit]) {
  const origin = "http://127.0.0.1:18942",
    f = await actionsFixture(origin);
  f.store.setPreferences({
    projectId: "project",
    threadId: f.id,
    machineClients: { pc: "web" },
    view: "chat",
    theme: "crt-green",
  });
  const original = f.rpc.request.bind(f.rpc);
  const wait = Promise.withResolvers();
  let deferred = true;
  const usageRequests = [];
  f.rpc.request = async (method, params) => {
    if (method === "account/usage/read") {
      usageRequests.push(params);
      return {
        threadUsage: {
          threadId: f.threadId,
          estimatedUsageCreditsMicros: 123456,
          estimatedUsageUsdMicros: null,
          nativeUsageUsdMicros: null,
          groups: [
            {
              model: "gpt-qa",
              estimatedUsageCreditsMicros: 123456,
              reasoningEffort: "high",
              inputTokens: 204,
              outputTokens: 23,
              totalTokens: 227,
              cachedInputTokens: 0,
            },
          ],
        },
      };
    }
    if (method === "plugin/installed" && deferred) await wait.promise;
    return inventoryReply(method, params) ?? original(method, params);
  };
  const browser = await type.launch();
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    serviceWorkers: "block",
    reducedMotion: "reduce",
  });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const shot = (tag) => page.screenshot({ path: out + "/" + type.name() + "-" + tag + ".png" });
  try {
    await f.app.listen({ host: "127.0.0.1", port: 18942 });
    const [name, value] = f.headers.cookie.split("=");
    await page.context().addCookies([{ name, value, url: origin, httpOnly: true }]);
    await page.route(/\/api\/threads\/[^/]+\/context$/, (route) =>
      route.fulfill({
        json: { usage: { input: 244688, capacity: 258400, output: 101, cached: 10000 } },
      }),
    );
    await page.route("**/api/projects/project/git", (r) =>
      r.fulfill({
        json: {
          repository: true,
          branch: "feature/mobile",
          changes: [],
          commits: [{ id: "cafebabe", subject: "Screen", author: "Alice", date: "2026-12-01" }],
        },
      }),
    );
    await page.route("**/api/projects/project/git/repository", (r) =>
      r.fulfill({
        json: {
          repository: true,
          name: "Demo",
          tags: [],
          branches: [
            { name: "feature/mobile", current: true },
            { name: "main", current: false },
          ],
        },
      }),
    );
    await page.goto(origin);
    const editor = page.getByRole("textbox", { name: "Сообщение Codex" });
    const button = (name) =>
      page.getByRole("button", { name, exact: true }).filter({ visible: true }).first();
    const dlg = page.getByRole("dialog", { name: "Инструменты Codex" });
    const click = async (name) => {
      await expect(button(name)).toBeEnabled({ timeout: 9000 });
      await button(name).click();
    };
    const fit = async () => {
      const dims = await dlg.evaluate((el) =>
        [
          el,
          ...el.querySelectorAll(
            ".codex-action-body,.codex-tabbar,.thread-controls,.inventory-title,.inventory-section",
          ),
        ]
          .map((s) => [s.className, s.clientWidth, s.scrollWidth])
          .filter(([, width, scroll]) => scroll > width + 2 && width > 0),
      );
      assert.deepEqual(dims, []);
    };
    await expect(editor).toBeVisible();
    await editor.fill("Проверить страницу");
    await click("Инструменты Codex");
    await expect(dlg.getByText("Загрузка разделов…")).toBeVisible();
    await expect(dlg.locator("summary").filter({ hasText: "Навыки" })).toBeVisible();
    const filter = dlg.getByLabel("Поиск по инструментам");
    await filter.fill("вёрстки");
    await expect(button("Вставить в черновик · Документы PDF")).toBeVisible();
    deferred = false;
    wait.resolve();
    await expect(dlg.getByText("Найдено 1", { exact: true })).toBeVisible();
    const dialogHeight = (await dlg.boundingBox()).height;
    await expect(button("Переподключить MCP")).toHaveCount(0);
    await fit();
    await shot("catalog");
    await click("Вставить в черновик · Документы PDF");
    await expect(editor).toHaveValue("$pdf Проверить страницу");
    await click("Инструменты Codex");
    await filter.fill("Фото");
    await expect(dlg.getByText("Нет доступных команд")).toBeVisible();
    await expect(dlg.locator(".inventory-insert")).toHaveCount(0);
    await filter.fill("Таблицы");
    await click("Вставить в черновик · Таблицы");
    await expect(editor).toHaveValue("[$Таблицы](app://sheets) $pdf Проверить страницу");
    await click("Инструменты Codex");
    await click("Цель");
    const objective = dlg.getByLabel("Что должно быть готово");
    await objective.fill("Проверить вид на телефоне и планшете");
    await dlg.getByLabel("Бюджет токенов").fill("7500");
    await click("Каталог");
    await click("Цель");
    await expect(objective).toHaveValue("Проверить вид на телефоне и планшете");
    let lost = 0;
    await page.route(/\/api\/threads\/[^/]+\/actions$/, async (route) => {
      if (route.request().method() === "POST" && !lost) {
        const response = await route.fetch();
        assert.equal(response.status(), 200);
        lost++;
        return route.abort("failed");
      }
      return route.continue();
    });
    await click("Сохранить цель");
    await expect(dlg.getByText(/Цель сохранена/)).toBeVisible();
    await expect(button("Запустить цель")).toBeEnabled();
    assert.equal(lost, 1);
    assert.equal(f.requests("thread/resume").length, 0);
    assert.equal(f.requests("thread/goal/set").length, 1);
    assert.ok(Math.abs((await dlg.boundingBox()).height - dialogHeight) < 1);
    await fit();
    await shot("goal");
    await click("Запустить цель");
    await click("Отмена");
    assert.equal(f.requests("thread/goal/set").length, 1);
    await click("Проверка");
    await dlg.getByLabel("Что проверить").selectOption("commit");
    await dlg.getByLabel("Хэш коммита").fill("not-an-id");
    await expect(button("Запустить проверку")).toBeDisabled();
    await dlg.getByLabel("Хэш коммита").fill("cafed00d");
    await expect(button("Запустить проверку")).toBeEnabled();
    await page.setViewportSize({ width: 844, height: 390 });
    await fit();
    await shot("review-landscape");
    await page.keyboard.press("Escape");
    await expect(dlg).toHaveCount(0);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator(".context-usage summary").click();
    await click("Сжатие контекста");
    assert.equal(usageRequests.length, 0);
    await click("Показать расход чата");
    const usage = dlg.getByRole("region", { name: "Расход этого чата" });
    await expect(usage).toContainText("0,123456");
    await usage.locator("summary").click();
    await expect(usage).toContainText("227 токенов");
    await expect(usage).toContainText("Из кеша");
    await expect(usage).not.toContainText("долларах");
    assert.deepEqual(usageRequests, [{ threadId: f.threadId }]);
    await fit();
    await shot("chat-cost");
    await click("Сжать контекст");
    await expect(button("Подтвердить")).toBeInViewport({ ratio: 0.7 });
    await fit();
    await shot("compact");
    await click("Подтвердить");
    await expect(dlg.getByText(/принял запрос на сжатие/)).toBeVisible();
    const turnId = f.store.thread(f.id).activeTurnId;
    f.notify("item/completed", { turnId, item: { type: "contextCompaction", id: "minimal" } });
    f.finishTurn();
    await expect(dlg.getByText(/Codex сжал контекст/)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dlg).toHaveCount(0);
    assert.equal(f.requests("thread/compact/start").length, 1);
    assert.equal(f.requests("turn/start").length, 0);
    await expect(editor).toHaveValue("[$Таблицы](app://sheets) $pdf Проверить страницу");
    await page.setViewportSize({ width: 1366, height: 900 });
    await click("Git проекта");
    const git = page.getByRole("dialog", { name: "Git проекта", exact: true });
    const commit = git.getByRole("textbox", { name: "Описание коммита" });
    await commit.fill("Незавершённое описание коммита");
    await git.getByRole("button", { name: "История", exact: true }).click();
    await click("Проверка кода");
    const review = page.getByRole("dialog", { name: "Проверка кода", exact: true });
    await expect(review.getByLabel("Хэш коммита")).toHaveValue("cafebabe");
    await page.keyboard.press("Escape");
    await expect(review).toHaveCount(0);
    await git.locator(".git-section-tabs").getByText("Ветки", { exact: true }).click();
    await git.locator(".git-entry button").filter({ hasText: "main" }).click();
    await click("Проверка кода");
    await expect(review.getByLabel("Базовая ветка")).toHaveValue("main");
    await page.setViewportSize({ width: 390, height: 844 });
    await shot("git-review");
    await click("Запустить проверку");
    await expect(review.getByText(/Проверка запущена/)).toBeVisible();
    assert.deepEqual(
      f.requests("review/start").map((x) => x.target),
      [{ type: "baseBranch", branch: "main" }],
    );
    f.finishTurn();
    await page.keyboard.press("Escape");
    await git.locator(".git-section-tabs").getByText("Изменения", { exact: true }).click();
    await expect(commit).toHaveValue("Незавершённое описание коммита");
    assert.ok(await git.evaluate((el) => el.scrollWidth <= el.clientWidth + 2));
    await click("Закрыть Git");
    await expect(editor).toHaveValue("[$Таблицы](app://sheets) $pdf Проверить страницу");
    await click("Инструменты Codex");
    await click("Цель");
    await click("Запустить цель");
    await click("Подтвердить");
    await expect(button("Поставить на паузу")).toBeEnabled();
    await click("Поставить на паузу");
    await expect(dlg.getByText("На паузе", { exact: true })).toBeVisible();
    f.finishTurn();
    await click("Удалить цель");
    await click("Подтвердить");
    await expect(dlg.getByText(/Цель удалена/)).toBeVisible();
    await page.keyboard.press("Escape");
    assert.equal(f.requests("turn/start").length, 0);
    assert.equal(f.requests("turn/interrupt").length, 0);
    assert.deepEqual(errors, []);
    console.log(type.name(), "thread controls passed");
  } catch (error) {
    await shot("failed").catch(() => {});
    throw error;
  } finally {
    wait.resolve();
    await browser.close();
    await f.close();
  }
}
