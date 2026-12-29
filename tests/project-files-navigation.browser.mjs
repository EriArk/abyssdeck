import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect as baseExpect, chromium, webkit } from "@playwright/test";
import { handoffFixture } from "./handoff-fixture.mjs";

const out = ".local/qa-project-files-navigation";
const expect = baseExpect.configure({ timeout: 30000 });
const port = 24871;
const origin = `http://127.0.0.1:${port}`;
const projectName = "Студия · Городская библиотека с длинным названием проекта";
const nested = "Документы/Материалы для обсуждения/Иллюстрации и подписи";
const longName = "Описание иллюстраций к выставке «Северные города» — окончательная версия.md";
const layouts = [
  ["crt-green", "green", 1366, 1024],
  ["organizer", "light", 390, 844],
  ["organizer", "dark", 768, 1024],
  ["crt-green", "light", 320, 568],
  ["crt-green", "dark", 1024, 768],
  ["hitech-2000s", "light", 844, 390],
  ["hitech-2000s", "dark", 360, 640],
  ["classic-dark", "light", 680, 320],
  ["classic-dark", "dark", 1280, 800],
  ["organizer", "light", 568, 320],
];

await mkdir(out, { recursive: true });
for (const [engine, type] of Object.entries({ chromium, webkit })) {
  if (process.env.BROWSER && engine !== process.env.BROWSER) continue;
  const f = await handoffFixture(origin);
  const root = join(f.sessions.config.hub.resultsPath, "files");
  f.sessions.config.machines[0].type = "local-linux";
  Object.assign(f.sessions.config.projects[0], { name: projectName, workingDirectory: root });
  f.store.setPreferences({
    projectId: "project",
    threadId: f.thread.id,
    theme: "organizer",
    view: "chat",
    machineClients: { pc: "web" },
  });
  const browser = await type.launch();
  try {
    await mkdir(join(root, nested), { recursive: true });
    await mkdir(join(root, "Архив"));
    for (let n = 1; n <= 104; n++)
      await writeFile(join(root, "Архив", `Выпуск ${String(n).padStart(3, "0")}.md`), "", {
        flag: "wx",
      });
    for (const file of [
      "README.md",
      "Программа.pdf",
      "План встреч.txt",
      longName,
      `${nested}/${longName}`,
    ])
      await writeFile(join(root, file), "# Наброски\n\nПервая глава.\n", { flag: "wx" });
    const context = await browser.newContext({
      viewport: { width: 1366, height: 1024 },
      serviceWorkers: "block",
      reducedMotion: "reduce",
      hasTouch: true,
    });
    await f.app.listen({ host: "127.0.0.1", port });
    const [name, value] = f.headers.cookie.split("=");
    await context.addCookies([{ name, value, url: origin }]);
    const page = await context.newPage(),
      errors = [],
      reads = [],
      writes = [];
    page.setDefaultTimeout(30000);
    page.on("pageerror", (e) => errors.push(e.message));
    await page.route("**/*", async (route) => {
      const req = route.request(),
        url = new URL(req.url());
      if (url.origin !== origin) return route.abort();
      if (url.pathname === "/api/projects/project/files")
        reads.push(Object.fromEntries(url.searchParams));
      if (
        url.pathname.startsWith("/api/projects/project/file") &&
        req.method() !== "GET" &&
        !url.pathname.endsWith("/access")
      ) {
        writes.push(url.pathname);
        return route.abort();
      }
      return route.continue();
    });
    const files = page.getByRole("dialog", { name: "Файлы проекта", exact: true });
    const action = page.getByRole("dialog", { name: "Действия с файлами", exact: true });
    const button = (name, scope = files) => scope.getByRole("button", { name, exact: true });
    const search = files.getByRole("searchbox", { name: "Найти в папке" });
    const rows = files.locator(".file-browser-entry");
    const row = (path) => files.locator(`[data-file-path="${path}"] .file-browser-entry`);
    const summary = files.locator(".project-file-summary");
    const address = files.getByLabel("Путь в проекте");
    const field = action.getByLabel("Имя файла или папки");
    const bounds = async (scope) => {
      const rect = await scope.boundingBox();
      const { width, height } = page.viewportSize();
      assert.ok(
        rect &&
          rect.x >= -1 &&
          rect.y >= -1 &&
          rect.x + rect.width <= width + 1 &&
          rect.y + rect.height <= height + 1,
        JSON.stringify({ rect, width, height }),
      );
      return rect;
    };
    const theme = async (id, variant) => {
      await page.evaluate(
        ([id, variant]) => {
          const html = document.documentElement;
          html.dataset.theme = id;
          html.dataset.themeVariant = variant;
          html.style.colorScheme = variant === "light" ? "light" : "dark";
          html.dataset.caseColor = variant === "light" ? "graphite" : "silver";
        },
        [id, variant],
      );
    };
    const shot = async (suffix) =>
      page.screenshot({
        path: `${out}/${engine}-${suffix}.png`,
        animations: "disabled",
        timeout: 90000,
      });
    await page.goto(origin);
    const composer = page.getByLabel("Сообщение Codex", { exact: true });
    await composer.fill("Черновик сообщения");
    await button("Файлы проекта", page).click();
    await expect(rows).toHaveCount(6);
    await shot("start");
    await button("Разблокировать файлы").click();
    await expect(button("Новая папка")).toBeVisible();
    for (const [id, variant, width, height] of layouts) {
      await page.setViewportSize({ width, height });
      await theme(id, variant);
      // The window can keep its narrow dimensions when the viewport grows.
      // Test the actual first-open desktop window, then the resized one.
      await page.evaluate(
        () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
      );
      if (engine === "chromium" || [1366, 768, 320, 568].includes(width))
        await shot(`${width}-files`);
      await bounds(files);
      await bounds(button("Закрыть файлы"));
      await bounds(button("Ввести путь"));
      const fieldRect = await bounds(search);
      assert.ok(
        fieldRect.width >= 105 && fieldRect.height >= 44,
        JSON.stringify({ width, fieldRect }),
      );
      const scroll = await bounds(files.locator(".file-browser-scroll"));
      assert.ok(scroll.height >= 55, JSON.stringify({ width, scroll }));
      const overflow = await files
        .locator(
          ".file-browser-scroll, .file-browser, .file-browser-navigation, .file-browser-tools",
        )
        .evaluateAll((nodes) =>
          nodes.filter((el) => el.scrollWidth > el.clientWidth + 1).map((el) => el.className),
        );
      assert.deepEqual(overflow, [], `${width}: list overflow`);
      const first = await bounds(rows.first());
      const hit = await page.evaluate(
        ({ x, y }) => !!document.elementFromPoint(x + 25, y + 25)?.closest(".file-browser-entry"),
        first,
      );
      assert.ok(hit, `${width}: row hidden under another panel`);
      const menu = await bounds(button("Действия: Архив"));
      assert.ok(menu.width >= 44 && menu.height >= 44);
      const travel = await bounds(button("Расположения"));
      const path = await bounds(files.locator(".file-browser-address"));
      assert.ok(travel.x + travel.width <= path.x || travel.y + travel.height <= path.y);
    }
    await page.setViewportSize({ width: 320, height: 568 });
    await theme("crt-green", "green");
    await button(`Действия: ${longName}`).click();
    await expect(button("Переименовать", action)).toBeVisible();
    await shot("actions");
    const labelLines = await button("Переименовать", action).evaluate((button) => {
      const label = document.createRange();
      label.selectNodeContents(button.lastChild);
      return label.getClientRects().length;
    });
    assert.equal(labelLines, 1);
    const rect = await bounds(action);
    assert.ok(
      Math.abs(rect.x * 2 + rect.width - 320) < 2 && rect.height < 520,
      JSON.stringify(rect),
    );
    await button("Переименовать", action).click();
    await expect(field).toBeFocused();
    assert.equal(
      await field.evaluate((el) => el.value.slice(el.selectionStart, el.selectionEnd)),
      longName.slice(0, -3),
    );
    await page.setViewportSize({ width: 320, height: 340 });
    await page.waitForFunction(
      () =>
        Number.parseFloat(document.documentElement.style.getPropertyValue("--app-height")) <= 340,
    );
    await bounds(action);
    await bounds(field);
    await shot("rename");
    await bounds(button("Закрыть действия с файлом", action));
    await field.fill("Отчёт/итог.md");
    await expect(button("Переименовать", action)).toBeDisabled();
    await expect(page.locator(".project-file-manager .file-browser-search input")).toHaveValue("");
    await button("Отмена", action).click();
    await expect(button("Вырезать", action)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(action).toHaveCount(0);
    await page.setViewportSize({ width: 390, height: 844 });
    await button("Новая папка").click();
    await expect(field).toBeFocused();
    await expect(action).toContainText("Корень проекта");
    await field.fill("Только черновик");
    await page.keyboard.press("Escape");
    await expect(files).toBeVisible();
    // A matching filename in a different working copy grants no actions.
    await page.route(
      "**/api/projects/project/file-tools?op=stat&*",
      (route) =>
        route.fulfill({
          json: { checkout: "different", path: "README.md", kind: "file", size: 0 },
        }),
      { times: 1 },
    );
    await button("Действия: README.md").click();
    await expect(action.getByRole("alert")).toContainText("Рабочая копия изменилась");
    await expect(button("Копировать", action)).toHaveCount(0);
    await button("Закрыть действия с файлом", action).click();
    await theme("organizer", "light");
    await files.focus();
    await page.keyboard.press("/");
    await expect(search).toBeFocused();
    await search.fill("ю".repeat(121));
    await search.press("Enter");
    await expect(summary).toContainText("До 120 символов");
    await search.fill("Нет такого");
    await expect(files).toContainText("Совпадений в этой папке нет");
    await expect(summary).toContainText("Найдено · 0");
    await button("Очистить поиск").click();
    await expect(search).toHaveValue("");
    await expect(rows).toHaveCount(6);
    await search.fill("опис");
    await search.press("Enter");
    await expect(summary).toContainText("Найдено · 1");
    await expect(row(longName)).toBeVisible();
    await search.press("ArrowDown");
    await expect(row(longName)).toBeFocused();
    await page.keyboard.press("Shift+F10");
    await expect(button("Копировать", action)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(row(longName)).toBeFocused();
    await page.keyboard.press("ControlOrMeta+f");
    await expect(search).toBeFocused();
    await search.press("Escape");
    await expect(rows).toHaveCount(6);
    await search.press("ArrowDown");
    await expect(row("Архив")).toBeFocused();
    await page.keyboard.press("End");
    await expect(rows.last()).toBeFocused();
    await page.keyboard.press("Home");
    await page.keyboard.press("ArrowDown");
    await expect(row("Документы")).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(rows.first()).toBeFocused();
    await expect(rows.first()).toContainText("Материалы для обсуждения");
    await page.keyboard.press("Alt+ArrowUp");
    await expect(row("Документы")).toBeFocused();
    await page.keyboard.press("Alt+ArrowLeft");
    await expect(rows.first()).toContainText("Материалы для обсуждения");
    await expect(rows.first()).toBeFocused();
    await expect(button("Вперёд по папкам")).toBeEnabled();
    await page.keyboard.press("Alt+ArrowRight");
    await expect(row("Документы")).toBeFocused();
    await button("Ввести путь").click();
    await expect(address).toBeFocused();
    await address.fill("Отменить");
    await address.press("Escape");
    await expect(button("Ввести путь")).toBeFocused();
    await button("Ввести путь").click();
    await expect(address).toBeFocused();
    await address.fill(nested);
    await address.press("Enter");
    await expect(row(`${nested}/${longName}`)).toBeVisible();
    await button(`Действия: ${longName}`).click();
    await expect(button("Копировать", action)).toBeVisible();
    await expect(action.locator(".project-file-location")).toContainText(nested);
    await shot("nested-actions");
    await button("Закрыть действия с файлом", action).click();
    await row(`${nested}/${longName}`).click();
    await expect(files.locator(".readable-file")).toContainText("Первая глава");
    await shot("preview");
    await button("Закрыть файл").click();
    await expect(row(`${nested}/${longName}`)).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(button("Закрыть файл")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(row(`${nested}/${longName}`)).toBeFocused();
    await button("Назад по папкам").click();
    await expect(rows).toHaveCount(6);
    await button("Значки файлов").click();
    await rows.first().focus();
    await page.keyboard.press("ArrowRight");
    await expect(rows.nth(1)).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(rows.nth(3)).toBeFocused();
    await shot("icons");
    await button("Список файлов").click();
    await button("Выбрать несколько").click();
    await row("README.md").focus();
    await page.keyboard.press("Space");
    const checked = files.getByLabel("Выбрать: README.md", { exact: true });
    await expect(checked).toBeChecked();
    await shot("selection");
    await row("Архив").click();
    await expect(rows).toHaveCount(100);
    await expect(summary).toContainText("1–100 из 104");
    await button("Ещё файлы").click();
    await expect(summary).toContainText("101–104 из 104");
    await expect(rows).toHaveCount(4);
    await search.fill("Выпуск 00");
    await search.press("Enter");
    await expect(rows).toHaveCount(9);
    await search.fill("");
    await expect(rows).toHaveCount(100);
    assert.ok(
      reads.some((r) => r.path === "Архив" && r.offset === "0" && r.search === "Выпуск 00"),
    );
    await button("Папка выше").click();
    await expect(checked).toBeChecked();
    await button("Готово").click();
    // Preparing the in-memory clipboard is read-only. Never start a transfer.
    await button("Действия: README.md").click();
    await button("Копировать", action).click();
    await expect(button("Вставить сюда · 1")).toBeVisible();
    await row("Документы").click();
    await expect(rows.first()).toContainText("Материалы для обсуждения");
    await button("Отменить копирование").click();
    await expect(button("Вставить сюда · 1")).toHaveCount(0);
    await button("Заблокировать файлы").click();
    await expect(button("Новый файл")).toHaveCount(0);
    assert.ok(reads.every((r) => r.search.length <= 120));
    await button("Закрыть файлы").click();
    await expect(composer).toHaveValue("Черновик сообщения");
    assert.deepEqual(writes, []);
    assert.deepEqual(errors, []);
    console.log(engine, "Project Files navigation passed");
  } finally {
    await browser.close();
    await f.close();
  }
}
