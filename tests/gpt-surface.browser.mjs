import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { chromium, expect, webkit } from "@playwright/test";
import react from "../apps/web/node_modules/@vitejs/plugin-react/dist/index.js";
import { build } from "../apps/web/node_modules/vite/dist/node/index.js";
import { scaleStyles } from "../apps/web/scaleStyles.ts";
import { checkKeyboardViewport } from "./keyboard-viewport.mjs";

const engines = [chromium, webkit].filter(
  (engine) => !process.env.BROWSER || process.env.BROWSER === engine.name(),
);
assert.ok(engines.length, "Use BROWSER=chromium or BROWSER=webkit");

// No Hub, auth, network or dist writes. Include the same typography transform
// as the app so the compact and enlarged controls really use different sizes.
const { output } = await build({
  root: resolve("apps/web"),
  configFile: false,
  envDir: false,
  logLevel: "error",
  plugins: [react()],
  resolve: { dedupe: ["react", "react-dom"] },
  css: { postcss: { plugins: [scaleStyles()] } },
  build: {
    write: false,
    target: "es2022",
    cssCodeSplit: false,
    minify: false,
    rolldownOptions: { input: resolve("tests/gpt-surface.fixture.tsx") },
  },
});
const assets = new Map(output.map((file) => [`/${file.fileName}`, file]));
const entry = output.find((file) => file.isEntry).fileName;
const style = output.find((file) => file.fileName.endsWith(".css")).fileName;
const origin = "https://gpt-surface.test";
const out = process.env.GPT_SURFACE_OUTPUT ?? ".local/qa-gpt-surface";
await mkdir(out, { recursive: true });
const account = "11111111-1111-4111-8111-111111111111";
const prefix = `cw-user:${account}:`;
const project = "Путеводитель по старому городу и набережной · Обновление маршрута";
const title = "Декабрьская прогулка с остановками для всей семьи";
const firstDraft = "Добавь две остановки у моря";
const secondDraft = "Другой разговор";
const outboxDraft = "Сначала проверить доставку";
const file = "Расписание_праздничных_экскурсий_по_старому_городу.xlsx";
const activity = "Проверяю часы работы музея";
const conversations = [
  { id: "main", title, projectId: "guide", updatedAt: 5 },
  {
    id: "map",
    title: "Точки_на_карте_без_доступа_к_сети".repeat(3),
    projectId: "guide",
    updatedAt: 4,
  },
  { id: "other", title, updatedAt: 3 },
  { id: "old", title: "В архиве", archived: true, updatedAt: 2 },
];
const now = Date.now();
const job = {
  id: "current",
  nativeId: "main",
  userMessageId: "more",
  deliveryConfirmed: true,
  text: "А музей открыт в пятницу?",
  status: "running",
  answer: "",
  error: "",
  files: [],
  assets: [],
  model: "m",
  effort: "high",
  createdAt: now,
  updatedAt: now,
  progress: [{ id: "hours", activity: "review", text: activity, state: "active" }],
};
const pending = {
  ...job,
  id: "uncertain",
  nativeId: null,
  userMessageId: null,
  deliveryConfirmed: false,
  status: "unknown",
  error: "Не удалось подтвердить отправку",
  progress: [],
  text: "Расскажи о пешеходных маршрутах в окрестностях Иерусалима",
};
const message = (id, role, text) => ({ id, role, text, createdAt: now / 1000, files: [] });
const messages = [
  message("question", "user", "Что посмотреть за два часа?"),
  message(
    "answer",
    "assistant",
    "Начните с **Рыночной площади**. От неё за десять минут можно дойти до набережной.\n\nНа обратном пути загляните в музей.",
  ),
  message("more", "user", job.text),
];
const layouts = [
  ["crt-green", "green", "purple", 320, 568],
  ["organizer", "light", "green", 375, 812],
  ["hitech-2000s", "dark", "yellow", 390, 844],
  ["crt-green", "light", "graphite", 568, 320],
  ["classic-dark", "light", "red", 844, 390],
  ["organizer", "dark", "orange", 768, 1024],
  ["classic-dark", "dark", "blue", 1024, 768],
  ["hitech-2000s", "light", "turquoise", 1280, 800],
  ["crt-green", "dark", "white", 1366, 1024],
];

