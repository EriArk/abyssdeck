import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { chromium, expect, webkit } from "@playwright/test";
import react from "../apps/web/node_modules/@vitejs/plugin-react/dist/index.js";
import { build } from "../apps/web/node_modules/vite/dist/node/index.js";
import { scaleStyles } from "../apps/web/scaleStyles.ts";

// One in-memory entry. No Hub, external requests, profile, app build or dist writes.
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
    minify: false,
    cssCodeSplit: false,
    target: "es2022",
    rolldownOptions: {
      input: resolve("tests/file-viewer-layout.fixture.tsx"),
      // The fixture uses the text reader and Markdown editor only.
      external: [
        /^\.\/(monacoEngine|ModelFilePreview|DxfFilePreview|PdfFilePreview|DocxFilePreview|FileLaunchPanel)$/,
      ],
    },
  },
});
const assets = new Map(output.map((file) => [`/${file.fileName}`, file]));
const js = output.find((file) => file.isEntry).fileName;
const css = output.find((file) => file.fileName.endsWith(".css")).fileName;
const origin = "https://file-viewer.test";
const layouts = [
  ["crt-green", "green", "graphite", 320, 568],
  ["crt-green", "dark", "white", 390, 844],
  ["crt-green", "light", "red", 568, 320],
  ["organizer", "light", "mint", 360, 640],
  ["organizer", "dark", "red", 768, 1024],
  ["hitech-2000s", "dark", "yellow", 844, 390],
  ["hitech-2000s", "light", "blue", 1366, 1024],
  ["classic-dark", "light", "pink", 1024, 768],
  ["classic-dark", "dark", "purple", 320, 568, 1.4],
];

