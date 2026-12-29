// node tests/remote-tools.browser.mjs [--smoke]
// Optional REMOTE_TOOLS_OUTPUT saves synthetic screenshots for visual review.
import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, expect, webkit } from "@playwright/test";
import { remoteCanvas } from "./remote-canvas.fixture.mjs";

const smoke = process.argv.includes("--smoke");
const output = process.env.REMOTE_TOOLS_OUTPUT;
if (output) await mkdir(output, { recursive: true });
const web = fileURLToPath(new URL("../apps/web/", import.meta.url));
const { build } = await import(createRequire(join(web, "package.json")).resolve("vite"));
const entry = join(web, "src/remote-tools-fixture.js");
// Bundle only the real dialog and its dependencies in memory, without App, Hub,
// .env, a listening server or a dist directory. Keep the main stylesheet order.
const main = await readFile(join(web, "src/main.tsx"), "utf8");
const styles = main.match(/^import "\.\/[^"]+\.css";/gm);
assert(styles?.length);
const bundle = await build({
  root: web,
  configFile: false,
  envFile: false,
  publicDir: false,
  logLevel: "error",
  define: { "process.env.NODE_ENV": '"production"' },
  build: {
    write: false,
    emptyOutDir: false,
    lib: { entry, formats: ["iife"], name: "RemoteFixture" },
  },
  plugins: [
    {
      name: "remote-tools-fixture",
      resolveId: (id) => (id === entry ? entry : null),
      load: (id) =>
        id !== entry
          ? null
          : `
      import { createElement } from "react";
      import { createRoot } from "react-dom/client";
      import { PcRemote } from "./PcRemote";
      import "./settings-sections.css";
      import "./personal-scale.css";
      ${styles.join("\n")}
      const root = createRoot(document.getElementById("root"));
      window.show = props => root.render(createElement(PcRemote, {
        ...props, onClose: () => root.render(null), onSnapshot: () => {}, onSettings: () => {}
      }));
    `,
    },
  ],
});
const assets = (Array.isArray(bundle) ? bundle : [bundle]).flatMap((result) => result.output);
const js = assets.find((asset) => asset.type === "chunk").code;
const css = assets.find((asset) => asset.fileName.endsWith(".css")).source;
const workspace = "11111111-2222-3333-4444-555555555555";
const station = `Рабочая станция — ${"Studio".repeat(10)}`;
const machines = [
  { id: "a", type: "ssh-linux" },
  { id: "b", type: "ssh-windows" },
  { id: "c", type: "ssh-linux" },
  { id: "local", type: "local-linux" },
];
const project = (id, machineId, machineName, extra = {}) => ({
  id,
  name: id,
  machineId,
  machineName,
  remoteAvailable: true,
  ...extra,
});
const projects = [
  project("other", "a", station),
  project("work", "a", station, { name: "Основной проект", ownerServer: true }),
  project("office", "b", "Офис"),
  project("archive", "c", "Архив", { serverArchived: true }),
  project("disabled", "c", "Отключён", { remoteAvailable: false }),
  project("local", "local", "Локальный"),
];
const props = { machines, projects, projectId: "work", threadId: "thread-1" };
const palettes = [
  ["crt-green", "green", "graphite"],
  ["organizer", "light", "green"],
  ["hitech-2000s", "dark", "yellow"],
  ["crt-green", "dark", "white"],
  ["crt-green", "light", "purple"],
  ["organizer", "dark", "orange"],
  ["hitech-2000s", "light", "turquoise"],
  ["classic-dark", "light", "blue"],
  ["classic-dark", "dark", "mint"],
];

