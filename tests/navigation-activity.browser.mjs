import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { chromium, expect, webkit } from "@playwright/test";
import { handoffFixture } from "./handoff-fixture.mjs";

const engine = process.env.BROWSER === "webkit" ? webkit : chromium;
const out = ".local/qa-navigation-activity/" + engine.name();
await mkdir(out, { recursive: true });
const origin = "http://127.0.0.1:18983";
const f = await handoffFixture(origin, undefined, {
  configure(config) {
    config.machines[0].name = "Mac mini · Linux";
    config.projects[0].name = "Мастерская";
    config.projects.push({
      ...config.projects[0],
      id: "other",
      name: "Путеводитель",
      workingDirectory: "C:/Guide",
    });
  },
});
const themes = [
  ["crt-green", "green", "purple"],
  ["crt-green", "dark", "silver"],
  ["crt-green", "light", "red"],
  ["classic-dark", "dark", "mint"],
  ["classic-dark", "light", "blue"],
  ["hitech-2000s", "dark", "blue"],
  ["hitech-2000s", "light", "green"],
  ["organizer", "light", "turquoise"],
  ["organizer", "dark", "orange"],
];

// Read the actual rendered border over the row or tab, including material layers.
// A spinner can be present, animated and entirely unreadable at the same time.
async function measure(page, nav, label) {
  const rings = nav.locator(".activity-badge.is-active .spinner:visible");
  const positions = await rings.evaluateAll((nodes) =>
    nodes.map((node) => {
      const { x, y, width, height } = node.getBoundingClientRect();
      return { x, y, width, height };
    }),
  );
  const x = Math.floor(Math.min(...positions.map((p) => p.x))) - 1;
  const y = Math.floor(Math.min(...positions.map((p) => p.y))) - 1;
  const width = Math.ceil(Math.max(...positions.map((p) => p.x + p.width))) - x + 1;
  const height = Math.ceil(Math.max(...positions.map((p) => p.y + p.height))) - y + 1;
  const bytes = await page.screenshot({ clip: { x, y, width, height }, scale: "css" });
  const results = await page.evaluate(
    async ({ encoded, positions, x, y }) => {
      const image = await createImageBitmap(
        new Blob([Uint8Array.from(atob(encoded), (s) => s.charCodeAt(0))], { type: "image/png" }),
      );
      const canvas = document.createElement("canvas");
      canvas.width = image.width;
      canvas.height = image.height;
      const ctx = canvas.getContext("2d");
      ctx.drawImage(image, 0, 0);
      image.close();
      const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const luminance = (left, top) => {
        const start = 4 * (Math.floor(top - y) * canvas.width + Math.floor(left - x));
        return [0.2126, 0.7152, 0.0722].reduce((sum, factor, i) => {
          const c = data[start + i] / 255;
          return sum + factor * (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
        }, 0);
      };
      return positions.map((p) => {
        const base = luminance(p.x + p.width / 2, p.y + p.height / 2);
        const contrast = [];
        for (let row = 0; row < p.height; row++) {
          for (let col = 0; col < p.width; col++) {
            const ink = luminance(p.x + col, p.y + row);
            contrast.push((Math.max(base, ink) + 0.05) / (Math.min(base, ink) + 0.05));
          }
        }
        // Demand several legible pixels, not a lone bright speck.
        return contrast.sort((a, b) => b - a)[7];
      });
    },
    { encoded: bytes.toString("base64"), positions, x, y },
  );
  assert.ok(
    results.every((n) => n >= 3),
    label + " " + JSON.stringify(results),
  );
  return Math.min(...results);
}

const browser = await engine.launch();
try {
  f.sessions.catalog.refresh = async () => {};
  f.sessions.catalog.syncThreads = async () => {};
  const id = f.thread.id;
  f.store.db
    .prepare("UPDATE threads SET title=?,origin='web' WHERE id=?")
    .run("Список деталей", id);
  const other = f.store.createThread("other", randomUUID(), "Карта");
  f.store.createThread("project", randomUUID(), "Разметка");
  f.store.setPreferences({
    projectId: "project",
    threadId: id,
    view: "chat",
    theme: "crt-green",
    machineClients: { pc: "web" },
  });
  for (const t of [id, other.id]) {
    f.store.setStatus(t, "running", randomUUID());
    f.store.db.prepare("UPDATE threads SET activitySource='hub' WHERE id=?").run(t);
  }
  await f.app.listen({ host: "127.0.0.1", port: 18983 });
  const context = await browser.newContext({
    viewport: { width: 440, height: 956 },
    hasTouch: true,
    reducedMotion: "reduce",
    serviceWorkers: "block",
  });
  const [name, value] = f.headers.cookie.split("=");
  await context.addCookies([{ name, value, url: origin, httpOnly: true }]);
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route("**/api/threads/*/resume", (route) =>
    route.fulfill({ json: f.store.thread(id) }),
  );
  await page.goto(origin);
  await page.getByRole("button", { name: "Открыть проекты", exact: true }).click();
  for (const layout of ["phone", "tablet"]) {
    if (layout === "tablet") {
      await page.getByRole("button", { name: "Закрыть проекты", exact: true }).click();
      await page.setViewportSize({ width: 1376, height: 1032 });
    }
    const nav = page.locator(layout === "phone" ? ".project-sheet[open]" : ".desktop-nav");
    const active = ".activity-badge.is-active .spinner";
    const selected = nav.locator(".nav-project.selected " + active);
    await expect(selected).toBeVisible();
    await expect(nav.locator(".nav-project:not(.selected) " + active)).toBeVisible();
    await expect(nav.locator(".nav-thread.selected " + active)).toBeVisible();
    if (layout === "phone") {
      await expect(nav.locator(".nav-mobile-switch .is-active b")).toHaveText("2");
    }
    await expect(selected).toHaveCSS("animation-name", "none");
    let minimum = Infinity;
    for (const [theme, themeVariant, caseColor] of themes) {
      await page.evaluate(
        async (values) => {
          Object.assign(document.documentElement.dataset, values);
          await document.fonts.ready;
          await new Promise((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(resolve)),
          );
        },
        { theme, themeVariant, caseColor },
      );
      if (themeVariant === "green") {
        await page.screenshot({ path: out + "/" + layout + ".png", scale: "css" });
      }
      minimum = Math.min(
        minimum,
        await measure(page, nav, [layout, theme, themeVariant].join(" ")),
      );
    }
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await expect(selected).toHaveCSS("animation-name", "spin");
    await expect
      .poll(() =>
        selected.evaluate((node) =>
          node.getAnimations().some((a) => a.playState === "running" && a.currentTime > 0),
        ),
      )
      .toBe(true);
    await page.emulateMedia({ reducedMotion: "reduce" });
    console.log(engine.name(), layout, themes.length, "minimum ring contrast", minimum.toFixed(2));
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
  await f.close();
}