for (const [engine, type] of Object.entries({ chromium, webkit })) {
  if (process.env.BROWSER && process.env.BROWSER !== engine) continue;
  const browser = await type.launch();
  try {
    const page = await browser.newPage({ hasTouch: true, reducedMotion: "reduce" });
    const errors = [];
    let hold = false,
      held;
    page.on("pageerror", (error) => errors.push(error.message));
    await page.route("**/*", async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin !== origin || request.method() !== "GET") {
        errors.push(`${request.method()} ${url.pathname}`);
        return route.abort();
      }
      const path = url.pathname;
      if (path === "/")
        return route.fulfill({
          contentType: "text/html",
          body: `<!doctype html><html lang="ru" data-theme="organizer"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/${css}"><div id="root"></div><script type="module" src="/${js}"></script></html>`,
        });
      const file = assets.get(path);
      if (file)
        return route.fulfill({
          body: file.code ?? file.source,
          contentType: path.endsWith(".css") ? "text/css" : "application/javascript",
        });
      if (/^\/fonts\/[\w.-]+\.woff2$/.test(path))
        return route.fulfill({
          contentType: "font/woff2",
          body: await readFile(`apps/web/public${path}`),
        });
      if (path === "/api/speech/status") return route.fulfill({ json: { available: false } });
      if (path.startsWith("/api/artifacts/viewer-")) {
        if (hold) {
          held = route;
          hold = false;
          return;
        }
        return route.fulfill({ contentType: "text/markdown", body: `# План выставки\n\n${path}` });
      }
      errors.push(path);
      return route.abort();
    });
    await page.addInitScript(() => {
      sessionStorage.setItem("codex-workspace-identity", "11111111-1111-4111-8111-111111111111");
    });
    await page.goto(origin);
    const viewer = page.getByRole("dialog", { name: "Просмотр файла", exact: true });
    const key = (name) => viewer.getByRole("button", { name, exact: true });
    const properties = key("Свойства файла");
    const shot = async (name) => {
      if (process.env.VIEWER_OUTPUT)
        await page.screenshot({ path: `${process.env.VIEWER_OUTPUT}/${engine}-${name}.png` });
    };
    await page.getByLabel("Черновик").fill("Продолжить здесь");
    await page.getByRole("button", { name: "Открыть", exact: true }).click();
    await expect(viewer.locator(".reader-scroll article")).toContainText("viewer-127");
    for (const [theme, variant, color, width, height, scale = 1] of layouts) {
      await page.setViewportSize({ width, height });
      await page.evaluate(
        async ([theme, variant, color, scale]) => {
          const root = document.documentElement;
          Object.assign(root.dataset, {
            theme,
            themeVariant: variant,
            caseColor: color,
            uiScale: scale === 1 ? "default" : "custom",
          });
          root.style.setProperty("--user-ui-scale", String(Math.min(scale, 1.2)));
          root.style.setProperty("--user-text-scale", String(scale));
          root.style.setProperty("--safe-left", innerWidth === 844 ? "44px" : "0px");
          root.style.setProperty("--safe-right", innerWidth === 844 ? "44px" : "0px");
          await new Promise(requestAnimationFrame);
          await document.fonts.ready;
          await new Promise(requestAnimationFrame);
        },
        [theme, variant, color, scale],
      );
      const label = `${theme}-${variant}-${width}`;
      await shot(label);
      const problems = await viewer.evaluate((dialog) => {
        const issues = [];
        const bounds = dialog.getBoundingClientRect();
        const body = dialog.querySelector(".file-viewer-body").getBoundingClientRect();
        if (
          bounds.top < -1 ||
          bounds.bottom > innerHeight + 1 ||
          body.height < 120 ||
          bounds.width < Math.min(1100, innerWidth - 40) ||
          bounds.height < Math.min(790, innerHeight - 40) ||
          Math.abs(bounds.left - (innerWidth - bounds.right)) > 2
        )
          issues.push(["bounds", bounds.toJSON(), body.toJSON()]);
        const reading = dialog.querySelector(".reader-scroll").getBoundingClientRect();
        if (Math.min(body.bottom, reading.bottom) - Math.max(body.top, reading.top) < 80)
          issues.push(["visible book", reading.toJSON(), body.toJSON()]);
        const controls = dialog.querySelectorAll(
          "header button, .file-workspace-rail :is(button,a)",
        );
        for (const el of controls) {
          if (!el.getClientRects().length) continue;
          const r = el.getBoundingClientRect();
          if (
            r.width < 43.9 ||
            r.height < 43.9 ||
            r.left < bounds.left ||
            r.right > bounds.right + 1 ||
            r.bottom > body.top + 1 ||
            !el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))
          )
            issues.push([el.getAttribute("aria-label") || el.textContent, r.toJSON()]);
        }
        for (const el of dialog.querySelectorAll(
          ".file-viewer-heading,.file-workspace-rail,.file-viewer-actions,.file-viewer-navigation",
        ))
          if (el.scrollWidth > el.clientWidth + 1)
            issues.push([el.className, el.scrollWidth, el.clientWidth]);
        return issues;
      });
      assert.deepEqual(problems, [], label);
      await properties.click();
      const panel = viewer.getByLabel("Свойства", { exact: true });
      await expect(panel).toContainText("12_декабря.md");
      assert(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
      if (width === 320 || width === 1366) await shot(`${label}-properties`);
      await key("Скрыть свойства").click();
      await expect(properties).toBeFocused();
    }

    await page.setViewportSize({ width: 390, height: 844 });
    await page.evaluate(() => {
      const root = document.documentElement;
      root.dataset.uiScale = "default";
      root.style.setProperty("--user-ui-scale", "1");
      root.style.setProperty("--user-text-scale", "1");
      Object.defineProperty(visualViewport, "height", { configurable: true, get: () => 390 });
      Object.defineProperty(visualViewport, "offsetTop", { configurable: true, get: () => 70 });
      visualViewport.dispatchEvent(new Event("resize"));
    });
    await expect(page.locator("html")).toHaveAttribute("data-keyboard", "true");
    const box = await viewer.boundingBox();
    assert(box.y >= 70 && box.y + box.height <= 460, JSON.stringify(box));
    await shot("keyboard");
    // Identical names and distinct URLs. The first edit must not pin or replace the second.
    const edit = key("Редактировать");
    hold = true;
    await edit.click();
    await expect.poll(() => !!held).toBe(true);
    await expect(edit).toHaveAttribute("aria-busy", "true");
    await properties.click();
    await key("Следующий файл").click();
    await expect(viewer.locator(".reader-scroll article")).toContainText("viewer-128");
    await key("Скрыть свойства").click();
    await expect(edit).toBeEnabled();
    await edit.click();
    await held.fulfill({ status: 404 });
    await expect(viewer.locator(".cm-content")).toContainText("viewer-128");
    await expect(viewer.locator(".file-viewer-actions [role=alert]")).toHaveCount(0);
    await shot("editor");
    assert(
      await viewer.locator(".file-editor-host").evaluate((el) => {
        const body = el.closest(".file-viewer-body").getBoundingClientRect();
        return body.bottom - el.getBoundingClientRect().top >= 48;
      }),
      "Editor text is visible above the keyboard",
    );
    await viewer.locator(".cm-content").fill("Записать в черновик");
    await properties.click();
    await key("Закрыть просмотр").click();
    await expect(key("Продолжить редактирование")).toBeVisible();
    await expect(properties).toHaveAttribute("aria-expanded", "false");
    await key("Продолжить редактирование").click();
    await expect(viewer.locator(".cm-content")).toContainText("Записать в черновик");
    await key("Закрыть редактор").click();
    await key("Закрыть с черновиком").click();
    await expect(edit).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(viewer).toHaveCount(0);
    await expect(page.getByLabel("Черновик")).toHaveValue("Продолжить здесь");
    await page.getByRole("button", { name: "Открыть архив" }).click();
    await page.getByRole("button", { name: "Вложенный файл" }).click();
    const dialogs = page.locator(".file-viewer-dialog[open]");
    await expect(dialogs).toHaveCount(2);
    const child = dialogs.last();
    await expect(child.locator(".file-viewer-title small")).not.toContainText("README");
    const download = child.locator(".file-action-label").filter({ hasText: "Скачать" });
    await expect(download).toBeVisible();
    assert((await download.boundingBox()).width > 30);
    await page.keyboard.press("Escape");
    await expect(dialogs).toHaveCount(1);
    await expect(key("Вложенный файл")).toBeVisible();
    await key("Закрыть просмотр").click();
    assert.deepEqual(errors, []);
    console.log(engine, "viewer layout, properties, keyboard, gallery editor and Download passed");
  } finally {
    await browser.close();
  }
}
