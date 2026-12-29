import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { createServer } from "node:net";
import { chromium, expect, webkit } from "@playwright/test";
import { handoffFixture } from "./handoff-fixture.mjs";

const evidence = ".local/qa-results-surface";
await mkdir(evidence, { recursive: true });
const layouts = [
  ["crt-green", "green", "red", 320, 568],
  ["crt-green", "dark", "white", 390, 430],
  ["crt-green", "light", "graphite", 568, 320],
  ["organizer", "light", "green", 375, 667],
  ["organizer", "dark", "red", 768, 1024],
  ["hitech-2000s", "light", "turquoise", 390, 844],
  ["hitech-2000s", "dark", "yellow", 844, 390],
  ["classic-dark", "dark", "blue", 1024, 768],
  ["classic-dark", "light", "red", 1280, 800],
  ["crt-green", "green", "graphite", 1366, 900],
];
async function checkTouchTargets(locator) {
  const bad = await locator.evaluateAll((elements) =>
    elements.flatMap((el) => {
      const { left, right, top, bottom, width, height } = el.getBoundingClientRect();
      return width < 43.9 ||
        height < 43.9 ||
        left < 0 ||
        top < 0 ||
        right > innerWidth + 1 ||
        bottom > innerHeight + 1
        ? [{ label: el.getAttribute("aria-label") || el.textContent, left, top, width, height }]
        : [];
    }),
  );
  assert.deepEqual(bad, [], "Controls stay reachable and have a full touch target");
}
async function checkWidths(locator) {
  const overflows = await locator.evaluateAll((elements) =>
    elements.flatMap((el) =>
      el.scrollWidth > el.clientWidth + 1 ? [[el.className, el.clientWidth, el.scrollWidth]] : [],
    ),
  );
  assert.deepEqual(overflows, [], "No horizontal clipping or accidental scrolling");
}
for (const [name, engine] of [
  ["chromium", chromium],
  ["webkit", webkit],
]) {
  if (process.env.BROWSER && process.env.BROWSER !== name) continue;
  const probe = createServer();
  await new Promise((resolve) => probe.listen(0, "127.0.0.1", resolve));
  const port = probe.address().port;
  await new Promise((resolve) => probe.close(resolve));
  const origin = `http://127.0.0.1:${port}`;
  const f = await handoffFixture(origin);
  let browser;
  try {
    browser = await engine.launch();
    f.sessions.catalog.syncThreads = async () => {};
    f.sessions.catalog.history = async (t) => ({ ...f.store.history(t.id), nextBefore: null });
    const other = f.store.createThread("project", "other-native", "Второй чат");
    const empty = f.store.createThread("project", "empty-native", "Чистый чат");
    f.store.result(other.id, "turn-0", "photo", "image", "Другой эскиз.png", {
      url: "/icon-192.png",
    });
    const titles = [
      "Сводка за декабрь.md",
      "Анализ_финальных_изменений_в_материалах_выставки_2026-12-01.pdf",
      "Предложения по макету.docx",
      "Буклет для печати.zip",
    ];
    const ids = [];
    for (let i = 26; i >= 0; i--) {
      const title = titles[i] ?? `План-${i}.txt`;
      ids[i] = f.store.result(f.thread.id, `turn-${i}`, `file-${i}`, "artifact", title, {
        bytes: 10330 + i,
        url: `/api/artifacts/report-${i}`,
        ...(i === 0
          ? { sourcePath: `/home/test/Документы/Проект/${title}` }
          : i === 1
            ? { sourcePath: `D:\\Projects\\Выставка\\Материалы к открытию\\Печать\\${title}` }
            : {}),
      });
    }
    f.store.result(f.thread.id, "turn-image", "photo", "image", "Эскиз.png", {
      url: "/icon-512.png",
    });
    f.store.setPreferences({
      projectId: "project",
      threadId: f.thread.id,
      view: "chat",
      theme: "crt-green",
      machineClients: { pc: "web" },
    });
    await f.app.listen({ host: "127.0.0.1", port });
    const context = await browser.newContext({
      viewport: { width: 320, height: 568 },
      hasTouch: true,
      serviceWorkers: "block",
      reducedMotion: "reduce",
    });
    const [cookie, value] = f.headers.cookie.split("=");
    await context.addCookies([{ name: cookie, value, url: origin, httpOnly: true }]);
    const page = await context.newPage();
    page.setDefaultTimeout(20000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const reads = [];
    await page.route(`${origin}/api/artifacts/report-*`, async (route) => {
      const path = new URL(route.request().url()).pathname;
      reads.push(path);
      await route.fulfill({ contentType: "text/plain", body: `Материал ${path}` });
    });
    const select = async (thread) => {
      await page.getByRole("button", { name: "Открыть проекты" }).click();
      await page
        .locator(`[data-thread-id="${thread.id}"]`)
        .filter({ visible: true })
        .first()
        .click();
      await expect.poll(() => f.store.preferences().threadId).toBe(thread.id);
    };
    const showResults = () =>
      page
        .locator(".mobile-tabs")
        .getByRole("button", { name: /^Результаты/ })
        .click();
    await page.goto(origin);
    await select(f.thread);
    const composer = page.getByRole("textbox", { name: "Сообщение Codex" });
    await expect(composer).toBeVisible();
    await composer.fill("Мой черновик");
    await showResults();
    const pane = page.locator(".results-pane");
    await expect(pane.locator(".result-feed-files > article")).toHaveCount(20);
    const launch = pane.getByRole("button", { name: "Найти файл в результатах" });
    const shot = async (label) =>
      page.screenshot({ path: `${evidence}/${name}-${label}.png`, animations: "disabled" });
    const search = page.getByRole("dialog", { name: "Поиск файлов в результатах" });
    const query = search.getByRole("searchbox", { name: "Название файла" });
    const hits = search.locator(".result-search-row");
    const close = search.getByRole("button", { name: "Закрыть поиск результатов" });
    for (const [theme, variant, color, width, height] of layouts) {
      await page.setViewportSize({ width, height });
      await page.evaluate(
        async ([theme, variant, color]) => {
          Object.assign(document.documentElement.dataset, {
            theme,
            themeVariant: variant,
            caseColor: color,
          });
          document.documentElement.style.colorScheme = variant === "light" ? "light" : "dark";
          await new Promise(requestAnimationFrame);
          await document.fonts.ready;
        },
        [theme, variant, color],
      );
      const label = `${theme}-${variant}-${width}`;
      await shot(`${label}-files`);
      await expect(launch).toBeVisible();
      await expect(pane.locator(".result-feed-caption")).toContainText("20 из 27");
      await checkWidths(
        pane.locator(
          ".results-heading, .result-filters, .result-filters button, .pane-scroll, .result-entry, .result-source-path",
        ),
      );
      await checkTouchTargets(pane.locator(".results-heading button, .result-filters button"));
      const long = pane.locator(`[data-result="${ids[1]}"]`);
      const title = await long.locator(".result-title-open").boundingBox();
      const menu = await long.locator(".result-more").boundingBox();
      const path = await long.locator(".result-source-path").boundingBox();
      assert(
        menu.x >= title.x + title.width && Math.abs(menu.y - title.y) < 3,
        `${label} menu aligned to title`,
      );
      assert(path.y >= menu.y + menu.height - 1, `${label} path starts below the title and menu`);
      await launch.click();
      await expect(hits).toHaveCount(27);
      await shot(`${label}-search`);
      await checkWidths(
        search.locator(
          "header, .result-search-tools, .result-search-list, .result-search-row, .result-search-open",
        ),
      );
      await checkTouchTargets(
        search.locator(
          "header button:visible, .result-search-controls :is(input, select), footer button",
        ),
      );
      const box = await search.boundingBox();
      assert(
        Math.abs(box.x - (width - box.width) / 2) < 2 &&
          box.y >= 0 &&
          box.y + box.height <= height + 1,
        label,
      );
      const list = await search.locator(".result-search-list").boundingBox();
      assert(list.height >= 66, `${label} room for a file below search controls`);
      await close.click();
    }
    assert.deepEqual(reads, [], "Feed and search use metadata until an explicit preview");
    await launch.click();
    await query.fill("план-24");
    await expect(hits).toHaveCount(1);
    await expect(hits.locator("mark")).toHaveText("План-24");
    await search.getByRole("button", { name: "Свернуть окно" }).click();
    await expect(search).toBeHidden();
    await launch.click();
    await expect(query).toHaveValue("план-24");
    await hits.getByRole("button", { name: "Открыть План-24.txt" }).click();
    const viewer = page.getByRole("dialog", { name: "Просмотр файла" });
    await expect(viewer.getByLabel("Содержимое файла")).toContainText(
      "Материал /api/artifacts/report-24",
    );
    await viewer.getByRole("button", { name: "Закрыть просмотр" }).click();
    await expect(query).toHaveValue("план-24");
    await hits.getByRole("button", { name: "В ленте: План-24.txt" }).click();
    await expect(search).toBeHidden();
    await expect(pane.locator('[data-focused="true"]')).toHaveAttribute("data-result", ids[24]);
    await page.setViewportSize({ width: 320, height: 568 });
    await launch.click();
    await query.fill("План-");
    await expect(hits).toHaveCount(23);
    await search.getByRole("button", { name: "Очистить запрос" }).tap();
    await expect(query).toBeFocused();
    await expect(hits).toHaveCount(27);
    await query.fill("Другой эскиз");
    await expect(search.getByText("Ничего не найдено")).toBeVisible();
    await search.getByRole("button", { name: "Сбросить фильтры" }).tap();
    await expect(query).toHaveValue("");
    await expect(hits).toHaveCount(28);
    await search.getByLabel("Тип результатов").selectOption("images");
    await expect(hits).toHaveCount(1);
    await expect(hits).toContainText("Эскиз.png");
    await close.click();
    await select(other);
    await showResults();
    await expect(pane.getByText("В этом чате пока нет файлов")).toBeVisible();
    await shot("images-only");
    await pane.locator(".result-empty button").tap();
    await expect(pane.locator(".result-image")).toHaveCount(1);
    await expect(pane.locator(".result-image")).toContainText("Другой эскиз.png");
    await select(empty);
    await showResults();
    await expect(pane.getByText("Пока нет результатов.")).toBeVisible();
    await expect(pane.locator(".result-empty button")).toHaveCount(0);
    await shot("empty");
    await select(f.thread);
    await expect(composer).toHaveValue("Мой черновик");
    assert.deepEqual(errors, []);
    console.log(
      name,
      "Results layouts, search, dock, nested preview, exact focus, empty states and drafts passed",
    );
  } finally {
    await browser?.close();
    await f.close();
  }
}