async function mount(page, errors) {
  await page.addInitScript(
    ({ account, prefix, firstDraft, secondDraft, outboxDraft, file }) => {
      sessionStorage.setItem("codex-workspace-identity", account);
      localStorage.setItem(`${prefix}gpt-conversation`, "main");
      localStorage.setItem(`${prefix}codex-speech-mode`, "background");
      sessionStorage.setItem(
        "gpt-draft-main",
        JSON.stringify({ text: "Чужой черновик", files: [] }),
      );
      sessionStorage.setItem(
        `${prefix}gpt-draft-main`,
        JSON.stringify({
          text: firstDraft,
          files: [
            { id: "timetable", name: file, image: false },
            { id: "plan", name: "План.md", image: false },
          ],
        }),
      );
      sessionStorage.setItem(
        `${prefix}gpt-draft-other`,
        JSON.stringify({ text: secondDraft, files: [] }),
      );
      sessionStorage.setItem(
        `${prefix}gpt-draft-job:uncertain`,
        JSON.stringify({ text: outboxDraft, files: [] }),
      );
    },
    { account, prefix, firstDraft, secondDraft, outboxDraft, file },
  );
  await page.route("**/*", async (route) => {
    const request = route.request(),
      url = new URL(request.url()),
      path = url.pathname;
    if (url.origin !== origin) return route.abort();
    const json = (value) => route.fulfill({ json: value });
    if (path === "/")
      return route.fulfill({
        contentType: "text/html; charset=utf-8",
        body: `<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/${style}"><div id="root"></div><script type="module" src="/${entry}"></script></html>`,
      });
    const asset = assets.get(path);
    if (asset)
      return route.fulfill({
        contentType: path.endsWith(".css") ? "text/css" : "application/javascript",
        body: asset.type === "chunk" ? asset.code : asset.source,
      });
    if (/^\/fonts\/[\w.-]+\.woff2$/.test(path))
      return route.fulfill({ path: `apps/web/public${path}`, contentType: "font/woff2" });
    if (path === "/api/team/communication/presence") return json({ online: [] });
    if (path === "/api/workspace/navigation")
      return json({ pinned: [], recent: [], shortcuts: {} });
    if (request.method() !== "GET") {
      errors.push(`${request.method()} ${path}`);
      return route.abort();
    }
    if (path.startsWith("/api/gpt/") && request.headers()["x-workspace-id"] !== account)
      errors.push(`Wrong workspace for ${path}`);
    if (path === "/api/gpt/status")
      return json({ configured: true, canSend: true, state: "healthy" });
    if (path === "/api/speech/status" || path === "/api/dictation/status")
      return json({ available: true });
    if (path === "/api/gpt/models")
      return json({
        models: [
          { id: "m", label: "GPT · Расширенный режим анализа" },
          { id: "alt", label: "GPT" },
        ],
        efforts: [
          { id: "high", label: "Высокая мощность" },
          { id: "low", label: "Низкая" },
        ],
        currentModel: "m",
        currentEffort: "high",
      });
    if (path === "/api/gpt/conversations")
      return json({ items: conversations, pinnedIds: ["main"], nextOffset: null });
    if (path === "/api/gpt/projects")
      return json({
        items: [{ id: "guide", name: project }],
        conversations: conversations.slice(0, 2),
      });
    if (path === "/api/gpt/jobs") return json({ items: [job, pending], stamp: 1 });
    if (path.endsWith("/pending")) return json({ pending: null });
    if (path.endsWith("/messages")) {
      const main = path === "/api/gpt/conversations/main/messages";
      return json({
        items: main
          ? messages
          : [
              message("other-user", "user", "А если пойдёт дождь?"),
              {
                ...message(
                  "partial",
                  "assistant",
                  `Проверьте расписание.\n\n${"БезПробелов".repeat(60)}`,
                ),
                incomplete: true,
                complete: false,
              },
            ],
        nextBefore: main ? "older" : null,
        revision: main ? "one" : "two",
      });
    }
    return json({ items: [], blocked: false, nextBefore: null });
  });
  await page.goto(origin);
}

async function checkWidths(nodes) {
  await expect
    .poll(
      () =>
        nodes.evaluateAll((list) =>
          list
            .filter((el) => el.scrollWidth > el.clientWidth + 2)
            .map((el) => [el.className, el.clientWidth, el.scrollWidth]),
        ),
      "No horizontal clipping",
    )
    .toEqual([]);
}

