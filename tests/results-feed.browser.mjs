import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium, expect, webkit } from "@playwright/test";
import react from "../apps/web/node_modules/@vitejs/plugin-react/dist/index.js";
import { build } from "../apps/web/node_modules/vite/dist/node/index.js";

const dir = await mkdtemp(join(tmpdir(), "results-feed-"));
const evidence = ".local/qa-results-feed";
await mkdir(evidence, { recursive: true });
let server;
try {
  await build({
    configFile: false,
    define: { "process.env.NODE_ENV": JSON.stringify("production") },
    root: resolve("apps/web"),
    plugins: [react()],
    logLevel: "error",
    build: {
      outDir: dir,
      emptyOutDir: true,
      lib: {
        entry: resolve("apps/web/tests/fixtures/results-feed.tsx"),
        name: "Fixture",
        formats: ["iife"],
        fileName: () => "fixture.js",
      },
    },
  });
  const js = await readFile(join(dir, "fixture.js"), "utf8"),
    css = (
      await Promise.all(
        (
          await readdir(dir)
        )
          .filter((n) => n.endsWith(".css"))
          .map((n) => readFile(join(dir, n), "utf8")),
      )
    ).join("\n");
  // The optional design archive isn't part of a sparse checkout. Keep a real
  // wide PNG for the decoded-width check and a distinct square gallery item.
  const sharp = createRequire(new URL("../apps/hub/package.json", import.meta.url))("sharp");
  const pictures = [
    await sharp("tests/fixtures/gui-preview.png").resize(1366).png().toBuffer(),
    await readFile("apps/web/public/icon-512.png"),
  ];
  const common = { threadId: "chat", turnId: "turn", createdAt: "2026-10-03T12:00:00Z" };
  const make = (id, type, title, payload) => ({ ...common, id, type, title, payload });
  const items = [
    make("file", "file", "Инструкция по интерфейсу.md", {
      url: "/api/gpt/assets/file-md",
      mime: "text/markdown",
      bytes: 3400,
      sourcePath:
        "D:\\Projects\\Очень длинное название проекта\\Документы\\Инструкция по интерфейсу.md",
    }),
    make("image", "image", "Зелёная тема.png", {
      url: "/api/gpt/assets/file-image",
      mime: "image/png",
      bytes: pictures[0].length,
      sourcePath: "/home/user/project/screenshots/Зелёная тема.png",
    }),
    make("image2", "image", "Органайзер.png", {
      url: "/api/gpt/assets/file-image2",
      mime: "image/png",
      bytes: pictures[1].length,
    }),
    make("link", "link", "Обсуждение интерфейса", {
      url: "https://example.org/issue",
      excerpt: "Описание и источник обсуждения",
    }),
    make("demo", "preview", "Эскиз результатов", {
      url: "/api/previews/demo",
      excerpt: "Интерактивное предложение",
    }),
    make("reasoning", "reasoning", "Проверить интерфейс и сохранить снимки", {
      codexTurn: true,
      revision: 1,
      text: "Проверить интерфейс и сохранить снимки",
    }),
  ];
  const category = {
    file: "files",
    image: "images",
    link: "links",
    preview: "demos",
    reasoning: "reasoning",
  };
  const searchHits = items.slice(0, 3).map(({ payload, ...hit }) => hit);
  server = createServer((req, res) => {
    const url = new URL(req.url, "http://localhost");
    const json = (value) => {
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify(value));
    };
    if (url.pathname.endsWith("/results/search")) {
      // A sparse scan may have a cursor even when its first page has no matches.
      const term = url.searchParams.get("q");
      if (term === "Органайзер" && !url.searchParams.has("cursor"))
        return json({ items: [], scanned: 500, nextCursor: "older" });
      const type = url.searchParams.get("category");
      const hits = searchHits.filter(
        (hit) => (type === "all" || type === category[hit.type]) && hit.title.includes(term),
      );
      return json({ items: hits, scanned: hits.length, nextCursor: null });
    }
    const item = items.find((entry) => url.pathname.endsWith(`/results/${entry.id}`));
    if (item) return json(item);
    if (url.pathname.endsWith("/results"))
      return json({
        items: items
          .filter((i) => category[i.type] === url.searchParams.get("category"))
          .map((i) =>
            url.pathname.includes("/gpt/") && i.type === "reasoning"
              ? {
                  ...i,
                  payload: {
                    text: i.title,
                    steps: [
                      {
                        id: "gpt-step",
                        text: "Публичный шаг GPT",
                        activity: "code",
                        state: "complete",
                      },
                    ],
                  },
                }
              : i,
          ),
        counts: { all: 6, files: 1, images: 2, links: 1, demos: 1, reasoning: 1, work: 0 },
        nextBefore: null,
      });
    if (url.pathname.endsWith("/reasoning/work")) return json({ items: [], nextBefore: null });
    if (url.pathname.endsWith("/reasoning"))
      return json({
        items: [
          { id: "status-writing", kind: "work", label: "Пишет ответ", text: "" },
          { id: "status-thinking", kind: "work", label: "Обдумывает задачу", text: "   " },
          { id: "status-files", kind: "work", label: "Изменяет файлы" },
          {
            id: "summary",
            kind: "summary",
            label: "Codex",
            text: "Проверяю существующие экраны и сохраняю их структуру.",
          },
          {
            id: "work",
            kind: "work",
            label: "Проверка",
            result: make("check", "check", "Проверка", { command: "pnpm test", exitCode: 0 }),
          },
          {
            id: "summary2",
            kind: "summary",
            label: "Codex",
            text: "Проверка завершена. Перехожу к снимкам.",
          },
          { id: "screen-step", kind: "work", label: "Снимок проверки", result: items[1] },
        ],
        nextAfter: null,
      });
    if (url.pathname.endsWith("/output"))
      return json({ available: true, text: "All tests passed", truncated: false });
    if (url.pathname === "/api/gpt/assets/file-md") {
      res.setHeader("Content-Type", "text/markdown");
      res.setHeader("Content-Disposition", 'attachment; filename="guide.md"');
      return res.end("# Document\n\nExact original bytes\n");
    }
    if (
      url.pathname === "/api/gpt/assets/file-image" ||
      url.pathname === "/api/gpt/assets/file-image2"
    ) {
      res.setHeader("Content-Type", "image/png");
      return res.end(pictures[url.pathname.endsWith("image2") ? 1 : 0]);
    }
    if (url.pathname === "/fixture.js") {
      res.setHeader("Content-Type", "application/javascript; charset=utf-8");
      return res.end(js);
    }
    if (url.pathname === "/fixture.css") {
      res.setHeader("Content-Type", "text/css");
      return res.end(css);
    }
    if (
      url.pathname === "/api/team/result-snapshots" ||
      url.pathname === "/api/team/result-packages"
    )
      return json({
        id: "22222222-2222-4222-8222-222222222222",
        title: "results.zip",
        mime: "application/zip",
        bytes: 42,
      });
    if (url.pathname === "/api/team/brainstorm") return json({ rooms: [] });
    if (url.pathname === "/api/team/spaces") return json({ spaces: [] });
    if (url.pathname.startsWith("/api/")) return json({ items: [] });
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.end(
      '<html><head><meta name="viewport" content="width=device-width,initial-scale=1"/><link rel="stylesheet" href="/fixture.css"/></head><body><div id="root"></div><script src="/fixture.js"></script></body></html>',
    );
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const origin = `http://127.0.0.1:${server.address().port}`;
  for (const [name, engine] of [
    ["chromium", chromium],
    ["webkit", webkit],
  ]) {
    const browser = await engine.launch();
    try {
      const page = await browser.newPage({
        viewport: { width: 390, height: 844 },
        acceptDownloads: true,
      });
      await page.addInitScript(() =>
        sessionStorage.setItem("codex-workspace-identity", "11111111-1111-4111-8111-111111111111"),
      );
      const failures = [];
      page.on("pageerror", (e) => {
        failures.push(e.message);
        console.error(e.message);
      });
      const checkMenu = async (id) => {
        const entry = page.locator(`[data-result="${id}"]`);
        const title = await entry.locator(".result-title-open").boundingBox();
        const button = await entry.locator(".result-more").boundingBox();
        assert(button.width >= 44 && button.height >= 44);
        assert(
          button.x >= title.x + title.width && Math.abs(button.y - title.y) < 3,
          `${id} menu stays beside the title`,
        );
      };
      for (const theme of ["crt-green", "hitech-2000s", "organizer", "classic-dark"]) {
        for (const width of [390, 1024]) {
          await page.setViewportSize({ width, height: 1000 });
          await page.goto(origin);
          await page.evaluate((t) => {
            document.documentElement.dataset.theme = t;
            document.documentElement.dataset.caseColor = "red";
          }, theme);
          await expect(page.locator('[data-result="file"]')).toBeVisible();
          await expect(page.locator('[data-result="file"] .result-source-path')).toHaveText(
            items[0].payload.sourcePath,
          );
          await checkMenu("file");
          assert(
            await page
              .locator('[data-result="file"]')
              .evaluate((e) => e.scrollWidth <= e.clientWidth + 1),
          );
          await page
            .getByRole("button", { name: "Действия: Инструкция по интерфейсу.md", exact: true })
            .click();
          await expect(page.getByRole("link", { name: "Скачать", exact: true })).toBeVisible();
          const anchor = await page.locator('[data-result="file"] .result-more').boundingBox();
          const menu = await page.locator(".result-action-menu:not([hidden])").boundingBox();
          assert(
            menu.y >= anchor.y + anchor.height,
            "menu opens beside its trigger, without an origin flash",
          );
          assert(menu.x >= 8 && menu.x + menu.width <= width - 8, "menu stays within viewport");
          await page.screenshot({ path: `${evidence}/${name}-${theme}-${width}-files-menu.png` });
          const download = page.waitForEvent("download");
          await page.getByRole("link", { name: "Скачать", exact: true }).click();
          assert.equal(
            await readFile(await (await download).path(), "utf8"),
            "# Document\n\nExact original bytes\n",
          );
          if (theme === "crt-green" && width === 390) {
            await page
              .getByRole("button", { name: "Выбрать несколько результатов", exact: true })
              .click();
            await page
              .getByRole("checkbox", { name: "Выбрать Инструкция по интерфейсу.md", exact: true })
              .check();
            await page.getByRole("button", { name: "Подготовить пакет", exact: true }).click();
            await expect(
              page.getByRole("link", { name: "Скачать ZIP", exact: true }),
            ).toBeVisible();
            await page.getByRole("button", { name: "Готово", exact: true }).click();
            await page
              .getByRole("button", { name: "Действия: Инструкция по интерфейсу.md", exact: true })
              .click();
            await page.getByRole("button", { name: "Отправить", exact: true }).click();
            await expect(
              page.getByRole("dialog", { name: "Отправить результат", exact: true }),
            ).toBeVisible();
            await page.getByRole("button", { name: "Закрыть отправку", exact: true }).click();
            await expect(page.locator('[data-result="file"]')).toBeVisible();
          }
          await page.getByRole("button", { name: "Изображения", exact: true }).click();
          await expect(page.locator(".result-picture img").first()).toBeVisible();
          await expect(page.locator(".result-picture img").first()).toHaveJSProperty(
            "naturalWidth",
            1366,
          );
          await expect(page.locator(".result-picture img").last()).toHaveJSProperty(
            "naturalWidth",
            512,
          );
          await expect(page.locator('[data-result="image"] .result-source-path')).toHaveText(
            items[1].payload.sourcePath,
          );
          await expect(page.locator('[data-result="image2"] .result-source-path')).toHaveCount(0);
          const pic = await page.locator(".result-picture").first().boundingBox(),
            dots = await page.locator(".result-picture .result-more").first().boundingBox();
          assert(
            dots.y >= pic.y &&
              dots.y < pic.y + 12 &&
              dots.x + dots.width <= pic.x + pic.width &&
              dots.x + dots.width > pic.x + pic.width - 12 &&
              dots.width >= 44 &&
              dots.height >= 44,
          );
          if (width === 390)
            assert(pic.width >= width * 0.8, "Phone thumbnails use the reading width");
          if (width === 1024) {
            const second = await page.locator(".result-picture").last().boundingBox();
            assert(second.x > pic.x && second.y === pic.y, "Roomy image grid");
          }
          await page.screenshot({ path: `${evidence}/${name}-${theme}-${width}-images.png` });
          if (theme === "crt-green" && width === 390) {
            await page.getByRole("button", { name: "Открыть снимок", exact: true }).first().click();
            await expect(page.getByRole("dialog", { name: "Просмотр файла" })).toBeVisible();
            await expect(page.locator(".image-gallery-navigation")).toContainText("1 из 2");
            await page.getByRole("button", { name: "Следующее изображение", exact: true }).click();
            await expect(page.locator(".image-gallery-navigation")).toContainText("2 из 2");
            await page.getByRole("button", { name: "Закрыть просмотр", exact: true }).click();
            await expect(page.locator(".result-picture")).toHaveCount(2);
          }
          await page
            .getByRole("button", { name: "Действия: Другие категории", exact: true })
            .click();
          await page.getByRole("button", { name: /^Ссылки/ }).click();
          const heading = page.locator('[data-result="link"] .result-entry-heading');
          await expect(heading).toBeVisible();
          await checkMenu("link");
          await page.locator('[data-result="link"] summary').click();
          await page
            .getByRole("button", { name: "Действия: Обсуждение интерфейса", exact: true })
            .click();
          await page.getByRole("button", { name: "К сообщению", exact: true }).click();
          assert.equal(await page.evaluate(() => document.body.dataset.source), '["turn","chat"]');
          await expect(
            page.getByText("Описание и источник обсуждения", { exact: true }),
          ).toBeVisible();
          await page
            .getByRole("button", { name: "Действия: Другие категории", exact: true })
            .click();
          await page.getByRole("button", { name: /^HTML-демо/ }).click();
          await expect(page.locator('[data-result="demo"]')).toBeVisible();
          await checkMenu("demo");
          await page.locator('[data-result="demo"] summary').click();
          await expect(page.getByText("Интерактивное предложение", { exact: true })).toBeVisible();
          await page.getByRole("button", { name: "Рассуждения", exact: true }).click();
          await page.locator(".result-reasoning-details > summary").click();
          await expect(page.locator(".result-work-step")).toHaveCount(1);
          const reasoningImage = page.locator(".result-timeline .result-picture img");
          await expect(reasoningImage).toBeVisible();
          await expect(reasoningImage).toHaveJSProperty("naturalWidth", 1366);
          await page
            .locator(".result-timeline")
            .getByRole("button", { name: "Открыть снимок", exact: true })
            .click();
          await expect(page.getByRole("dialog", { name: "Просмотр файла" })).toBeVisible();
          await page.getByRole("button", { name: "Закрыть просмотр", exact: true }).click();
          await expect(page.getByText("Пишет ответ", { exact: true })).toHaveCount(0);
          await expect(page.getByText("Обдумывает задачу", { exact: true })).toHaveCount(0);
          await expect(page.getByText("Изменяет файлы", { exact: true })).toHaveCount(0);
          await page.locator(".result-work-step > summary").click();
          await expect(page.getByText("pnpm test", { exact: true })).toBeVisible();
          await page.locator(".command-output > summary").click();
          await expect(page.getByText("All tests passed", { exact: true })).toBeVisible();
          await page.locator(".result-reasoning-details > summary").click();
          await page.locator(".result-reasoning-details > summary").click();
          await expect(page.locator(".result-work-step")).toHaveAttribute("open", "");
          await expect(reasoningImage).toBeVisible();
          await page.getByRole("button", { name: "Файлы", exact: true }).click();
          await page.getByRole("button", { name: "Рассуждения", exact: true }).click();
          await expect(page.locator(".result-work-step")).toHaveAttribute("open", "");
          await page.screenshot({ path: `${evidence}/${name}-${theme}-${width}-reasoning.png` });
          assert(
            await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
          );
        }
      }
      await page.setViewportSize({ width: 320, height: 568 });
      await page.goto(`${origin}?gpt`);
      await page.evaluate(() => {
        document.documentElement.dataset.theme = "crt-green";
        document.documentElement.dataset.caseColor = "red";
      });
      await page.getByRole("button", { name: "Найти файл в результатах" }).click();
      const search = page.getByRole("dialog", { name: "Поиск файлов в результатах" });
      await search.getByLabel("Тип результатов").selectOption("images");
      await search.getByRole("searchbox").fill("Органайзер");
      await expect(search.getByText("Пока нет совпадений")).toBeVisible();
      await expect(search.getByText("Ничего не найдено")).toHaveCount(0);
      await search.getByRole("button", { name: "Показать ещё" }).click();
      await expect(search.locator(".result-search-row")).toHaveCount(1);
      await search.getByRole("button", { name: "Выбрать несколько найденных файлов" }).click();
      const fileChoice = search.getByRole("checkbox", { name: "Выбрать Органайзер.png" });
      let release;
      const gate = new Promise((done) => {
        release = done;
      });
      await page.route(
        "**/results/image2",
        async (route) => {
          await gate;
          await route.fulfill({ json: items[0] }); // Another result must never be selected.
        },
        { times: 1 },
      );
      try {
        await fileChoice.check();
        await expect(fileChoice).toBeDisabled();
        await expect(fileChoice).toHaveAttribute("aria-busy", "true");
        await expect(search.getByText("Выбрано: 1")).toHaveCount(0);
      } finally {
        release();
      }
      await expect(fileChoice).not.toBeChecked();
      await expect(search.getByText("Получен другой результат. Обновите поиск.")).toBeVisible();
      await fileChoice.check();
      await expect(search.getByText("Выбрано: 1")).toBeVisible();
      await page.screenshot({ path: `${evidence}/${name}-search-selection.png` });
      await page.setViewportSize({ width: 844, height: 390 });
      const close = search.getByRole("button", { name: "Закрыть поиск результатов" });
      const select = search.getByRole("button", { name: "Выбрать несколько найденных файлов" });
      await expect
        .poll(async () => {
          const [first, last] = await Promise.all([select.boundingBox(), close.boundingBox()]);
          return Math.abs(first.y - last.y);
        })
        .toBeLessThan(2);
      assert((await search.locator(".result-search-list").boundingBox()).height >= 66);
      await close.click();
      await page.getByRole("button", { name: "Рассуждения", exact: true }).click();
      await page.locator(".result-reasoning-details > summary").click();
      await expect(page.getByText("Публичный шаг GPT", { exact: true })).toBeVisible();
      assert.deepEqual(failures, []);
      console.log(
        JSON.stringify({
          browser: name,
          themes: 4,
          widths: [390, 1024],
          download: true,
          source: true,
          nestedDisclosure: true,
          gpt: true,
          gallery: true,
          package: true,
          sharing: true,
        }),
      );
    } finally {
      await browser.close();
    }
  }
} finally {
  if (server) await new Promise((r) => server.close(r));
  await rm(dir, { recursive: true, force: true });
}
