import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { devices, expect, webkit } from "@playwright/test";
import { emptyResultCounts } from "../packages/shared/dist/index.js";
import { handoffFixture } from "./handoff-fixture.mjs";

// Synthetic WebKit geometry. The native keyboard, status bar and iPad multitasking
// windows are not exposed by Playwright. Exercise the production CSS and the
// visual viewport events independently of physical-device acceptance.
const out = ".local/qa-apple";
await mkdir(out, { recursive: true });
const origin = "http://127.0.0.1:18977";
const f = await handoffFixture(origin, undefined, {
  configure(config) {
    config.machines[0].name = "Mac mini";
    config.projects[0].name = "Путеводитель";
    config.machines.push({
      ...config.machines[0],
      type: "ssh-linux",
      id: "hub-host",
      name: "Сервер",
      codex: { enabled: true },
      ownerServer: true,
      remote: { provider: "vnc", host: "none", port: 5900, passwordSecret: "UNUSED_TEST" },
    });
    config.projects.push({
      id: "owner",
      name: "Рабочая папка",
      workingDirectory: "/tmp/Workspace",
      machineId: "hub-host",
      enabled: true,
    });
  },
});
const browser = await webkit.launch();
const errors = [];
try {
  f.sessions.externalActivity.refresh = async () => {};
  f.sessions.catalog.refresh = async () => {};
  f.sessions.catalog.syncThreads = async () => {};
  const id = f.thread.id;
  f.store.db
    .prepare("UPDATE threads SET title=?,origin='web' WHERE id=?")
    .run("Карта на выходные", id);
  for (const title of ["Места для прогулок", "Поезда и автобусы"])
    f.store.createThread("project", randomUUID(), title);
  f.store.createThread("owner", randomUUID(), "Архив фотографий");
  f.store.append(
    id,
    "user.message",
    { id: "user", text: "Сколько осталось пешком от станции?" },
    "answer",
  );
  f.store.append(
    id,
    "assistant.completed",
    {
      id: "reply",
      phase: "final_answer",
      text: "До парка **12 минут пешком**. У входа справа есть питьевой фонтанчик.\n\n[Открыть карту](https://example.com/map)",
    },
    "answer",
  );
  await f.app.listen({ host: "127.0.0.1", port: 18977 });
  for (const tablet of [false, true]) {
    f.store.setPreferences({
      projectId: "project",
      threadId: id,
      machineClients: { pc: "web", "hub-host": "web" },
      theme: "crt-green",
      view: "chat",
    });
    const profile = tablet ? devices["iPad Pro 11"] : devices["iPhone 16 Pro Max"];
    const screen = tablet ? { width: 1032, height: 1376 } : profile.screen;
    const context = await browser.newContext({
      ...profile,
      screen,
      viewport: screen,
      reducedMotion: "reduce",
      serviceWorkers: "block",
    });
    const [name, value] = f.headers.cookie.split("=");
    await context.addCookies([{ name, value, url: origin, httpOnly: true }]);
    const page = await context.newPage();
    page.setDefaultTimeout(23000);
    page.on("pageerror", (e) => errors.push(e.message));
    const shot = (tag) => {
      if (tag.startsWith("ipad-129") || tag.startsWith("iphone-browser")) return;
      return page.screenshot({ path: out + "/" + tag + ".png", scale: "css" });
    };
    const button = (name) =>
      page.getByRole("button", { name, exact: true }).filter({ visible: true }).first();
    const editor = page.getByRole("textbox", { name: "Сообщение Codex", exact: true });
    const device = page
      .getByRole("switch", { name: "Работать на сервере", exact: true })
      .filter({ visible: true });
    // Set the CSS env() fallback at the browser boundary, including lazy chunks.
    await page.route(/\.css(?:\?.*)?$/, async (route) => {
      const response = await route.fetch();
      const css = (await response.text()).replace(
        /env\(safe-area-inset-(top|bottom|left|right)(?:,\s*0px)?\)/g,
        "var(--test-$1, 0px)",
      );
      await route.fulfill({ response, body: css, contentType: "text/css" });
    });
    await page.route(/\/api\/threads\/[^/]+\/context$/, (route) =>
      route.fulfill({
        json: { usage: { input: 78440, capacity: 258400, output: 101, cached: 71003 } },
      }),
    );
    // A large result count must fit beside the label even on a narrow phone.
    await page.route(`**/api/threads/${id}/results?*`, (route) =>
      route.fulfill({
        json: {
          items: [],
          counts: { ...emptyResultCounts(), links: 4096, all: 4096 },
          nextBefore: null,
          sourceRevision: 0,
        },
      }),
    );
    const settle = async (height) => {
      await expect
        .poll(
          () =>
            page.evaluate(() => ({
              viewport: visualViewport.height,
              workspace: Number.parseFloat(
                document.documentElement.style.getPropertyValue("--app-height"),
              ),
            })),
          { timeout: 23000 },
        )
        .toEqual({ viewport: height, workspace: height });
      await page.evaluate(
        () =>
          new Promise((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
          ),
      );
    };
    const keyboard = async (height) => {
      await page.evaluate((height) => {
        const vv = window.visualViewport;
        if (height) Object.defineProperty(vv, "height", { configurable: true, get: () => height });
        else delete vv.height;
        vv.dispatchEvent(new Event("resize"));
      }, height);
      await settle(height || page.viewportSize().height);
      await expect(page.locator("html")).toHaveAttribute("data-keyboard", String(!!height));
    };
    const edges = async (target, tag) => {
      await expect(target).toBeVisible();
      await expect
        .poll(
          () =>
            target.evaluate((el) => {
              const r = el.getBoundingClientRect();
              const vv = visualViewport;
              const style = getComputedStyle(document.documentElement);
              const safe = (k) => parseFloat(style.getPropertyValue("--test-" + k)) || 0;
              const x = r.left + r.width / 2,
                y = r.top + r.height / 2;
              const hit = document.elementFromPoint(x, y);
              const values = [
                r.left - safe("left"),
                r.top - safe("top"),
                innerWidth - r.right - safe("right"),
                vv.height -
                  r.bottom -
                  (document.documentElement.dataset.keyboard === "true" ? 0 : safe("bottom")),
              ];
              return Math.min(...values) >= -1 && hit && el.contains(hit)
                ? null
                : { values, box: r.toJSON(), hit: hit?.className };
            }),
          { message: tag },
        )
        .toBeNull();
    };
    const checkTabs = async (tag, bottom, side) => {
      const tabs = page.locator(".mobile-tabs > button:visible");
      await expect(tabs).toHaveCount(2);
      const boxes = await tabs.evaluateAll((buttons) =>
        buttons.map((button) => {
          const r = button.getBoundingClientRect();
          const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
          const content = [...button.children].map((el) => el.getBoundingClientRect().bottom);
          return {
            height: r.height,
            hittable: button.contains(hit),
            sideGap: Math.min(r.left, innerWidth - r.right),
            gap: visualViewport.height - r.bottom,
            contentGap: visualViewport.height - Math.max(...content),
          };
        }),
      );
      console.log(tag, "tabs", JSON.stringify(boxes));
      for (const box of boxes) {
        const detail = JSON.stringify({ tag, box });
        assert(box.height >= 44 && box.hittable && box.sideGap >= side - 1, detail);
        // Only the blank part of a button may overlap the home gesture area.
        assert(box.contentGap >= bottom - 1 && box.gap >= 4, detail);
        assert(box.gap <= Math.max(12, bottom / 2 + 6), detail);
      }
    };
    const cases = tablet
      ? [
          ["ipad-13", 1032, 1376, 24, 20, 0, 908],
          ["ipad-13-wide", 1376, 1032, 24, 20, 0, 600],
          ["ipad-half", 678, 1032, 24, 20, 0, 613],
          ["ipad-narrow", 507, 1024, 24, 20, 0, 612],
          ["ipad-129", 1024, 1366, 24, 20, 0, 895],
          ["ipad-129-wide", 1366, 1024, 24, 20, 0, 605],
        ]
      : [
          ["iphone", 440, 956, 62, 34, 0, 556],
          ["iphone-wide", 956, 440, 0, 21, 62, 198],
          ["iphone-browser", 440, 763, 0, 0, 0, 418],
          ["iphone-browser-wide", 838, 390, 0, 0, 0, 184],
        ];
    try {
      await page.goto(origin);
      await expect(editor).toBeVisible({ timeout: 16000 });
      await expect(page.locator('[data-message="reply"]')).toBeVisible();
      await page.evaluate(async () => {
        await document.fonts.ready;
        Object.assign(document.documentElement.dataset, {
          theme: "crt-green",
          themeVariant: "green",
          caseColor: "purple",
        });
      });
      const draft = "Добавь остановку у парка";
      await editor.fill(draft);
      await editor.blur();
      for (const [tag, width, height, top, bottom, side, visible] of cases) {
        console.log("Checking", tag);
        await page.setViewportSize({ width, height });
        await page.evaluate(
          ([top, bottom, side]) => {
            for (const [k, n] of Object.entries({ top, bottom, left: side, right: side }))
              document.documentElement.style.setProperty("--test-" + k, n + "px");
          },
          [top, bottom, side],
        );
        await settle(height);
        await expect(editor).toHaveValue(draft);
        if (width < 1100) await expect(page.locator(".mobile-tabs .tab-count")).toHaveText("4096");
        await shot(tag + "-chat");
        await edges(editor, tag + " editor");
        await edges(button("Отправить сообщение"), tag + " send");
        const compact = width < 1100;
        if (compact) {
          await edges(button("Открыть проекты"), tag + " header");
          await checkTabs(tag, bottom, side);
          if (tag === "iphone" || tag === "ipad-13") {
            const tabs = page.locator(".mobile-tabs > button:visible");
            await tabs.last().tap();
            await expect(tabs.last()).toHaveAttribute("aria-current", "page");
            await checkTabs(tag + " results", bottom, side);
            await tabs.first().tap();
            await expect(editor).toHaveValue(draft);
          }
          await button("Открыть проекты").tap();
          await edges(button("Закрыть проекты"), tag + " close");
        }
        await expect(device).not.toBeChecked();
        await shot(tag + "-nav");
        if (width > height && compact) {
          const list = await page.locator(".project-sheet[open] .nav-scroll").boundingBox();
          assert(list.height >= 138, JSON.stringify({ tag, list }));
        }
        await edges(device, tag + " switch");
        await edges(button("Настройки"), tag + " settings");
        await edges(button("Открыть устройства"), tag + " devices");
        await device.tap();
        await expect(device).toBeChecked();
        await expect(page.locator('[data-project-id="owner"]:visible').first()).toBeVisible();
        await expect(page.locator(".header-project[data-server] svg")).toBeVisible();
        await shot(tag + "-server");
        if (tag === "iphone" || tag === "ipad-13") {
          await button("Закрыть проекты").tap();
          await expect(button("Обзор текущего проекта")).toHaveAccessibleDescription("На сервере");
          await shot(tag + "-server-chat");
          await button("Открыть проекты").tap();
        }
        await device.tap();
        await expect(device).not.toBeChecked();
        await expect(page.locator(".header-project[data-server]")).toHaveCount(0);
        if (compact) await button("Закрыть проекты").tap();
        await expect(editor).toHaveValue(draft);
        await editor.tap();
        await keyboard(visible);
        await shot(tag + "-typing");
        await edges(editor, tag + " keyboard");
        await edges(button("Отправить сообщение"), tag + " keyboard send");
        await editor.blur();
        await keyboard(0);
        await expect(editor).toHaveValue(draft);
        assert(
          await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
          tag,
        );
      }
    } catch (e) {
      await shot("failure");
      throw e;
    } finally {
      await context.close();
    }
  }
  assert.deepEqual(errors, []);
  assert(!f.calls.some((c) => ["thread/resume", "turn/start", "thread/start"].includes(c.method)));
  console.log(
    "WebKit iPhone 16 Pro Max, iPad 12.9/13 and split views, simulated keyboard, safe insets, device switch and drafts passed",
  );
} finally {
  await browser.close();
  await f.close();
}