// A dragged pane, different font or growing draft can put any row level
// with a splitter. Check horizontal clearance independently of scroll position.
async function checkSplitterClearance(page) {
  const collisions = await page.locator(".gpt-workspace").evaluate((root) => {
    const grip = (selector) => {
      const divider = root.querySelector(selector);
      const rect = divider.getBoundingClientRect();
      const center = rect.left + rect.width / 2;
      const half = window.parseFloat(getComputedStyle(divider, "::before").width) / 2;
      return { left: center - half, right: center + half };
    };
    const left = grip(".desktop-nav > .navigation-divider");
    const right = grip(".workspace-content > .pane-divider");
    const problems = [];
    for (const button of root.querySelectorAll(".desktop-nav .gpt-nav-list .entity-trigger")) {
      const box = button.getBoundingClientRect();
      if (box.right > left.left) problems.push(["thread menu", box.right, left.left]);
    }
    for (const el of root.querySelectorAll(
      ".gpt-chat .message-header, .gpt-status-row, .gpt-input-row",
    )) {
      const box = el.getBoundingClientRect();
      if (box.left < left.right || box.right > right.left)
        problems.push([el.className, box.left, box.right, left.right, right.left]);
    }
    return problems;
  });
  assert.deepEqual(collisions, [], "Keep thread and chat controls clear of both splitter grips");
}

async function checkChat(page) {
  const chat = page.locator(".gpt-chat");
  await checkWidths(
    page.locator(
      ".workspace-header,.header-project,.gpt-chat,.gpt-message-scroll,.message-header,.message-actions,.gpt-status-row,.gpt-progress,.gpt-composer-wrap,.gpt-composer,.gpt-composer-context,.gpt-options,.gpt-input-row",
    ),
  );
  const issues = await chat.evaluate((root) => {
    const bounds = root.getBoundingClientRect(),
      issues = [];
    for (const header of root.querySelectorAll(".message-header")) {
      const area = header.getBoundingClientRect();
      const buttons = Array.from(header.querySelectorAll("button"));
      for (const [index, button] of buttons.entries()) {
        const box = button.getBoundingClientRect();
        if (
          box.width < 43.9 ||
          box.height < 43.9 ||
          box.left < area.left - 1 ||
          box.right > area.right + 1 ||
          buttons.slice(0, index).some((other) => {
            const b = other.getBoundingClientRect();
            return (
              b.right > box.left + 1 &&
              b.left < box.right - 1 &&
              b.bottom > box.top + 1 &&
              b.top < box.bottom - 1
            );
          })
        )
          issues.push([button.outerHTML.slice(0, 120), box.toJSON()]);
      }
    }
    for (const el of root.querySelectorAll(
      ".gpt-options select, .gpt-input-row button, .gpt-input-row textarea, .gpt-status-row button",
    )) {
      const b = el.getBoundingClientRect();
      const x = b.x + b.width / 2,
        y = b.y + b.height / 2;
      // Probe the whole 44px target, including the transparent area of the
      // smaller reading keys. Record a blocking neighbour or dead strip.
      const misses = [
        [0, 0],
        [-21, 0],
        [21, 0],
        [0, -21],
        [0, 21],
      ].flatMap(([dx, dy]) => {
        const hit = document.elementFromPoint(x + dx, y + dy);
        return el.contains(hit) ? [] : [[dx, dy, hit?.outerHTML.slice(0, 100)]];
      });
      if (
        b.left < bounds.left - 1 ||
        b.right > bounds.right + 1 ||
        b.top < bounds.top - 1 ||
        b.bottom > bounds.bottom + 1 ||
        misses.length
      )
        issues.push([el.getAttribute("aria-label"), misses, b.toJSON(), bounds.toJSON()]);
    }
    return issues;
  });
  assert.deepEqual(issues, [], "All message actions fit and composer controls remain reachable");
}

