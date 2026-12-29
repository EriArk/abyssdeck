import assert from "node:assert/strict";
import { chromium, devices, expect, webkit } from "@playwright/test";
import { handoffFixture } from "./handoff-fixture.mjs";
import { checkKeyboardViewport } from "./keyboard-viewport.mjs";

// Inject the visual viewport readings, never the app's CSS geometry or click targets.
const portrait = { width: 440, height: 956 };
const landscape = { width: 956, height: 440 };
const origin = "http://127.0.0.1:18929";
for (const engine of [webkit, chromium]) {
  if (process.env.BROWSER && engine.name() !== process.env.BROWSER) continue;
  const f = await handoffFixture(origin);
  const browser = await engine.launch();
  try {
    f.store.setPreferences({
      projectId: "project",
      threadId: f.thread.id,
      theme: "crt-green",
      view: "chat",
    });
    await f.app.listen({ host: "127.0.0.1", port: 18929 });
    const page = await browser.newPage({
      ...devices["iPhone 16 Pro Max"],
      viewport: portrait,
      screen: portrait,
      reducedMotion: "reduce",
      serviceWorkers: "block",
    });
    const [name, value] = f.headers.cookie.split("=");
    await page.context().addCookies([{ name, value, url: origin, httpOnly: true }]);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const chat = page.getByRole("textbox", { name: "Сообщение Codex" });
    const menu = page.getByRole("button", { name: "Открыть проекты", exact: true });
    const tabs = page.locator(".mobile-tabs > button:visible");
    const center = (button) =>
      button.evaluate((el) => {
        const r = el.getBoundingClientRect();
        return [r.x + r.width / 2, r.y + r.height / 2];
      });
    const geometry = () =>
      page.locator(".workspace").evaluate((el) => {
        const r = el.getBoundingClientRect();
        return { top: r.top, bottom: r.bottom, scroll: scrollY };
      });
    const rotate = async (size, offset) => {
      await page.setViewportSize(size);
      await page.evaluate(
        ({ upright, offset }) => {
          const root = document.documentElement;
          root.style.setProperty("--safe-top", upright ? "62px" : "0px");
          root.style.setProperty("--safe-bottom", upright ? "34px" : "21px");
          Object.defineProperty(visualViewport, "offsetTop", { configurable: true, value: offset });
          window.dispatchEvent(new Event("orientationchange"));
          visualViewport.dispatchEvent(new Event("resize"));
          return new Promise((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(resolve)),
          );
        },
        { upright: size === portrait, offset },
      );
    };
    await page.goto(origin);
    const draft = "Черновик до поворота";
    await chat.fill(draft);
    await chat.blur();
    await page.evaluate(() => document.fonts.ready);
    await rotate(portrait, 0);
    const initial = { top: 0, bottom: portrait.height, scroll: 0 };
    await expect.poll(geometry).toEqual(initial);
    const open = await center(menu);
    const results = await center(tabs.last());
    const back = await center(tabs.first());
    await rotate(landscape, 0);
    await expect.poll(geometry).toEqual({ ...initial, bottom: landscape.height });
    // Full portrait height with the previous pan still reported by the browser.
    await rotate(portrait, 62);
    console.log(engine.name(), "portrait after rotation", await geometry());
    await page.screenshot({ path: ".local/qa-rotation/" + engine.name() + ".png", scale: "css" });
    await expect.poll(geometry).toEqual(initial);
    assert.deepEqual(await center(menu), open);
    assert.deepEqual(await center(tabs.last()), results);
    // Use screen points from before rotation. Locator clicks would follow a displaced control.
    await page.touchscreen.tap(...open);
    const close = page.getByRole("button", { name: "Закрыть проекты", exact: true });
    await expect(close).toBeVisible();
    await close.tap();
    await page.touchscreen.tap(...results);
    await expect(tabs.last()).toHaveAttribute("aria-current", "page");
    await page.touchscreen.tap(...back);
    await expect(chat).toHaveValue(draft);

    // Model a residual document scroll independently of the visual offset.
    const shifted = await page.evaluate(() => {
      document.body.style.height = "calc(100% + 100px)";
      document.documentElement.scrollTop = 62;
      const position = window.scrollY;
      window.dispatchEvent(new Event("orientationchange"));
      return position;
    });
    assert.equal(shifted, 62);
    await expect.poll(geometry).toEqual(initial);
    await page.evaluate(() => document.body.style.removeProperty("height"));

    // A second rotation can finish after its last event. Preserve the real keyboard pan first.
    await rotate(landscape, 0);
    await page.evaluate(() => {
      Object.defineProperty(visualViewport, "height", { configurable: true, value: 220 });
      Object.defineProperty(visualViewport, "offsetTop", { configurable: true, value: 90 });
      visualViewport.dispatchEvent(new Event("resize"));
    });
    await expect.poll(geometry).toEqual({ top: 90, bottom: 310, scroll: 0 });
    await rotate(portrait, 62);
    await page.evaluate(() => {
      delete visualViewport.height;
    });
    await expect.poll(() => page.evaluate(() => visualViewport.height)).toBe(portrait.height);
    await expect.poll(geometry).toEqual(initial);
    await expect(tabs.last()).toBeVisible();
    await expect(chat).toHaveValue(draft);
    await checkKeyboardViewport(page, chat);
    assert.deepEqual(errors, []);
    assert.equal(f.calls.filter((call) => call.method === "turn/start").length, 0);
    console.log(engine.name(), "rotation, touch targets, keyboard pan and draft passed");
  } finally {
    await browser.close();
    await f.close();
  }
}
