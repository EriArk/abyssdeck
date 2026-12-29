// BROWSER=chromium node tests/project-overview-surface.browser.mjs [--smoke]
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { chromium, expect, webkit } from "@playwright/test";
import react from "../apps/web/node_modules/@vitejs/plugin-react/dist/index.js";
import { build } from "../apps/web/node_modules/vite/dist/node/index.js";
import { scaleStyles } from "../apps/web/scaleStyles.ts";

const smoke = process.argv.includes("--smoke");
const engines = [chromium, webkit].filter(
  (engine) => !process.env.BROWSER || process.env.BROWSER === engine.name(),
);
assert(engines.length, "Select chromium or webkit");
const outputDir = process.env.OVERVIEW_OUTPUT;
if (outputDir) await mkdir(outputDir, { recursive: true });

// Render the actual dialogs without starting a Hub, reading an env file or touching dist.
const { output } = await build({
  root: resolve("apps/web"),
  configFile: false,
  envDir: false,
  publicDir: false,
  logLevel: "error",
  plugins: [react()],
  resolve: { dedupe: ["react", "react-dom"] },
  css: { postcss: { plugins: [scaleStyles()] } },
  build: {
    write: false,
    target: "es2022",
    minify: false,
    cssCodeSplit: false,
    rolldownOptions: { input: resolve("tests/project-overview-surface.fixture.tsx") },
  },
});
const assets = new Map(output.map((file) => [`/${file.fileName}`, file]));
const entry = output.find((file) => file.isEntry).fileName;
const css = output.find((file) => file.fileName.endsWith(".css")).fileName;
const origin = "https://overview.invalid";
const project = `Карты побережья · ${"северный_участок_".repeat(5)}2026`;
const title = `Проверить маршрут от маяка · ${"ОтметкиБереговойЛинии".repeat(5)}`;
const path = `/home/atlas/Материалы/${"исходные_данные_".repeat(7)}.geojson`;
const now = Date.now();
const layouts = [
  ["crt-green", "green", "graphite", 320, 568],
  ["hitech-2000s", "dark", "white", 844, 390],
  ["organizer", "light", "green", 1366, 1024],
  ["crt-green", "light", "purple", 320, 490, 1.4],
  ["hitech-2000s", "light", "turquoise", 390, 844],
  ["classic-dark", "dark", "mint", 375, 667],
  ["organizer", "dark", "yellow", 568, 320],
  ["classic-dark", "light", "blue", 768, 1024],
  ["crt-green", "dark", "silver", 1024, 768],
];

const result = { id: "route", title: path, threadId: "previous", turnId: "map-turn" };
function overview(client) {
  const currentChat = {
    threadId: "current",
    title,
    status: client === "codex" ? "waiting_approval" : "unknown",
    explicit: true,
    history: [],
  };
  const scope = { client, projectId: "atlas", name: project };
  const base = { scope, currentChat, threads: [], tasks: [], notes: [], pins: [], results: [] };
  if (client === "gpt") return base;
  return {
    ...base,
    currentChat: { ...currentChat, history: [{ threadId: "previous", title }] },
    threads: [
      { id: "current", title, status: "waiting_approval", active: true, unread: false },
      { id: "previous", title, status: "idle", active: false, unread: true },
      { id: "other", title: path, status: "unknown", active: false, unread: false },
    ],
    activity: { active: 1, unread: 1 },
    tasks: [{ id: "task", title, status: "blocked", dueAt: "2026-12-31" }],
    plans: [{ id: "plan", title, checked: 1, total: 3 }],
    reviews: [{ id: "review", title, state: "needs_fixes" }],
    notes: [{ id: "note", title }],
    pins: [
      { id: "pin", pinned: true, target: { kind: "result", ...result, availability: "missing" } },
    ],
    results: [
      { ...result, type: "file" },
      { id: "check", title: "Проверка карт", type: "check", threadId: "other" },
    ],
    machine: {
      name: `Компьютер_${"Станция".repeat(16)}`,
      stale: true,
      checkedAt: now,
      remoteAvailable: true,
      online: true,
      codex: false,
    },
    git: {
      branch: `feature/${"coastline".repeat(12)}`,
      repository: true,
      dirty: true,
      changed: 11,
      stale: true,
      checkedAt: now,
    },
    core: { purpose: path, revision: 2 },
  };
}

