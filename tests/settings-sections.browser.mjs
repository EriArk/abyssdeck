import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { chromium, expect, webkit } from "@playwright/test";
import { usageFixture } from "./usage-resets-fixture.mjs";

// Current production React components; all account/service data is disposable.
const out = process.env.SETTINGS_OUTPUT || "polish/07-settings-devices/settings-implementation";
const port = Number(process.env.SETTINGS_PORT || 18944);
const origin = `http://127.0.0.1:${port}`;
const f = await usageFixture(origin);
const owner = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "Владелец",
  login: "owner-demo",
  role: "admin",
  state: "active",
};
const friend = {
  ...owner,
  id: "22222222-2222-4222-8222-222222222222",
  name: "Участник",
  login: "member-demo",
  role: "member",
};
const preferences = {
  projectId: "project",
  threadId: f.thread.id,
  theme: "crt-green",
  machineClients: { pc: "web" },
};
const secondComputer = `Ноутбук для проектов · ${"designstudio".repeat(4)}`;
f.store.db.prepare("UPDATE threads SET origin='web' WHERE id=?").run(f.thread.id);
f.store.setPreferences(preferences);
const engine = process.env.SETTINGS_ENGINE || "chromium";
const continuityOnly = process.env.SETTINGS_CONTINUITY_ONLY === "1";
// Keep the palette and interaction checks available independently of the full page matrix.
const fullMatrix = !continuityOnly && process.env.SETTINGS_SKIP_MATRIX !== "1";
const browser = await (engine === "webkit" ? webkit : chromium).launch();
const context = await browser.newContext({
  viewport: { width: 1366, height: 1024 },
  hasTouch: true,
  reducedMotion: "reduce",
  serviceWorkers: "block",
});
const [name, value] = f.headers.cookie.split("=");
await context.addCookies([{ name, value, url: origin, httpOnly: true }]);
await context.addInitScript(
  (id) => sessionStorage.setItem("codex-workspace-identity", id),
  owner.id,
);
const page = await context.newPage();
page.setDefaultTimeout(30000);
const errors = [],
  requests = [],
  inventory = [];
let replacingDocument = false;
page.on("pageerror", (e) => {
  // Windows WebKit reports the old document's aborted presence fetch as a CORS
  // page error during this deliberate owner-to-member reload (same-origin fixture).
  if (
    engine === "webkit" &&
    replacingDocument &&
    e.message === `/127.0.0.1:${port}/api/team/communication/presence due to access control checks.`
  )
    return;
  errors.push(e.message);
});
await page.route("**/api/**", async (route) => {
  const req = route.request(),
    path = new URL(req.url()).pathname;
  requests.push({ method: req.method(), path });
  const team = {
    "/api/team/spaces": { spaces: [], invitations: [] },
    "/api/team/brainstorm": { rooms: [], invitations: [] },
    "/api/team/me": { user: owner, originalOwner: true },
    "/api/team/users": { items: [owner, friend], ownerId: owner.id, registrationEnabled: false },
    "/api/team/invitations": { items: [] },
    "/api/team/machine-reviews": { items: [] },
    "/api/team/machines": {
      enabled: true,
      items: [],
      activeMachineIds: ["pc", "server-workspace"],
    },
    "/api/team/server-workspace": { available: true, state: "ready" },
    "/api/team/gpt": {
      enabled: true,
      native: true,
      legacy: false,
      activated: true,
      state: "ready",
    },
  };
  if (team[path]) return route.fulfill({ json: team[path] });
  if (path.startsWith("/api/team/")) return route.fulfill({ json: { items: [] } });
  if (path === "/api/gpt/doctor")
    return route.fulfill({
      json: {
        association: {
          enabled: true,
          projectId: "project",
          threadId: f.thread.id,
          state: "ready",
          mode: "repair",
          revision: 1,
        },
        projects: [{ id: "project", name: "Project" }],
        threads: [],
        incidents: [],
      },
    });
  if (path === "/api/gpt/client-restart")
    return route.fulfill({ json: { available: true, operation: null } });
  if (path.startsWith("/api/gpt/"))
    return route.fulfill({
      json: path.endsWith("/status")
        ? {
            configured: true,
            canSend: true,
            state: "healthy",
            message: "ChatGPT подключён",
            connectUrl: "/gpt-connect?runtime=native",
          }
        : path.endsWith("/models")
          ? {
              models: [{ id: "Latest", label: "Latest" }],
              efforts: [{ id: "high", label: "High" }],
              currentModel: "Latest",
              currentEffort: "high",
            }
          : { items: [], conversations: [], nextOffset: null, blocked: false },
    });
  if (path === "/api/deployment")
    return route.fulfill({
      json: {
        separated: true,
        engineRevision: "f32b7f3",
        schema: 1,
        web: { kind: "web", revision: "43ccf6b", state: "installed" },
        maintenance: null,
        blockers: [],
      },
    });
  if (path === "/api/storage")
    return route.fulfill({
      json: {
        buckets: [
          { id: "database", bytes: 1024 * 1024 * 18 },
          { id: "artifacts", bytes: 1024 * 1024 * 350 },
        ],
      },
    });
  const headers = { ...req.headers() };
  delete headers["x-workspace-id"];
  if (path === "/api/machines" && req.method() === "GET") {
    const response = await route.fetch({ headers });
    const data = await response.json();
    data.machines.push({ id: "laptop", name: secondComputer, type: "local-linux" });
    return route.fulfill({ response, json: data });
  }
  if (path === "/api/auth/status" || path === "/api/auth/session") {
    const response = await route.fetch({ headers });
    return route.fulfill({
      response,
      json: { ...(await response.json()), team: true, user: owner, originalOwner: true },
    });
  }
  return route.continue({ headers });
});
const settings = page.getByRole("dialog", { name: "Настройки", exact: true });
const button = (name) =>
  page.getByRole("button", { name, exact: true }).filter({ visible: true }).first();
