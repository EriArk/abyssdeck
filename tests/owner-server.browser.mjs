import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, expect, webkit } from "@playwright/test";
import { devicesFixture } from "./devices-fixture.mjs";
import { remoteCanvas } from "./remote-canvas.fixture.mjs";

const out = ".local/qa-owner-server";
await mkdir(out, { recursive: true });
for (const type of [chromium, webkit]) {
  const root = await mkdtemp(join(tmpdir(), "deck-owner-browser-"));
  const workspace = join(root, "Workspace");
  await mkdir(workspace);
  await writeFile(join(workspace, "server.txt"), "Fixture");
  const origin = "http://127.0.0.1:18943";
  const f = await devicesFixture(origin, {
    configure(config) {
      config.machines[0].name = "Mac mini";
      config.machines.push({
        ...config.machines[0],
        id: "hub-host",
        name: "Сервер",
        ownerServer: true,
        type: "local-linux",
        allowedProjectRoots: [root],
        codex: { enabled: true },
        remote: { provider: "vnc", host: "none", port: 5900, passwordSecret: "UNUSED_TEST" },
      });
      config.projects.push({
        id: "owner",
        name: "Рабочая папка",
        workingDirectory: workspace,
        machineId: "hub-host",
        enabled: true,
      });
    },
  });
  const privateHost = f.sessions.config.devices.find((d) => d.id === "server");
  privateHost.id = "hub-host";
  // The fixture uses a local temporary folder; the client sees the production SSH adapter.
  const listMachines = f.sessions.catalog.machines.bind(f.sessions.catalog);
  f.sessions.catalog.machines = () =>
    listMachines().map((m) => (m.ownerServer ? { ...m, type: "ssh-linux" } : m));
  const blocked = Promise.withResolvers();
  let pcDone = false,
    serverLoaded = 0;
  f.sessions.catalog.refresh = async (_force, machineId) => {
    if (machineId !== "hub-host") await blocked.promise;
    else serverLoaded++;
  };
  f.sessions.catalog.syncThreads = async (machineId) => {
    if (machineId === "pc") await blocked.promise;
  };
  f.sessions.status = async (id) => ({ available: id === "owner" });
  f.sessions.config.projects[1].discovered = true;
  f.sessions.externalActivity.refresh = async () => {};
  const original = f.rpc.request.bind(f.rpc);
  const created = [];
  f.rpc.request = async (m, p) => {
    if (m === "thread/start") {
      created.push(p);
      return { thread: { id: randomUUID(), historyMode: "paginated", cwd: p.cwd } };
    }
    return original(m, p);
  };
  f.store.setPreferences({
    projectId: "project",
    threadId: f.thread.id,
    machineClients: { pc: "web", "hub-host": "web" },
    view: "chat",
    theme: "crt-green",
  });
  const browser = await type.launch();
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    reducedMotion: "reduce",
    serviceWorkers: "block",
  });
  const page = await ctx.newPage();
  const errors = [],
    requests = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("request", (req) => {
    if (req.url().startsWith(origin + "/api/"))
      requests.push(req.method() + " " + req.url().slice(origin.length));
  });
  const shot = (tag) => page.screenshot({ path: out + "/" + type.name() + "-" + tag + ".png" });
  const button = (name) =>
    page.getByRole("button", { name, exact: true }).filter({ visible: true }).first();
  const nav = async () => {
    if (!(await button("Настройки").isVisible())) await button("Открыть проекты").click();
  };
  const editor = page.getByRole("textbox", { name: "Сообщение Codex", exact: true });
  const drawer = page.locator("dialog.project-sheet[open]");
  try {
    page.setDefaultTimeout(9000);
    await f.app.listen({ host: "127.0.0.1", port: 18943 });
    const [name, value] = f.headers.cookie.split("=");
    await ctx.addCookies([{ name, value, url: origin, httpOnly: true }]);
    await remoteCanvas(ctx);
    await page.goto(origin);
    await expect(editor).toBeVisible({ timeout: 9000 });
    await editor.fill("Черновик на выключенном ПК");
    await editor.blur();
    await nav();
    const device = page
      .getByRole("switch", { name: "Работать на сервере", exact: true })
      .filter({ visible: true });
    await expect(device).toBeVisible();
    await expect(device).not.toBeChecked();
    await expect(drawer.locator('[data-project-id="owner"]')).toHaveCount(0);
    const checkSwitch = async () => {
      const metrics = await device.evaluate((el) => {
        const parent = el.closest(".navigation-system-row");
        const buttons = [...parent.querySelectorAll("button")].map((b) =>
          b.getBoundingClientRect(),
        );
        const bounds = parent.getBoundingClientRect();
        const label = parent.querySelector(".nav-settings-label").getBoundingClientRect();
        return {
          label: [label.x, label.width, label.right],
          fits: !label.width || label.right <= buttons[1].left + 1,
          width: innerWidth,
          buttons: buttons.map((b) => [b.x, b.width, b.height]),
          order: [
            el.previousElementSibling.className,
            el.nextElementSibling.firstElementChild.getAttribute("aria-label"),
          ],
          overflow: parent.scrollWidth - parent.clientWidth,
          visible: buttons.every(
            (r, i) =>
              r.height >= 43.9 &&
              r.width >= 36 &&
              r.x >= bounds.x - 1 &&
              r.right <= bounds.right + 1 &&
              (i === 0 || r.left >= buttons[i - 1].right - 1),
          ),
        };
      });
      assert.deepEqual(metrics.order, ["nav-settings", "Быстрая запись"]);
      assert.ok(metrics.visible && metrics.fits && metrics.overflow <= 1, JSON.stringify(metrics));
    };
    await checkSwitch();
    await expect.poll(() => serverLoaded).toBeGreaterThan(0);
    assert.ok(requests.includes("GET /api/projects/project/threads?snapshot=1"));
    await shot("offline");
    const projectName = page.getByLabel("Название проекта", { exact: true });
    const choice = page.getByLabel("Компьютер проекта", { exact: true });
    await button("Создать проект").click();
    await page.getByRole("button", { name: /Новый проект.*Новая папка/ }).click();
    await expect(choice).toHaveValue("pc");
    await projectName.fill("На компьютере");
    await button("Закрыть создание проекта").click();
    await nav();
    await device.tap();
    await expect(device).toBeChecked();
    await expect(drawer.locator('[data-project-id="project"]')).toHaveCount(0);
    await expect(drawer.locator('[data-project-id="owner"]')).toBeVisible();
    for (const width of [320, 375, 440, 390]) {
      await page.setViewportSize({ width, height: 844 });
      await checkSwitch();
      if (width === 440) await expect(drawer.locator(".nav-settings-label")).toBeVisible();
      await shot("server-" + width);
      if (width === 440) {
        for (const [theme, themeVariant, caseColor] of [
          ["crt-green", "green", "purple"],
          ["hitech-2000s", "dark", "white"],
          ["organizer", "light", "mint"],
          ["classic-dark", "dark", "graphite"],
        ]) {
          await page.evaluate(
            ([theme, themeVariant, caseColor]) =>
              Object.assign(document.documentElement.dataset, { theme, themeVariant, caseColor }),
            [theme, themeVariant, caseColor],
          );
          await checkSwitch();
          await shot("server-" + theme);
        }
        await page.evaluate(() =>
          Object.assign(document.documentElement.dataset, {
            theme: "crt-green",
            themeVariant: "green",
            caseColor: "purple",
          }),
        );
      }
      await page.evaluate(() =>
        document.documentElement.style.setProperty("--user-text-scale", "1.4"),
      );
      await checkSwitch();
      await page.evaluate(() => document.documentElement.style.removeProperty("--user-text-scale"));
    }
    await button("Закрыть проекты").click();
    await expect(page.getByText(/Файлы и команды останутся на сервере/)).toBeVisible();
    await expect(page.locator(".header-project[data-server] svg")).toBeVisible();
    assert.equal(created.length, 0);
    assert.equal(pcDone, false);
    await shot("workspace");
    await button("Создать диалог").click();
    await expect(editor).toBeVisible();
    await expect(editor).toHaveValue("");
    await editor.fill("Работа на сервере");
    await editor.blur();
    assert.equal(created.length, 1);
    assert.equal(created[0].cwd, workspace);
    await button("Файлы проекта").click();
    const files = page.getByRole("dialog", { name: "Файлы проекта" });
    await expect(files.locator('[data-file-path="server.txt"]')).toBeVisible();
    await button("Закрыть файлы").click();
    await nav();
    await expect(drawer.locator(".server-shortcut")).toHaveCount(0);
    await button("Создать проект").click();
    await page.getByRole("button", { name: /Новый проект.*Новая папка/ }).click();
    await expect(choice).toHaveValue("hub-host");
    await expect(projectName).toHaveValue("");
    await projectName.fill("На сервере");
    await expect(page.getByText(/Проект сохранится на сервере/)).toBeVisible();
    await choice.selectOption("pc");
    await expect(page.getByText(/Проект сохранится на сервере/)).toHaveCount(0);
    await choice.selectOption("hub-host");
    await expect(page.getByText(/Проект сохранится на сервере/)).toBeVisible();
    await shot("project");
    await page.keyboard.press("Escape");
    await expect(choice).toBeHidden();
    pcDone = true;
    blocked.resolve();
    await expect(editor).toHaveValue("Работа на сервере");
    await nav();
    await device.focus();
    await device.press("Space");
    await expect(device).not.toBeChecked();
    await expect(drawer.locator('[data-project-id="project"]')).toBeVisible();
    await button("Закрыть проекты").click();
    await expect(editor).toHaveValue("Черновик на выключенном ПК");
    await nav();
    await device.click();
    await expect(device).toBeChecked();
    await button("Закрыть проекты").click();
    await expect(editor).toHaveValue("Работа на сервере");
    await page.setViewportSize({ width: 1366, height: 890 });
    await expect(device).toBeVisible();
    await checkSwitch();
    await shot("server-wide");
    const primary = await page.evaluate(() =>
      /Mac|iPhone|iPad/.test(navigator.platform) ? "Meta" : "Control",
    );
    const command = async (name) => {
      await page.keyboard.press(primary + "+k");
      const menu = page.getByRole("dialog", { name: "Поиск и команды", exact: true });
      const input = menu.getByRole("combobox");
      await input.fill(name);
      await expect(menu.getByRole("option", { name, exact: true })).toBeVisible();
      await input.press("Enter");
      await expect(menu).toBeHidden();
    };
    await command("Работать на компьютере");
    await expect(device).not.toBeChecked();
    await expect(editor).toHaveValue("Черновик на выключенном ПК");
    await command("Работать на сервере");
    await expect(device).toBeChecked();
    await expect(editor).toHaveValue("Работа на сервере");
    await device.click();
    await expect(editor).toHaveValue("Черновик на выключенном ПК");
    await device.click();
    await expect(editor).toHaveValue("Работа на сервере");
    await expect
      .poll(() => requests.filter((r) => r === "PATCH /api/preferences").length)
      .toBeGreaterThan(0);
    await page.reload();
    await expect(device).toBeChecked();
    await expect(editor).toHaveValue("Работа на сервере");
    const restoredSetup = async (machine, title) => {
      await button("Создать проект").click();
      await expect(choice).toHaveValue(machine);
      await expect(projectName).toHaveValue(title);
      await button("Закрыть создание проекта").click();
      await expect(choice).toBeHidden();
    };
    const settings = async (id) => {
      await button("Настройки").click();
      const select = page.locator(".settings-quick .settings-machine-choice select");
      await expect(select).toHaveValue(id);
      if (id === "hub-host") await select.selectOption("pc");
      await button("Закрыть настройки").click();
      await expect(select).toBeHidden();
    };
    const panel = async (id) => {
      const before = requests.length;
      const probes = f.probes.length;
      await button("Открыть устройства").click();
      const select = page.getByRole("combobox", { name: "Устройство", exact: true });
      await expect(select).toHaveValue(id);
      if (id) {
        // A new read may be served by that device's 15-second snapshot cache.
        await expect(page.locator(".device-os small:visible")).toHaveText(id + " · x86_64");
        const snapshots = requests.slice(before).filter((r) => r.endsWith("/snapshot"));
        assert.ok(snapshots.length > 0);
        assert.ok(snapshots.every((r) => r === "GET /api/devices/" + id + "/snapshot"));
        assert.ok(f.probes.includes(id) && f.probes.slice(probes).every((d) => d === id));
      } else {
        await expect(page.getByText(/Рабочее устройство недоступно/)).toBeVisible();
      }
      await button("Закрыть устройства").click();
      await expect(select).toBeHidden();
      assert.equal(f.processes.length, 0);
    };
    await settings("hub-host");
    await panel("hub-host");
    await restoredSetup("hub-host", "На сервере");
    await device.click();
    await expect(editor).toHaveValue("Черновик на выключенном ПК");
    await settings("pc");
    await panel("pc");
    await restoredSetup("pc", "На компьютере");
    await device.click();
    await expect(editor).toHaveValue("Работа на сервере");
    await settings("hub-host");
    const oldProbes = f.probes.length;
    privateHost.id = "other";
    await panel("");
    assert.equal(f.probes.length, oldProbes);
    privateHost.id = "hub-host";
    await page.setViewportSize({ width: 390, height: 844 });
    await nav();
    await button("Открыть Remote").click();
    const remote = page.getByRole("application").filter({ visible: true }).first();
    await expect(remote).toHaveAttribute("data-ready", "true");
    assert.equal(
      await page.evaluate(() => new URL(window.remoteUrls.at(-1)).pathname),
      "/api/projects/owner/remote",
    );
    await page.setViewportSize({ width: 844, height: 390 });
    await shot("landscape");

    // A server can be the only execution machine while Devices still has
    // another terminal-only connection. Never inherit that terminal as a target.
    await page.route(/\/api\/(machines|projects)(?:\?.*)?$/, async (route) => {
      const response = await route.fetch();
      const body = await response.json();
      if (body.machines) body.machines = body.machines.filter((m) => m.ownerServer);
      if (body.projects) body.projects = body.projects.filter((p) => p.ownerServer);
      await route.fulfill({ response, json: body });
    });
    await page.setViewportSize({ width: 440, height: 956 });
    await page.reload();
    await expect(editor).toHaveValue("Работа на сервере");
    await nav();
    await expect(drawer.locator('[data-project-id="owner"]')).toBeVisible();
    await expect(device).toHaveCount(0);
    await panel("hub-host");
    assert.ok(!requests.some((r) => r.startsWith("POST ") && r.endsWith("/turns")));
    assert.equal(created.length, 1);
    assert.equal(
      requests.some((r) => r.startsWith("POST /api/project-setup")),
      false,
    );
    assert.equal(
      f.calls.filter((r) => r.method === "thread/resume" || r.method === "turn/start").length,
      0,
    );
    assert.deepEqual(errors, []);
    console.log(
      type.name(),
      "owner server offline startup, private drafts, file source, setup, exact remote passed",
    );
  } catch (e) {
    await shot("failed").catch(() => {});
    console.error(
      requests.filter((r) => /\/threads\?|\/projects\?|\/status$/.test(r)).slice(-8),
      errors,
    );
    throw e;
  } finally {
    blocked.resolve();
    await browser.close();
    f.app.server.closeAllConnections();
    await f.close();
    await rm(root, { recursive: true, force: true });
  }
}