async function checkLayout(dialog, name) {
  const issues = await dialog.evaluate((dialog) => {
    const bad = [];
    const frame = dialog.getBoundingClientRect();
    if (
      frame.x < -1 ||
      frame.y < -1 ||
      frame.right > innerWidth + 1 ||
      frame.bottom > innerHeight + 1
    )
      bad.push("dialog outside viewport");
    if (Math.abs(frame.left - (innerWidth - frame.right)) > 2) bad.push("uneven sides");
    for (const el of [
      dialog,
      ...dialog.querySelectorAll(
        ".project-overview-heading, .project-overview-scroll, .overview-card, .overview-machine, .workspace-actions, .core-layout, .core-content, .core-footer, button:not(.window-resize-grip), summary, select, a.secondary",
      ),
    ]) {
      if (!el.getClientRects().length) continue;
      const box = el.getBoundingClientRect();
      const label = el.getAttribute("aria-label") || el.className || el.tagName;
      if (!el.matches("select") && el.scrollWidth > el.clientWidth + 1)
        bad.push(`${label} overflows by ${el.scrollWidth - el.clientWidth}`);
      if (box.left < frame.left - 1 || box.right > frame.right + 1)
        bad.push(`${label} outside dialog`);
      if (el.matches("button, summary, select, a") && (box.width < 43.5 || box.height < 43.5))
        bad.push(`${label} is only ${box.width}×${box.height}`);
      if (
        el.closest(".project-overview-heading, .notebook-heading") &&
        (box.top < frame.top - 1 || box.bottom > frame.bottom + 1)
      )
        bad.push(`${label} outside header`);
    }
    for (const group of dialog.querySelectorAll(
      ".workspace-actions, .core-footer > [role=alert]",
    )) {
      const buttons = [...group.querySelectorAll(":scope > button")].map((b) =>
        b.getBoundingClientRect(),
      );
      if (buttons.length === 2 && Math.abs(buttons[0].width - buttons[1].width) > 1)
        bad.push("uneven peer actions");
    }
    return bad;
  });
  assert.deepEqual(issues, [], name);
}