const current = () => settings.locator(".settings-section[data-page]:visible");
const count = (suffix) => requests.filter((r) => r.path.endsWith(suffix)).length;
const find = settings.getByRole("button", { name: "Найти настройку", exact: true });
const search = settings.getByRole("searchbox", { name: "Поиск по настройкам" });
const matches = settings.locator(".settings-search-results .settings-link");
const layout = settings.locator(".settings-layout");
const back = settings.locator(".settings-path button");
const appearanceControls = ".theme-option, .theme-variant-options button, .case-swatch";
async function checkFit(target, controls) {
  const problems = await target.evaluate((el, selector) => {
    const issues = [];
    if (el.scrollWidth > el.clientWidth + 1) issues.push("horizontal scroll");
    for (const control of el.querySelectorAll(selector)) {
      const r = control.getBoundingClientRect();
      if (!r.height) continue;
      if (r.width < 44 || r.height < 44 || control.scrollWidth > control.clientWidth + 1)
        issues.push(control.getAttribute("aria-label") || control.innerText);
    }
    return issues;
  }, controls);
  assert.deepEqual(problems, [], `Settings geometry at ${page.viewportSize().width}px`);
}
async function visit(title) {
  await find.click();
  await search.fill(title);
  await matches
    .filter({ has: page.locator("strong", { hasText: new RegExp(`^${title}$`) }) })
    .click();
  await expect(current().locator("h3.settings-section-title")).toHaveText(title);
}
async function shot(id, description) {
  if (engine !== "chromium" || continuityOnly) return;
  await settings.screenshot({ path: `${out}/${id}.png`, animations: "disabled" });
  await writeFile(
    `${out}/${id}.md`,
    `# ${description}\n\n![${description}](${id}.png)\n\nРабочие React-компоненты на демонстрационных данных; ${page.viewportSize().width} × ${page.viewportSize().height}, Chromium. Автоматизированная проверка, не физическое устройство.\n\n[Описание](README.md).\n`,
  );
  inventory.push({ id, viewport: page.viewportSize(), text: await settings.innerText() });
}
try {
  await mkdir(out, { recursive: true });
  await f.app.listen({ host: "127.0.0.1", port });
  await page.goto(origin);
  const draft = page.getByRole("textbox", { name: "Сообщение Codex" });
  await draft.fill("Сохранить черновик при работе с настройками");
  await draft.blur();
  await button("Настройки").click();
  await expect(settings).toBeVisible();
  await expect(settings.locator('[data-category="people"]')).toHaveCount(1);
  await expect.poll(() => count("/limits")).toBeGreaterThan(0);
  assert.equal(count("/team/users"), 0);
  assert.equal(count("/team/gpt"), 0);
  await expect(settings.locator(".settings-usage-summary .usage-credit-balance strong")).toHaveText(
    "125.50",
  );
  await shot("home-wide", "Быстрые настройки Codex");
  await button("Свернуть окно").click();
  await expect(settings).toBeHidden();
  const dockReads = count("/limits");
  await page.evaluate(() => window.dispatchEvent(new Event("codex-usage-changed")));
  await page.waitForTimeout(150);
  assert.equal(count("/limits"), dockReads);
  await page.getByRole("button", { name: /Восстановить: Настройки/ }).click();
  await expect.poll(() => count("/limits")).toBeGreaterThan(dockReads);

  await page.setViewportSize({ width: 320, height: 568 });
  await expect(settings.locator(".settings-sections")).toHaveAttribute("data-compact", "true");
  await expect(settings.locator('[data-category="account"]')).toBeInViewport();
  await checkFit(layout, ".settings-categories button, .settings-home button");
  await shot("home-phone", "Быстрые настройки Codex на телефоне");
  await button("Найти настройку").click();
  await expect(search).toBeFocused();
  await search.fill("Codex");
  await expect(matches.first().locator("strong")).toHaveText("Codex");
  await shot("search-phone", "Поиск по настройкам");
  await search.press("ArrowDown");
  await expect(matches.first()).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(matches.nth(1)).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowUp");
  await expect(search).toBeFocused();
  await search.press("Enter");
  await expect(current()).toHaveAttribute("data-page", "codex");
  await expect(current().getByRole("combobox")).toHaveValue("pc");
  await current().getByRole("combobox").selectOption("laptop");
  await expect(current().getByRole("combobox")).toHaveAttribute("title", secondComputer);
  await expect(current().locator(".settings-link").first()).toContainText(secondComputer);
  await checkFit(current(), ".settings-link");
  await current().getByRole("combobox").selectOption("pc");
  await button("Найти настройку").click();
  for (const query of ["ТЕМНАЯ   тема", "Hi-Tech 2000s", "серебристый"]) {
    await search.fill(query);
    await expect(matches.first().locator("strong")).toHaveText("Оформление");
  }
  await button("Очистить поиск").click();
  await expect(search).toHaveValue("");
  await expect(search).toBeFocused();
  await search.press("ArrowUp");
  await expect(matches.last()).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(search).toBeHidden();
  await expect(button("Найти настройку")).toBeFocused();
  await expect(current()).toHaveAttribute("data-page", "codex");
  await back.click();

  const themeShortcut = button("Тема");
  await layout.evaluate((el) => {
    el.scrollTop = 215;
  });
  await expect(themeShortcut).toBeInViewport({ ratio: 1 });
  const homeScroll = await layout.evaluate((el) => el.scrollTop);
  assert(homeScroll > 0);
  await themeShortcut.click();
  await expect(current()).toHaveAttribute("data-page", "appearance");
  await expect(back).toHaveText("Все настройки");
  await checkFit(current(), appearanceControls);
  await expect(current().locator(".case-swatch[aria-pressed=true]")).toHaveText("Зелёный");
  await expect(current().locator(".theme-option:has(:checked) small")).toHaveCSS("opacity", "1");
  await expect(current().locator(".theme-option:has(:checked) small")).toHaveCSS(
    "color",
    await current().evaluate((el) => getComputedStyle(el).color),
  );
  await shot("appearance-320", "Оформление на узком экране");
  await back.click();
  await expect.poll(() => layout.evaluate((el) => el.scrollTop)).toBe(homeScroll);

  await page.setViewportSize({ width: 568, height: 320 });
  await button("Найти настройку").click();
  await search.fill("Codex лимиты");
  await expect(matches.first()).toBeInViewport();
  await search.press("Enter");
  await expect(current()).toHaveAttribute("data-page", "limits");
  await expect(back).toBeInViewport();
  await expect(button("Закрыть настройки")).toBeInViewport();
  await shot("limits-landscape", "Лимиты в альбомной ориентации");
  await back.click();
  await page.setViewportSize({ width: 1366, height: 1024 });
  const divider = settings.getByRole("separator", { name: "Ширина категорий настроек" });
  await expect(divider).toBeVisible();
  await expect
    .poll(async () => (await settings.boundingBox())?.height, {
      message: "Returning from landscape restores the wide default height",
    })
    .toBeGreaterThan(700);
  await expect
    .poll(async () => Number(await divider.getAttribute("aria-valuenow")))
    .toBeLessThanOrEqual(300);
  const widthBefore = Number(await divider.getAttribute("aria-valuenow"));
  await divider.focus();
  await divider.press("ArrowRight");
  await expect
    .poll(async () => Number(await divider.getAttribute("aria-valuenow")))
    .toBeGreaterThan(widthBefore);
  await visit("Сочетания клавиш");
  await shot("keys-wide", "Сочетания клавиш");
  const scrollBefore = await current().evaluate((el) => {
    el.scrollTop = 300;
    return el.scrollTop;
  });
  assert(scrollBefore > 0);
  await visit("Интерфейс");
  await visit("Сочетания клавиш");
  assert.equal(await current().evaluate((el) => el.scrollTop), scrollBefore);
  await visit("Добавить компьютер");
  await settings.getByLabel("Название компьютера").fill("Черновик компьютера");
  await visit("Озвучивание и уведомления");
  await visit("Добавить компьютер");
  await expect(settings.getByLabel("Название компьютера")).toHaveValue("Черновик компьютера");
  await visit("Пароль и вход");
  await button("Сменить пароль").click();
  await settings.getByLabel("Текущий пароль", { exact: true }).fill("Example only");
  await visit("Подключения");
  await visit("Пароль и вход");
  await button("Сменить пароль").click();
  await expect(settings.getByLabel("Текущий пароль", { exact: true })).toHaveValue("");
  await visit("Лимиты и кредиты");
  await expect(current().locator(".usage-limits")).toBeVisible();
  await expect.poll(() => count("/limits")).toBeGreaterThan(0);
  const before = count("/limits");
  await visit("Интерфейс");
  await page.evaluate(() => window.dispatchEvent(new Event("codex-usage-changed")));
  await page.waitForTimeout(150);
  assert.equal(count("/limits"), before);
  await visit("ChatGPT");
  await expect(current().locator('a[href*="gpt-connect"]')).toHaveCount(1);
  await expect(current().getByRole("link", { name: "Открыть ChatGPT", exact: true })).toBeVisible();
  const gptReads = count("/team/gpt");
  await visit("Интерфейс");
  await page.waitForTimeout(5200);
  assert.equal(count("/team/gpt"), gptReads);
  await visit("Пользователи и доступ");
  assert.equal(count("/team/users"), 0);
  await visit("Участники");
  await expect.poll(() => count("/team/users")).toBeGreaterThan(0);
  await visit("PC");
  await expect(current().locator(".machine-health-card")).toHaveCount(1);
  await expect(current().locator(".machine-health-card h2")).toContainText("PC");
  assert.equal(await page.locator("dialog[open]").count(), 1, "machine details stay in Settings");
  assert(!requests.some((r) => r.method === "POST" && r.path.endsWith("/diagnostics")));
  await shot("machine-details", "Готовность выбранного компьютера");
  await current()
    .getByRole("button", { name: /Codex на этом компьютере/ })
    .click();
  await expect(current().getByRole("combobox")).toHaveValue("pc");
  await visit("Обновления и диагностика");
  await current()
    .getByRole("button", { name: /Bridge Doctor/ })
    .click();
  await expect(back).toHaveText("Обновления и диагностика");
  await button("Назад в настройках").click();
  await expect(current().locator("h3.settings-section-title")).toHaveText(
    "Обновления и диагностика",
  );
  await settings.getByRole("button", { name: "Быстрые настройки", exact: true }).click();
  await expect(settings.locator(".settings-usage-summary")).toBeVisible();

  // Check the narrowest actual reading area with both personal multipliers at their upper bounds.
  await page.setViewportSize({ width: 320, height: 568 });
  await visit("Оформление");
  await page.evaluate(() => {
    const root = document.documentElement;
    root.style.setProperty("--user-text-scale", "1.4");
    root.style.setProperty("--user-ui-scale", "1.2");
    root.dataset.uiScale = "custom";
  });
  await checkFit(current(), appearanceControls);
  await checkFit(settings, ".settings-heading button, .settings-path button");
  await shot("appearance-large", "Крупный текст и элементы на телефоне");
  await page.evaluate(() => {
    const root = document.documentElement;
    root.style.setProperty("--user-text-scale", "1");
    root.style.setProperty("--user-ui-scale", "1");
    root.dataset.uiScale = "default";
  });
  for (const theme of continuityOnly
    ? []
    : ["crt-green", "hitech-2000s", "organizer", "classic-dark"]) {
    await page.setViewportSize({ width: 390, height: 844 });
    await visit("Оформление");
    await current().locator(`.theme-option.${theme} input`).check();
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    const variants = current().locator(".theme-variant-options button");
    for (const variant of await variants.all()) {
      await variant.click();
      await expect(variant).toHaveAttribute("aria-pressed", "true");
      await expect(current().locator(".theme-variant-picker")).toBeEnabled();
      await checkFit(current(), appearanceControls);
      const palette = await page.locator("html").getAttribute("data-theme-variant");
      await current().evaluate((el) => {
        el.scrollTop = el.scrollHeight;
      });
      await shot(`palette-${theme}-${palette}`, `Палитра · ${theme} · ${palette}`);
    }
    await variants.first().click();
    await expect(current().locator(".theme-variant-picker")).toBeEnabled();
    await current().evaluate((el) => {
      el.scrollTop = 0;
    });
    if (!fullMatrix) {
      await page.setViewportSize({ width: 820, height: 1024 });
      await visit("Подключения");
      await checkFit(current(), ".settings-link");
      await shot(`${theme}-820`, `Подключения · ${theme}`);
      continue;
    }
    for (const width of [1366, 820, 640, 390, 320]) {
      await page.setViewportSize({ width, height: width < 640 ? 844 : 1024 });
      for (const title of [
        "Интерфейс",
        "Подключения",
        "Оформление",
        "Текст и масштаб",
        "Озвучивание и уведомления",
        "История и данные",
        "Обновления и диагностика",
        "Мой аккаунт",
        "ChatGPT",
        "Добавить компьютер",
        "Участники",
      ]) {
        await visit(title);
        const bounds = await current().evaluate((el) => ({ w: el.clientWidth, s: el.scrollWidth }));
        assert(
          bounds.s <= bounds.w + 1,
          `${engine} ${theme} ${width} ${title} ${JSON.stringify(bounds)}`,
        );
        const r = await settings.boundingBox(),
          close = await button("Закрыть настройки").boundingBox();
        assert(r.x >= 0 && r.x + r.width <= width + 1);
        assert(close.width >= 44 && close.height >= 44 && close.x + close.width <= r.x + r.width);
      }
      await visit("Подключения");
      if (width === 1366 || width === 390)
        await shot(`${theme}-${width}`, `Подключения · ${theme}`);
    }
    console.log("Layout passed", engine, theme);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await visit("Оформление");
  await current().locator(".theme-option.crt-green input").check();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "crt-green");
  await shot("appearance-phone", "Оформление на телефоне");
  await visit("ChatGPT");
  await shot("gpt-phone", "Один вход в GPT");
  await visit("Пароль и вход");
  await button("Сменить пароль").click();
  for (const offset of [0, 180]) {
    await page.evaluate((offset) => {
      document.documentElement.style.setProperty("--safe-top", "59px");
      Object.defineProperty(visualViewport, "height", { configurable: true, get: () => 340 });
      Object.defineProperty(visualViewport, "offsetTop", { configurable: true, get: () => offset });
      visualViewport.dispatchEvent(new Event("resize"));
    }, offset);
    await expect
      .poll(async () => {
        const r = await settings.boundingBox(),
          c = await button("Закрыть настройки").boundingBox();
        return (
          r.y >= Math.max(59, offset) &&
          r.y + r.height <= offset + 341 &&
          c.y + c.height <= offset + 340
        );
      })
      .toBe(true);
  }
  await page.evaluate(() => {
    document.documentElement.style.removeProperty("--safe-top");
    delete visualViewport.height;
    delete visualViewport.offsetTop;
    visualViewport.dispatchEvent(new Event("resize"));
  });
  await button("Закрыть настройки").click();
  await expect(draft).toHaveValue("Сохранить черновик при работе с настройками");
  await page.setViewportSize({ width: 1366, height: 1024 });
  await button("Переключиться на GPT").click();
  await button("Настройки").click();
  await settings.getByRole("button", { name: "Быстрые настройки", exact: true }).click();
  await expect(button("Перезапустить GPT-клиент")).toBeEnabled();
  await expect(settings.getByRole("link", { name: "Открыть ChatGPT", exact: true })).toHaveCount(1);
  await page.setViewportSize({ width: 320, height: 568 });
  await expect(settings.locator(".settings-sections")).toHaveAttribute("data-compact", "true");
  await checkFit(layout, ".settings-home button, .settings-home a");
  await button("Перезапустить GPT-клиент").scrollIntoViewIfNeeded();
  await shot("gpt-home", "Быстрые настройки GPT на телефоне");
  await button("Закрыть настройки").click();
  owner.role = "member";
  replacingDocument = true;
  await page.reload();
  await button("Открыть проекты").click();
  await button("Настройки").click();
  await expect(settings.locator('[data-category="people"]')).toHaveCount(0);
  replacingDocument = false;
  await button("Найти настройку").click();
  await settings.getByRole("searchbox").fill("Участники");
  await expect(settings.locator(".settings-search-results")).toContainText("Найдено: 0");
  await search.press("Enter");
  await expect(search).toBeFocused();
  assert(
    !requests.some(
      (r) => r.method === "POST" && /\/(client-restart|reconnect|diagnostics)$/.test(r.path),
    ),
  );
  assert.deepEqual(errors, []);
  assert(f.desktopCalls.every((a) => a === "Status"));
  assert.equal(count("/laptop/limits"), 0, "an inactive computer does not load limits");
  assert(!f.calls.some((c) => c.method === "turn/start"));
  await writeFile(
    `${out}/${engine}-${continuityOnly ? "continuity" : fullMatrix ? "checks" : "palettes"}.json`,
    JSON.stringify(
      {
        engine,
        screens: inventory,
        requests,
        checks: [
          "lazy sections",
          "search keyboard, ranking and return focus",
          "compact home scroll and touch targets",
          "landscape quick navigation",
          "docked overview pauses usage reads",
          "GPT quick settings without restart",
          "selected limits only",
          "no hidden GPT polling",
          "one GPT entry",
          "admin isolation",
          "draft continuity",
          "password clearing",
          "exact back navigation",
          "scroll continuity",
          "resizable navigation",
          "maximum personal scale",
          ...(continuityOnly ? [] : ["nine appearance palettes", "four tablet themes"]),
          ...(fullMatrix ? ["four themes/five widths"] : []),
          "keyboard bounds",
          "no native writes",
        ],
      },
      null,
      2,
    ),
  );
  console.log("PASS settings", engine);
} catch (error) {
  console.log(await settings.innerText().catch(() => ""));
  throw error;
} finally {
  await browser.close();
  await f.close();
}
