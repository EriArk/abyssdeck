import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { chromium, expect, webkit } from "@playwright/test";
import { catalogReply } from "./native-inventory-catalog.fixture.mjs";
import { actionsFixture } from "./thread-actions.fixture.mjs";

const port = 18974;
const origin = "http://127.0.0.1:" + port;
const out = ".local/qa-native-catalog";
await mkdir(out, { recursive: true });
const variants = [
  ["crt-green", "green", 320, 640],
  ["crt-green", "light", 390, 844],
  ["crt-green", "dark", 844, 390],
  ["organizer", "light", 375, 812],
  ["organizer", "dark", 768, 1024],
  ["hitech-2000s", "light", 1024, 768],
  ["hitech-2000s", "dark", 1280, 800],
  ["classic-dark", "dark", 1366, 1024],
  ["classic-dark", "light", 390, 510],
];
const engines = [chromium, webkit].filter(
  (engine) =>
    !process.env.NATIVE_CATALOG_ENGINE || engine.name() === process.env.NATIVE_CATALOG_ENGINE,
);
assert.ok(engines.length);
for (const engine of engines) {
  const f = await actionsFixture(origin);
  f.store.setPreferences({
    projectId: "project",
    threadId: f.id,
    machineClients: { pc: "web" },
    view: "chat",
    theme: "crt-green",
  });
  f.native.source.name = "Подготовка маршрутов по районам города и очень длинное название диалога";
  f.store.db.prepare("UPDATE threads SET title=? WHERE id=?").run(f.native.source.name, f.id);
  const original = f.rpc.request.bind(f.rpc);
  const calls = [];
  f.rpc.request = async (method, params) => {
    calls.push(method);
    return catalogReply(method, params) ?? original(method, params);
  };
  const browser = await engine.launch();
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    reducedMotion: "reduce",
    serviceWorkers: "block",
  });
  page.setDefaultTimeout(15000);
  const errors = [];
  const requests = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("request", (request) => {
    if (request.url().includes("native-inventory"))
      requests.push([request.method(), request.url()]);
  });
  const shot = async (tag) =>
    page.screenshot({ path: out + "/" + engine.name() + "-" + tag + ".png" });
  try {
    await f.app.listen({ host: "127.0.0.1", port });
    const [name, value] = f.headers.cookie.split("=");
    await page.context().addCookies([{ name, value, url: origin, httpOnly: true }]);
    await page.route("**/*", (route) => {
      const url = route.request().url();
      if (url.startsWith(origin + "/")) return route.continue();
      errors.push("unexpected remote request");
      return route.abort();
    });
    await page.goto(origin);
    const button = (name) =>
      page.getByRole("button", { name, exact: true }).filter({ visible: true }).first();
    const dlg = page.getByRole("dialog", { name: "Инструменты Codex" });
    const editor = page.getByRole("textbox", { name: "Сообщение Codex" });
    const catalog = dlg.locator(".native-inventory");
    const list = catalog.getByRole("combobox");
    const filter = catalog.getByRole("searchbox");
    const section = (kind) => catalog.locator('[data-kind="' + kind + '"]');
    const open = async () => {
      await button("Инструменты Codex").click();
      await expect(catalog.locator(".inventory-section")).toHaveCount(12, { timeout: 20000 });
      await expect(catalog.getByText("Разделов 12", { exact: true })).toBeVisible();
    };
    const resize = async (width, height) => {
      await page.setViewportSize({ width, height });
      // Let the visual viewport and the app's frame-scheduled resize handler
      // settle before changing the theme or interacting with a native select.
      await page.evaluate(async () => {
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      });
    };
    // Check settled geometry, including the dialog itself after a rotation.
    const fit = async (root = dlg) => {
      const measure = () =>
        root.evaluate((el) => {
          const all = [
            el,
            ...el.querySelectorAll(
              ".codex-action-body,.native-inventory,.inventory-section,.inventory-controls,.inventory-search,.inventory-card,.inventory-title,.inventory-commands,summary,.inventory-insert",
            ),
          ];
          const issues = [];
          for (const item of all) {
            const box = item.getBoundingClientRect();
            if (!box.width) continue;
            if (
              item.scrollWidth > item.clientWidth + 2 ||
              box.x < -1 ||
              box.right > innerWidth + 1 ||
              (item.matches("dialog") && (box.top < -1 || box.bottom > innerHeight + 1))
            )
              issues.push([
                item.className,
                box.x,
                box.top,
                box.bottom,
                item.clientWidth,
                item.scrollWidth,
                innerHeight,
                visualViewport.height,
                document.documentElement.style.getPropertyValue("--app-height"),
              ]);
            if (item.matches(".native-inventory summary,.inventory-insert") && box.height < 43.99)
              issues.push(["small", item.className, box.height]);
          }
          return issues;
        });
      await expect.poll(measure, { timeout: 10000 }).toEqual([]);
    };
    const palette = async () => {
      await expect
        .poll(
          () =>
            dlg.evaluate((el) => {
              const probe = document.createElement("span");
              probe.style.cssText = "display:none;transition:none;color:var(--ink)";
              el.append(probe);
              const ink = getComputedStyle(probe).color;
              probe.style.color = "var(--window-ink)";
              const casing = getComputedStyle(probe).color;
              probe.remove();
              const body = [
                ...el.querySelectorAll(
                  ".inventory-card dd, .inventory-card > p:not(.inventory-last)",
                ),
              ];
              const tabs = [...el.querySelectorAll('.codex-tabbar > button[aria-pressed="false"]')];
              return (
                body.length > 0 &&
                tabs.length > 0 &&
                body.every((t) => getComputedStyle(t).color === ink) &&
                tabs.every((t) => getComputedStyle(t).color === casing)
              );
            }),
          { timeout: 10000 },
        )
        .toBe(true);
    };
    await expect(editor).toBeVisible({ timeout: 20000 });
    await editor.fill("Подготовить отчёт");
    assert.equal(requests.length, 0);
    await open();
    assert.deepEqual(requests, [
      ["GET", origin + "/api/projects/project/native-inventory/stream?threadId=" + f.id],
    ]);
    await fit();
    assert.doesNotMatch(await catalog.innerText(), /PRIVATE|https?:|SKILL\.md/);
    assert.equal(await catalog.locator("img,a").count(), 0);
    await shot("overview");
    for (const [theme, variant, width, height] of engine === chromium
      ? variants
      : [variants[0], variants[2], variants[4]]) {
      await resize(width, height);
      await page.evaluate(
        ([theme, variant]) => {
          const root = document.documentElement;
          root.dataset.theme = theme;
          root.dataset.themeVariant = variant;
          root.dataset.caseColor = theme === "hitech-2000s" ? "turquoise" : "green";
          root.style.colorScheme = variant === "light" ? "light" : "dark";
        },
        [theme, variant],
      );
      await list.selectOption("plugins");
      await expect(
        section("plugins").getByText("Карты для отчётов", { exact: true }),
      ).toBeVisible();
      const content = dlg.locator(".codex-action-body");
      await content.evaluate((el) => {
        el.scrollTop = 0;
      });
      await fit();
      await palette();
      if (width > height && height < 450)
        await button("Вставить в черновик · Маршруты").scrollIntoViewIfNeeded();
      await shot(theme + "-" + variant + "-" + width);
      await list.selectOption("models");
      await expect(catalog.getByText(/Очень высокое, Длительный режим/)).toBeVisible();
      await fit();
      await list.selectOption("all");
    }
    await resize(390, 844);
    await filter.fill("address_lookup");
    await expect(catalog.getByText("Найдено 3", { exact: true })).toBeVisible();
    for (const k of ["apps", "plugins", "mcp"]) {
      await expect(section(k).getByText("address_lookup", { exact: true })).toBeVisible();
    }
    await expect(catalog.getByText("other_call")).toHaveCount(0);
    await fit();
    await shot("search");
    await filter.fill("Atlas");
    assert.ok(!calls.includes("plugin/search") && !calls.includes("app/list"));
    await button("Искать в каталоге Codex").click();
    await expect(catalog.getByText("Atlas Карты", { exact: true })).toBeVisible();
    await expect(catalog.getByText("Atlas Схемы", { exact: true })).toBeVisible();
    await fit();
    await expect(catalog.getByText("Совпадений нет.", { exact: true })).toHaveCount(0);
    await expect(catalog.getByText("Найдено 2", { exact: true })).toBeVisible();
    await shot("discover");
    await button("К моим инструментам").click();
    await expect(catalog.getByText("Совпадений нет.", { exact: true })).toBeVisible();
    await button("Искать в каталоге Codex").click();
    await filter.fill("Таблицы");
    await expect(catalog.getByText("Atlas Карты")).toHaveCount(0);
    await button("Описание команд · Таблицы").click();
    await expect(catalog.getByText("Просмотреть ячейки", { exact: true })).toBeVisible();
    assert.doesNotMatch(await catalog.innerText(), /PRIVATE|https?:|SKILL\.md/);
    await fit();
    await filter.fill("Маршруты");
    await button("Состав плагина · Маршруты").click();
    await expect(catalog.getByText("map-draw", { exact: true })).toBeVisible();
    await fit();
    await shot("plugin");
    await filter.fill("недостающая команда");
    await expect(catalog.getByText("Совпадений нет.")).toBeVisible();
    await button("Сбросить фильтры").click();
    await expect(filter).toHaveValue("");
    await list.selectOption("capabilities");
    await expect(catalog.getByText("Нет поддержки", { exact: true })).toBeVisible();
    await catalog.getByRole("checkbox", { name: "Только доступные" }).check();
    await expect(catalog.getByText("Нет поддержки", { exact: true })).toHaveCount(0);
    await catalog.getByRole("checkbox", { name: "Только доступные" }).uncheck();
    await list.selectOption("features");
    await expect(catalog.getByText("Локальный поиск", { exact: true })).toBeVisible();
    await list.selectOption("config");
    await expect(catalog.getByText("Запись в проекте", { exact: true })).toBeVisible();
    await list.selectOption("hooks");
    await expect(catalog.getByText("Перед вызовом инструмента", { exact: true })).toBeVisible();
    await fit();
    await list.selectOption("skills");
    await expect(catalog.locator(".inventory-card")).toHaveCount(25);
    await catalog.getByRole("button", { name: /Показать ещё/ }).click();
    await expect(catalog.locator(".inventory-card")).toHaveCount(33);
    await list.selectOption("draft");
    await expect(catalog.getByText("untrusted", { exact: true })).toHaveCount(0);
    await filter.fill("отчетов");
    await button("Вставить в черновик · Карты для отчётов").click();
    await expect(editor).toHaveValue("$map-reports Подготовить отчёт");
    await open();
    await filter.fill("Таблицы");
    await button("Вставить в черновик · Таблицы").click();
    await expect(editor).toHaveValue("[$Таблицы](app://sheets) $map-reports Подготовить отчёт");
    await open();
    await list.selectOption("plugins");
    await button("Вставить в черновик · Маршруты").click();
    const draft =
      "[@places](plugin://places@market) [$Таблицы](app://sheets) $map-reports Подготовить отчёт";
    await expect(editor).toHaveValue(draft);
    assert.equal(requests.filter(([m]) => m === "GET").length, 3);
    assert.equal(requests.filter(([m]) => m === "POST").length, 3);
    assert.equal(calls.filter((m) => m === "config/mcpServer/reload").length, 0);
    await resize(1366, 900);
    await button("Настройки").click();
    const settings = page.getByRole("dialog", { name: "Настройки", exact: true });
    await settings.getByRole("button", { name: "Найти настройку" }).click();
    await settings.getByLabel("Поиск по настройкам").fill("Инструменты проекта");
    await settings
      .getByRole("button", { name: /Инструменты проекта/ })
      .first()
      .click();
    const settingsPanel = settings.locator(".native-inventory");
    await expect(settingsPanel.locator(".inventory-section")).toHaveCount(12, { timeout: 15000 });
    await settingsPanel.getByRole("searchbox").fill("отчётов");
    await expect(settingsPanel.locator(".inventory-insert")).toHaveCount(0);
    await expect(settingsPanel.getByRole("option", { name: "Для черновика" })).toHaveCount(0);
    await fit(settingsPanel);
    await shot("settings");
    await settings.getByRole("button", { name: "Закрыть настройки" }).click();
    await expect(editor).toHaveValue(draft);
    assert.equal(f.requests("turn/start").length, 0);
    assert.equal(f.requests("thread/resume").length, 0);
    assert.ok(
      requests.every(
        ([method, url]) =>
          method === "GET" ||
          (method === "POST" && url.endsWith("/native-inventory/preview?threadId=" + f.id)),
      ),
    );
    assert.ok(!calls.some((m) => /plugin\/(install|uninstall)$|tools\/call|config\/write/.test(m)));
    assert.deepEqual(errors, []);
    console.log(engine.name(), "native catalog passed");
  } catch (error) {
    await shot("failed").catch(() => {});
    throw error;
  } finally {
    await browser.close();
    await f.close();
  }
}