for (const engine of engines) {
  const browser = await engine.launch();
  try {
    const page = await browser.newPage({
      viewport: { width: 320, height: 568 },
      hasTouch: true,
      reducedMotion: "reduce",
      serviceWorkers: "block",
    });
    page.setDefaultTimeout(5000);
    const errors = [];
    const requests = [];
    let revision = 2;
    page.on("pageerror", (error) => errors.push(error.message));
    await page.addInitScript(() =>
      sessionStorage.setItem("codex-workspace-identity", "11111111-2222-4333-8444-555555555555"),
    );
    await page.route("**/*", (route) => {
      const request = route.request();
      const url = new URL(request.url()),
        path = url.pathname;
      if (url.origin !== origin) return route.abort();
      if (path === "/")
        return route.fulfill({
          contentType: "text/html; charset=utf-8",
          body: `<!doctype html><html lang="ru" data-theme="crt-green"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${project}</title><link rel="stylesheet" href="/${css}"><div id="root"></div><script type="module" src="/${entry}"></script></html>`,
        });
      const asset = assets.get(path);
      if (asset)
        return route.fulfill({
          contentType: path.endsWith(".css") ? "text/css" : "application/javascript",
          body: asset.type === "chunk" ? asset.code : asset.source,
        });
      if (/^\/fonts\/[\w.-]+\.woff2$/.test(path))
        return route.fulfill({ path: `apps/web/public${path}`, contentType: "font/woff2" });
      const json = (value) => route.fulfill({ json: value });
      if (request.method() === "POST" && path === "/api/workspace/resolve") {
        const target = request.postDataJSON();
        requests.push(target);
        return json({ ...target, availability: "available" });
      }
      if (request.method() !== "GET") {
        errors.push(`${request.method()} ${path}`);
        return route.abort();
      }
      if (path === "/api/workspace/overview" && url.searchParams.get("projectId") === "atlas") {
        const value = overview(url.searchParams.get("client"));
        if (value.core) value.core.revision = revision;
        return json(value);
      }
      if (path === "/api/workspace/relays")
        return json({ projects: [], links: [], items: [], currents: [], nextOffset: null });
      if (path === "/api/projects/atlas/chat-logs")
        return json({
          threads: [
            { id: "previous", title, archived: 1, messages: 26, complete: 1 },
            { id: "current", title: project, messages: 8, complete: 0 },
          ],
        });
      if (path === "/api/workspace/core/history")
        return json({ items: [{ revision: 1, createdAt: now }], nextOffset: null });
      if (path === "/api/workspace/core" || path === "/api/workspace/core/version")
        return json({
          revision: path.endsWith("/version") ? 1 : 2,
          value: {
            purpose: "Проверить карту",
            behavior: "",
            rules: "",
            constraints: "",
            architecture: "",
            preferences: "",
          },
        });
      if (path.startsWith("/api/")) errors.push(path);
      return route.abort();
    });

    await page.goto(origin);
    const draft = page.getByLabel("Исходный черновик");
    await draft.fill("Не отправлять");
    const home = page.locator(".project-overview-modal[open]");
    const button = (dialog, name) => dialog.getByRole("button", { name, exact: true });
    await button(page, "Codex").click();
    await expect(home.locator("h1")).toHaveAttribute("title", project);
    await expect(home.locator(".overview-continue > .overview-row")).toHaveAttribute(
      "data-thread-id",
      "current",
    );
    await expect(home.getByRole("img", { name: /ждут ответа/ })).toBeVisible();
    await expect(home.getByText("Источник недоступен")).toBeVisible();
    await expect(home.locator(".overview-main > section").nth(1)).toHaveClass(/overview-next/);
    // Exercise the offset used by useViewport during an iOS keyboard pan.
    const compact = await home.evaluate((dialog) => {
      const root = document.documentElement;
      const previous = root.style.cssText;
      const keyboard = root.dataset.keyboard;
      root.dataset.keyboard = "true";
      root.style.setProperty("--safe-top", "50px");
      root.style.setProperty("--app-top", "40px");
      root.style.setProperty("--app-height", "230px");
      const box = dialog.getBoundingClientRect();
      const close = dialog.querySelector(".panel-close").getBoundingClientRect();
      const content = dialog.querySelector(".project-overview-scroll").getBoundingClientRect();
      root.style.cssText = previous;
      root.dataset.keyboard = keyboard;
      return (
        box.top >= 50 &&
        box.bottom <= 270 &&
        close.top >= 50 &&
        close.bottom <= content.top &&
        content.height >= 100
      );
    });
    assert(compact, "keyboard pan must preserve close and a usable scroll area");
    const logs = home.locator(".overview-chat-log select");
    await logs.selectOption("current");
    const layout = async ([theme, themeVariant, caseColor, width, height, scale = 1]) => {
      await page.setViewportSize({ width, height });
      await page.evaluate(
        async (params) => {
          const { theme, themeVariant, caseColor, scale, width } = params;
          const root = document.documentElement;
          Object.assign(root.dataset, {
            theme,
            themeVariant,
            caseColor,
            uiScale: scale > 1 ? "custom" : "default",
          });
          root.style.setProperty("--safe-left", width === 844 ? "44px" : "0px");
          root.style.setProperty("--user-text-scale", String(scale));
          root.style.setProperty("--user-ui-scale", scale > 1 ? "1.2" : "1");
          root.style.colorScheme = themeVariant === "light" ? "light" : "dark";
          window.dispatchEvent(new Event("resize"));
          await document.fonts.ready;
        },
        { theme, themeVariant, caseColor, scale, width },
      );
      await expect
        .poll(() =>
          page.evaluate(() =>
            parseFloat(document.documentElement.style.getPropertyValue("--app-height")),
          ),
        )
        .toBe(height);
    };
    for (const sample of smoke ? layouts.slice(0, 3) : layouts) {
      const name = `${engine.name()}-${sample.join("-")}`;
      await layout(sample);
      await home.locator(".project-overview-scroll").evaluate((el) => (el.scrollTop = 0));
      await checkLayout(home, name);
      const split = sample[3] >= 1024;
      await expect(home.locator(".panel-divider")).toBeVisible({ visible: split });
      if (sample[3] === 844) assert((await home.boundingBox()).x >= 44);
      if (outputDir) await page.screenshot({ path: `${outputDir}/${name}.png` });
    }
    const divider = home.getByRole("separator", { name: "Ширина сведений о проекте" });
    await divider.press("Home");
    await expect(divider).toHaveAttribute("aria-valuenow", "240");
    await home.locator(".overview-project summary").click();
    await expect(home.locator(".overview-project-name")).toHaveText(project);
    await checkLayout(home, "narrow context");
    await home.locator(".overview-chat-history summary").first().click();
    const previous = home.locator('[data-thread-id="previous"]');
    await expect(previous.getByRole("img", { name: /не просмотрено/ })).toBeVisible();
    revision++;
    await button(home, "Обновить обзор проекта").click();
    await expect(home.getByText(`Версия ${revision}`, { exact: true })).toBeVisible();
    await expect(logs).toHaveValue("current");
    await expect(previous).toBeVisible();
    assert.deepEqual(requests, []);
    await layout(layouts[0]);
    await button(
      home.getByRole("region", { name: "Основа проекта", exact: true }),
      "Открыть",
    ).click();
    const core = page.locator(".core-dialog[open]");
    await button(core, "История основы проекта").click();
    await core.locator(".core-version").first().click();
    await button(core, "Вернуть эту версию").click();
    await checkLayout(core, "restore confirmation at 320");
    if (outputDir) await page.screenshot({ path: `${outputDir}/${engine.name()}-core.png` });
    await button(core, "Отмена").click();
    await layout(layouts[2]);
    const versions = core.getByRole("separator", { name: "Ширина истории ядра" });
    await versions.press("End");
    await expect(versions).toHaveAttribute("aria-valuenow", "420");
    const fields = core.locator(".core-field");
    await expect
      .poll(
        async () =>
          (await fields.nth(1).boundingBox()).width / (await fields.first().boundingBox()).width,
      )
      .toBeGreaterThan(0.95);
    await button(core, "К текущей версии").click();
    await core.getByLabel("Назначение", { exact: true }).fill("Черновик основы");
    await button(core, "Закрыть основу проекта").click();
    await expect(previous).toBeVisible();
    await expect(logs).toHaveValue("current");
    await button(
      home.getByRole("region", { name: "Основа проекта", exact: true }),
      "Открыть",
    ).click();
    await expect(core.getByLabel("Назначение", { exact: true })).toHaveValue("Черновик основы");
    await button(core, "Закрыть основу проекта").click();
    await home.locator(".overview-result").first().click();
    await expect(home).toHaveCount(0);
    assert.deepEqual(requests, [
      { client: "codex", kind: "result", projectId: "atlas", ...result },
    ]);
    assert.deepEqual(
      await page.evaluate(() => JSON.parse(document.documentElement.dataset.action)),
      { ...requests[0], availability: "available" },
    );
    await layout(layouts[0]);
    await button(page, "GPT").click();
    await expect(home.getByText("Статус неизвестен")).toBeVisible();
    await expect(home.getByText("Пока нет диалогов.")).toHaveCount(0);
    await expect(home.locator(".overview-chat-log, .overview-system")).toHaveCount(0);
    await expect(home.locator(".overview-primary-actions > button")).toHaveCount(1);
    await button(
      home.getByRole("region", { name: "Основа проекта", exact: true }),
      "Открыть",
    ).click();
    await expect(core.getByLabel("Назначение", { exact: true })).toHaveValue("Проверить карту");
    await button(core, "Закрыть основу проекта").click();
    await checkLayout(home, "GPT fallback");
    await home.locator(".overview-primary-actions > button").click();
    await expect(home).toHaveCount(0);
    assert.deepEqual(requests[1], {
      client: "gpt",
      kind: "thread",
      projectId: "atlas",
      id: "current",
      threadId: "current",
      title,
    });
    assert.equal(requests.length, 2);
    await expect(draft).toHaveValue("Не отправлять");
    assert.deepEqual(errors, []);
    console.log(`${engine.name()} overview, Core, scoped targets and retained work passed`);
  } finally {
    await browser.close();
  }
}