for (const engine of engines) {
  const browser = await engine.launch();
  const page = await browser.newPage({
    viewport: { width: 320, height: 568 },
    hasTouch: true,
    reducedMotion: "reduce",
    serviceWorkers: "block",
  });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const shot = (label) =>
    page.screenshot({ path: `${out}/${engine.name()}-${label}.png`, animations: "disabled" });
  const editor = page.getByRole("textbox", { name: "Сообщение GPT", exact: true });
  const progress = page.getByRole("button", { name: "Ход ответа GPT", exact: true });
  const drawer = page.locator(".project-sheet[open]");
  const menu = page.getByRole("button", { name: "Открыть проекты", exact: true });
  const scale = (textScale, uiScale) =>
    page.evaluate((detail) => window.dispatchEvent(new CustomEvent("fixture-scale", { detail })), {
      textScale,
      uiScale,
    });
  const resize = async (width, height) => {
    await page.setViewportSize({ width, height });
    await expect
      .poll(() =>
        page
          .locator(".gpt-workspace")
          .evaluate((w) => Math.round(w.getBoundingClientRect().height)),
      )
      .toBe(height);
    await expect(page.locator("html")).toHaveAttribute(
      "data-chat-height",
      height <= 300 ? "tiny" : height <= 540 ? "short" : "normal",
    );
    await page.evaluate(async () => {
      await document.fonts.ready;
      await new Promise(requestAnimationFrame);
      await new Promise(requestAnimationFrame);
    });
  };
  try {
    await mount(page, errors);
    await expect(editor).toHaveValue(firstDraft);
    await expect(page.locator('[data-message="answer"] .message-header button')).toHaveCount(5);
    await expect(page.locator(".gpt-composer .send-button")).toBeEnabled();
    await expect(progress).toHaveAccessibleDescription(activity);
    await expect(page.locator(".gpt-upload-list")).toContainText(file);
    await resize(440, 956);
    await checkKeyboardViewport(page, editor);
    for (const [theme, themeVariant, caseColor, width, height] of layouts) {
      await page.evaluate(
        (props) => {
          Object.assign(document.documentElement.dataset, props);
          document.documentElement.style.colorScheme =
            props.themeVariant === "light" ? "light" : "dark";
        },
        { theme, themeVariant, caseColor },
      );
      await resize(width, height);
      await expect(editor).toHaveValue(firstDraft);
      await expect(page.locator(".header-project .workspace-name")).toHaveText(project);
      await expect(page.locator(".header-project small")).toHaveText(title);
      await checkChat(page);
      const label = [theme, themeVariant, width].join("-");
      await shot(label);
      if (width === 320) {
        const previous = page.getByRole("button", { name: "Предыдущее сообщение", exact: true });
        const selection = page.locator(".gpt-chat [data-navigation-selected]");
        await expect(previous).toBeEnabled();
        const box = await previous.boundingBox();
        // Touch the transparent extension outside the visible 36px key.
        await page.touchscreen.tap(box.x + box.width / 2 - 21, box.y + box.height / 2);
        await expect(selection).toHaveCount(1);
        await page.getByRole("button", { name: "В конец чата", exact: true }).tap();
        await expect(selection).toHaveCount(0);
        await expect(editor).toHaveValue(firstDraft);
      }
      if (width < 1100) await menu.tap();
      const nav = width < 1100 ? drawer : page.locator(".desktop-nav");
      const folder = nav.getByRole("button", { name: project, exact: true });
      if ((await folder.getAttribute("aria-expanded")) !== "true") await folder.tap();
      await expect(
        nav.locator(".project-thread-list .nav-thread[aria-current=page] .nav-item-name"),
      ).toHaveAttribute("title", title);
      await expect(nav.locator(".gpt-outbox-name small")).toHaveText("Нужна проверка");
      await expect(nav.getByText("В архиве")).toHaveCount(0);
      await checkWidths(
        nav.locator(
          ".navigation-inner,.navigation-header,.gpt-nav-list,.entity-row,.nav-thread,.navigation-system-row",
        ),
      );
      await shot(`${label}-nav`);
      if (width === 320) {
        await nav.locator(".project-thread-list .entity-row.selected > .entity-trigger").tap();
        const actions = page.locator(".entity-menu[open]");
        await expect(actions.locator(".entity-actions button")).toHaveText([
          "Открепить",
          "Переименовать",
          "Архивировать",
          "Удалить",
        ]);
        await expect(actions.getByRole("button", { name: "Архивировать" })).toBeDisabled();
        await actions.getByRole("button", { name: "Закрыть действия" }).tap();
      }
      if (width < 1100) {
        await drawer.getByRole("button", { name: "Закрыть проекты" }).tap();
        await expect(drawer).toHaveCount(0);
      }
    }

    // Constrain the chat with the real desktop splitters, independently of
    // the page viewport and without writing any settings outside the fixture.
    await resize(1100, 720);
    for (const name of ["Ширина левой панели", "Ширина результатов"]) {
      const divider = page.getByRole("separator", { name, exact: true });
      await divider.press("End");
      await expect(divider).toHaveAttribute(
        "aria-valuenow",
        await divider.getAttribute("aria-valuemax"),
      );
    }
    await expect
      .poll(() => page.locator(".gpt-chat").evaluate((el) => el.clientWidth))
      .toBeLessThan(320);
    await checkSplitterClearance(page);
    await checkChat(page);
    await shot("desktop-narrow-chat");
    await scale(1.4, 1.2);
    await resize(320, 568);
    await expect(page.locator('[data-message="answer"] .message-body').first()).toHaveCSS(
      "font-size",
      "21px",
    );
    await checkChat(page);
    await shot("large-text-320");
    await scale(1, 1);
    await resize(390, 844);
    await page
      .locator('[data-message="answer"]')
      .getByRole("button", { name: "Сохранить в заметки" })
      .tap();
    const capture = JSON.parse(await page.locator("html").getAttribute("data-capture"));
    assert.deepEqual(
      [capture.client, capture.threadId, capture.messageId],
      ["gpt", "main", "answer"],
    );
    await progress.tap();
    const details = page.getByRole("region", { name: "Этапы GPT" });
    await expect(details).toContainText(activity);
    await expect(progress).toHaveAttribute("aria-controls", await details.getAttribute("id"));
    await checkChat(page);
    await shot("progress");
    await progress.tap();
    await page.getByRole("combobox", { name: "Мощность GPT" }).selectOption("low");
    const draft = `Вторая версия\n${"Подробный план\n".repeat(10)}`;
    await editor.fill(draft);
    await expect.poll(() => editor.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
    for (const height of [385, 268, 844]) {
      await resize(390, height);
      await expect(page.locator("html")).toHaveAttribute("data-keyboard", String(height < 844));
      await expect(editor).toHaveValue(draft);
      await checkChat(page);
      await shot(`editing-${height}`);
    }
    await editor.blur();
    await page.locator(".mobile-tabs").getByRole("button", { name: "Результаты" }).tap();
    await expect(editor).toBeHidden();
    await page.locator(".mobile-tabs").getByRole("button", { name: "Чат" }).tap();
    await expect(editor).toHaveValue(draft);
    await menu.tap();
    // The standalone conversation has the same title as the pinned project chat.
    await drawer
      .locator(".gpt-nav-list > .entity-row .nav-thread")
      .filter({ hasText: title })
      .tap();
    await expect(editor).toHaveValue(secondDraft);
    await expect(page.locator(".gpt-upload-list")).toHaveCount(0);
    await expect(page.getByText("Ответ не завершён", { exact: true })).toBeVisible();
    await expect(page.locator(".gpt-progress-toggle")).toHaveCount(1);
    await expect(page.getByRole("button", { name: "Остановить GPT" })).toHaveCount(0);
    await resize(320, 568);
    await checkChat(page);
    await shot("incomplete");
    await menu.tap();
    await drawer.locator(".gpt-outbox-name").tap();
    await expect(editor).toHaveValue(outboxDraft);
    await expect(page.locator(".header-project small")).toHaveText(pending.text.slice(0, 60));
    await expect(page.locator(".gpt-chat .gpt-job-error")).toContainText(pending.error);
    await expect(page.getByRole("button", { name: "Проверено", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Остановить GPT" })).toHaveCount(0);
    await checkChat(page);
    await shot("uncertain-send");
    await menu.tap();
    await expect(drawer.locator(".nav-thread[aria-current=page] .gpt-outbox-name")).toHaveCount(1);
    await drawer.locator(".project-thread-list .nav-thread").filter({ hasText: title }).tap();
    await expect(editor).toHaveValue(draft);
    await expect(page.locator(".gpt-upload-list")).toContainText(file);
    await expect(page.getByRole("combobox", { name: "Мощность GPT" })).toHaveValue("low");
    await expect(page.getByRole("button", { name: "Остановить GPT" })).toBeVisible();
    const preserved = await page.evaluate(() =>
      JSON.parse(sessionStorage.getItem("gpt-draft-main")),
    );
    assert.equal(preserved.text, "Чужой черновик");
    await page.locator(".workspace-header").getByRole("button", { name: "Новый чат GPT" }).tap();
    await expect(editor).toHaveValue("");
    await expect(page.getByRole("heading", { name: "Что обсудим?" })).toBeVisible();
    await shot("new-chat");
    assert.deepEqual(errors, []);
    console.log(engine.name(), "GPT controls, themes, layouts, drafts and source identity passed");
  } catch (error) {
    await shot("failure");
    console.error(errors);
    throw error;
  } finally {
    await browser.close();
  }
}