for (const engine of smoke ? [chromium] : [chromium, webkit]) {
  const browser = await engine.launch();
  try {
    const context = await browser.newContext({
      viewport: { width: 320, height: 568 },
      hasTouch: true,
      reducedMotion: "reduce",
      serviceWorkers: "block",
    });
    const errors = [],
      snapshots = [];
    await remoteCanvas(context);
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    page.on("pageerror", (e) => errors.push(e.message));
    await page.route("**/*", (route) => {
      const url = new URL(route.request().url());
      if (url.href === "https://remote.invalid/")
        return route.fulfill({
          contentType: "text/html",
          body: '<!doctype html><html lang="ru"><meta charset="utf-8"><div id="root"></div></html>',
        });
      if (/^\/fonts\/[\w.-]+\.woff2$/.test(url.pathname))
        return route.fulfill({ path: join(web, "public", url.pathname) });
      if (url.pathname === "/api/threads/thread-1/screenshots") {
        snapshots.push(route.request().method());
        if (snapshots.length === 1)
          return route.fulfill({
            status: 409,
            json: { error: { message: `Снимок не сохранён. ${"ДлинноеСообщение".repeat(14)}` } },
          });
        return route.fulfill({ json: {} });
      }
      errors.push(url.pathname);
      return route.abort();
    });
    await page.routeWebSocket("**/*", (socket) => {
      errors.push("Unexpected socket");
      return socket.close();
    });
    await page.goto("https://remote.invalid/");
    await page.evaluate((identity) => {
      sessionStorage.setItem("codex-workspace-identity", identity);
      window.keys = [];
      window.reads = 0;
      Object.defineProperty(navigator, "clipboard", {
        value: {
          readText: async () => {
            window.reads++;
            return "Локальный текст\nВторая строка";
          },
        },
      });
      const client = window.Guacamole.Client.prototype;
      const connect = client.connect;
      client.sendKeyEvent = (down, key) => window.keys.push([down, key]);
      client.connect = function (data) {
        window.params = Object.fromEntries(new URLSearchParams(data));
        window.currentClient = this;
        connect.call(this, data);
        const ctx = this.canvas.getContext("2d");
        ctx.fillStyle = "#365361";
        ctx.fillRect(0, 0, 2560, 1440);
        ctx.fillStyle = "#ecf1f4";
        ctx.fillRect(100, 30, 2360, 1270);
      };
    }, workspace);
    await page.addStyleTag({ content: css });
    await page.addScriptTag({ content: js });
    const remote = page.getByRole("dialog", { name: "Remote ПК" });
    const button = (name) => remote.getByRole("button", { name, exact: true });
    const panel = remote.locator(".remote-control-panel");
    const ready = () =>
      expect(remote.getByRole("application")).toHaveAttribute("data-ready", "true");
    const shot = async (label) => {
      if (output) await page.screenshot({ path: join(output, `${engine.name()}-${label}.png`) });
    };
    const layout = async (width, height, palette, short = false) => {
      await page.setViewportSize({ width, height });
      await page.evaluate(
        async ({ palette: [theme, themeVariant, caseColor], short, width, height }) => {
          const root = document.documentElement;
          Object.assign(root.dataset, { theme, themeVariant, caseColor, keyboard: String(short) });
          const landscape = width > height;
          const side = landscape ? 44 : 0;
          root.style.setProperty("--safe-left", `${side}px`);
          root.style.setProperty("--safe-right", `${side}px`);
          root.style.setProperty("--safe-top", landscape ? "0px" : "44px");
          root.style.setProperty("--safe-bottom", landscape ? "21px" : "34px");
          root.style.setProperty("--app-top", short ? "18px" : "0px");
          root.style.setProperty("--app-height", `${short ? (landscape ? 168 : 308) : height}px`);
          await document.fonts.ready;
          await new Promise((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(resolve)),
          );
        },
        { palette, short, width, height },
      );
    };
    const checkControls = async () => {
      const problems = await remote.evaluate((dialog) => {
        const issues = [];
        const safe = dialog.querySelector(".remote-tools, .remote-welcome").getBoundingClientRect();
        for (const el of dialog.querySelectorAll(
          ".remote-card, .remote-panel-body, .remote-paste-content, .remote-dock, .remote-feedback, button, summary",
        )) {
          const r = el.getBoundingClientRect();
          if (!r.width || !r.height) {
            issues.push([el.className, "collapsed", getComputedStyle(el).display]);
            continue;
          }
          const name = el.getAttribute("aria-label") || el.className || el.textContent.trim();
          if (el.scrollWidth > el.clientWidth + 1) issues.push([name, "overflow"]);
          if (el.matches("button,summary") && (r.width < 43.9 || r.height < 43.9))
            issues.push([name, "target size", r.width, r.height]);
          if (el.closest(".remote-panel-body,.remote-paste-content")) continue;
          if (
            r.left < safe.left - 1 ||
            r.right > safe.right + 1 ||
            r.top < safe.top - 1 ||
            r.bottom > safe.bottom + 1
          )
            issues.push([name, "safe area"]);
          if (
            el.matches("button") &&
            !el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))
          )
            issues.push([name, "covered"]);
        }
        if (issues.length) {
          issues.push([
            innerWidth,
            innerHeight,
            document.documentElement.style.cssText,
            safe.toJSON(),
          ]);
          for (const el of dialog.querySelectorAll(
            ".remote-control-panel, .remote-dock, .remote-panel-body, .remote-mode-switch",
          )) {
            issues.push([
              el.className,
              getComputedStyle(el).display,
              el.getBoundingClientRect().toJSON(),
            ]);
          }
        }
        return issues;
      });
      assert.deepEqual(problems, []);
    };
    await layout(320, 568, palettes[0]);
    await page.evaluate((data) => window.show(data), props);
    await expect(remote.locator(".remote-host")).toHaveCount(2);
    await expect(button(station)).toContainText("Основной проект");
    assert.equal(await page.evaluate(() => window.remoteConnections), 0);
    await checkControls();
    await shot("picker");
    await button(station).click();
    await ready();
    assert.equal(
      await page.evaluate(() => new URL(window.remoteUrls[0]).pathname),
      "/api/projects/work/remote",
    );
    assert.deepEqual(await page.evaluate(() => window.params), {
      workspace,
      width: "2560",
      height: "1440",
    });
    await shot("portrait");
    await expect(remote.getByText("Подключено", { exact: true })).toBeVisible();
    await button("Открыть клавиатуру").click();
    await expect(remote.locator(".remote-keyboard-input")).toBeFocused();
    await button("Скрыть клавиатуру").click();
    await expect(remote.locator(".remote-keyboard-input")).not.toBeFocused();
    await button("Управление Remote").click();
    await button("Касание").click();
    await button("Трекпад").click();
    await button("Увеличить рабочий стол").click();
    await expect(button("Вписать рабочий стол")).toContainText("140%");
    await button("Вписать рабочий стол").click();
    await button("Ctrl").click();
    await button("Скрыть управление").click();
    await expect(remote.locator(".remote-held")).toHaveText("Ctrl");
    await button("Управление Remote").click();
    await button("Esc").click();
    assert.deepEqual(await page.evaluate(() => window.keys), [
      [1, 0xffe3],
      [1, 0xff1b],
      [0, 0xff1b],
      [0, 0xffe3],
    ]);
    await checkControls();
    await shot("controls");
    await panel.locator("summary").click();
    for (const [w, h] of smoke
      ? [[844, 390]]
      : [
          [568, 320],
          [844, 390],
          [768, 1024],
          [1366, 844],
        ]) {
      await layout(w, h, palettes[1]);
      await checkControls();
      await panel.locator(".remote-panel-body").evaluate((body) => {
        body.scrollTop = body.scrollHeight;
      });
      await checkControls();
      await shot(`help-${w}`);
    }
    await button("Скрыть управление").click();
    await layout(844, 390, palettes[2]);
    await shot("landscape");
    const canvas = await remote.locator("canvas").boundingBox();
    await page.mouse.click(canvas.x + canvas.width / 2, canvas.y + (canvas.height * 1290) / 1440);
    assert(Math.abs((await page.evaluate(() => window.remoteClick)).y - 1290) < 5);
    await button("Вставить текст").click();
    assert.equal(await page.evaluate(() => window.reads), 0);
    await button("Из буфера").click();
    await expect(panel.getByRole("textbox")).toHaveValue("Локальный текст\nВторая строка");
    for (const [w, h, short] of [
      [844, 390, true],
      [320, 568, true],
      [390, 844, false],
    ]) {
      await layout(w, h, palettes[2], short);
      if (!short) {
        await expect
          .poll(() => panel.getByRole("textbox").evaluate((field) => field.clientHeight))
          .toBeGreaterThan(76);
      }
      await shot(`paste-${w}`);
      await checkControls();
      await expect(panel.getByText("Enter может выполнить команду")).toBeInViewport();
      await expect(button("Вставить")).toBeInViewport({ ratio: 0.99 });
    }
    await expect(panel.getByRole("textbox")).toHaveValue("Локальный текст\nВторая строка");
    assert.equal(await page.evaluate(() => window.keys.length), 4);
    assert.equal(await page.evaluate(() => window.remoteConnections), 1);
    await panel.getByRole("textbox").fill("x".repeat(4096));
    await button("Вставить").click();
    await expect.poll(() => page.evaluate(() => window.keys.length)).toBeGreaterThan(4);
    await button("Остановить").click();
    const count = await page.evaluate(() => window.keys.length);
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    );
    assert(count < 8196);
    assert.equal(await page.evaluate(() => window.keys.length), count);
    await button("Управление Remote").click();
    if (!smoke) {
      for (const palette of palettes) {
        await layout(320, 568, palette);
        await checkControls();
        await shot(palette.join("-"));
      }
    }
    await button("Снимок").click();
    await expect(panel.getByRole("alert")).toContainText("Снимок не сохранён");
    await shot("snapshot-error");
    await checkControls();
    await button("Скрыть ошибку").click();
    await button("Снимок").click();
    await expect(remote.getByText("Снимок сохранён в результатах")).toBeVisible();
    assert.deepEqual(snapshots, ["POST", "POST"]);
    await page.evaluate((data) => window.show(data), {
      ...props,
      projects: [project("work", "b", "Офис"), project("other", "a", station)],
    });
    await expect(button("Офис")).toBeVisible();
    assert.equal(await page.evaluate(() => window.remoteConnections), 1);
    await button(station).click();
    await ready();
    await button("Управление Remote").click();
    await expect(button("Снимок")).toBeDisabled();
    await page.evaluate(() => window.currentClient.onerror({ code: 771, message: "Нет доступа" }));
    await expect(panel.getByRole("status")).toContainText("Нет доступа");
    await checkControls();
    assert.equal(await page.evaluate(() => window.remoteConnections), 2);
    await button("Подключиться снова").click();
    await ready();
    assert.equal(await page.evaluate(() => window.remoteConnections), 3);
    await button("Отключить").click();
    await expect(button("Подключиться")).toBeVisible();
    await button("Назад к чату").click();
    await expect(remote).toHaveCount(0);
    assert.equal(await page.evaluate(() => window.remoteDisconnections), 3);
    assert.deepEqual(errors, []);
    console.log(
      engine.name(),
      "Remote controls, scoped selection, rotation, paste and disconnect passed",
    );
  } finally {
    await browser.close();
  }
}
