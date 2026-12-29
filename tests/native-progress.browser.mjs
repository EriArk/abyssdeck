import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { chromium, expect as playwrightExpect, webkit } from "@playwright/test";
import { handoffFixture } from "./handoff-fixture.mjs";

const expect = playwrightExpect.configure({ timeout: 15000 });
const palettes = [
  ["organizer", "light", "green"],
  ["organizer", "dark", "red"],
  ["crt-green", "green", "green"],
  ["crt-green", "light", "silver"],
  ["crt-green", "dark", "graphite"],
  ["hitech-2000s", "light", "turquoise"],
  ["hitech-2000s", "dark", "white"],
  ["classic-dark", "dark", "blue"],
  ["classic-dark", "light", "purple"],
];
const port = 19463;
const origin = `http://127.0.0.1:${port}`;

for (const [engine, type] of [
  ["chromium", chromium],
  ["webkit", webkit],
]) {
  const f = await handoffFixture(origin);
  let browser;
  try {
    await f.release();
    await f.sessions.resume(f.thread.id);
    f.store.db.prepare("UPDATE threads SET origin='web' WHERE id=?").run(f.thread.id);
    f.store.setPreferences({
      projectId: "project",
      threadId: f.thread.id,
      view: "chat",
      theme: "organizer",
      machineClients: { pc: "web" },
    });
    const runtime = await f.sessions.runtime("project");
    const envelope = { threadId: f.thread.codexThreadId, turnId: "current" };
    const emit = (method, data) =>
      runtime.rpc.emit("notification", method, { ...envelope, ...data });
    const observe = (method, data) =>
      f.sessions.nativeWork.observe(f.thread, method, { ...envelope, ...data });
    emit("turn/started", { turn: { id: envelope.turnId } });
    f.sessions.emitEvent(
      f.thread.id,
      "user.message",
      { id: "request", text: "Проверь изменения" },
      envelope.turnId,
    );
    emit("turn/plan/updated", {
      plan: [{ step: `Проверить ${"длинное_имя_файла".repeat(14)}`, status: "inProgress" }],
    });
    emit("turn/diff/updated", { diff: "+Проверенное изменение" });
    const command = {
      type: "commandExecution",
      id: "cmd",
      command: "pnpm test",
      status: "inProgress",
    };
    emit("item/started", { item: command });
    emit("item/commandExecution/outputDelta", { itemId: command.id, delta: "begin\n" });
    const call = {
      type: "collabAgentToolCall",
      id: "call",
      tool: "spawnAgent",
      senderThreadId: envelope.threadId,
      receiverThreadIds: ["PRIVATE_A", "PRIVATE_A"],
      status: "completed",
      prompt: "PRIVATE_prompt",
      agentsStates: { PRIVATE_A: { status: "running", message: "PRIVATE_reply" } },
    };
    observe("item/completed", { item: call });
    observe("item/completed", {
      item: {
        type: "subAgentActivity",
        kind: "started",
        id: "notice",
        agentThreadId: "PRIVATE_B",
        agentPath: "PRIVATE_path",
      },
    });
    observe("item/started", {
      item: {
        ...call,
        id: "wait",
        tool: "wait",
        status: "inProgress",
        receiverThreadIds: ["PRIVATE_A", "PRIVATE_B"],
        agentsStates: { PRIVATE_A: { status: "running" }, PRIVATE_B: { status: "running" } },
      },
    });
    const run = {
      id: "call",
      scope: "turn",
      eventName: "preToolUse",
      handlerType: "command",
      status: "running",
      executionMode: "sync",
      statusMessage: "PRIVATE_message",
      entries: [{ text: "PRIVATE_output" }],
    };
    observe("hook/started", { run });
    const dir = `.local/qa-native-progress/${engine}`;
    await mkdir(dir, { recursive: true });
    await f.app.listen({ port, host: "127.0.0.1" });
    browser = await type.launch();
    const context = await browser.newContext({
      viewport: { width: 320, height: 640 },
      hasTouch: true,
      serviceWorkers: "block",
    });
    const [name, value] = f.headers.cookie.split("=");
    await context.addCookies([{ name, value, url: origin, httpOnly: true }]);
    const page = await context.newPage();
    const errors = [],
      logReads = [],
      writes = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("request", (request) => {
      const url = new URL(request.url());
      if (request.method() === "POST" && /\/(turns|queue)(\/|$)/.test(url.pathname))
        writes.push(url.pathname);
      if (url.pathname.endsWith("/commands/cmd") && !url.searchParams.has("download"))
        logReads.push(url.searchParams.get("turnId"));
    });
    await page.route("**/api/threads/*/resume", (route) =>
      route.fulfill({ json: f.store.thread(f.thread.id) }),
    );
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "clipboard", {
        value: {
          writeText: async (text) => {
            window.lastCopy = text;
          },
        },
      });
    });
    await page.goto(origin);
    const editor = page.getByRole("textbox", { name: "Сообщение Codex" });
    await editor.fill("Неотправленный черновик");
    await page.getByRole("button", { name: "Ход работы", exact: true }).tap();
    const panel = page.locator("#turn-details");
    const agents = panel.locator(".work-agents");
    const recent = panel.locator(".work-activity");
    await expect(agents.locator("summary")).toContainText("В работе 2");
    await expect(recent.locator(".work-action")).toHaveCount(3);
    await expect(panel).not.toContainText("PRIVATE");
    await agents.locator("summary").tap();
    await expect(agents.locator("li")).toHaveCount(2);
    observe("item/completed", {
      item: {
        type: "subAgentActivity",
        kind: "completed",
        id: "notice-2",
        agentThreadId: "PRIVATE_A",
        agentPath: "PRIVATE_path",
      },
    });
    observe("hook/completed", { run: { ...run, status: "blocked", durationMs: 85 } });
    await expect(recent).toContainText("Заблокировано");
    await expect(recent).toContainText("85 мс");
    await expect(agents).toHaveAttribute("open", "");
    await expect(agents.locator("li").first()).toContainText("Завершил работу");
    await expect(agents.locator("li").last()).toContainText("В работе");
    await expect(recent.locator(".work-action")).toHaveCount(3);
    await panel.screenshot({ path: `${dir}/agents.png`, animations: "disabled" });
    await agents.locator("summary").tap();
    await recent.locator(".work-earlier > summary").tap();
    await expect(recent.getByText("Запуск агента")).toBeVisible();
    await recent.locator(".work-earlier > summary").tap();
    await expect(panel.getByText("Запуск агента")).not.toBeVisible();
    assert.deepEqual(logReads, []);

    for (const [width, height] of [
      [320, 568],
      [375, 720],
      [390, 844],
      [844, 390],
      [768, 1024],
      [1024, 768],
      [1366, 1024],
    ]) {
      await page.setViewportSize({ width, height });
      await panel.scrollIntoViewIfNeeded();
      for (const [theme, variant, color] of palettes) {
        const metrics = await panel.evaluate(
          (node, [theme, themeVariant, caseColor]) => {
            Object.assign(document.documentElement.dataset, { theme, themeVariant, caseColor });
            node.scrollTop = 0;
            const overflow = Array.from(
              node.querySelectorAll("li,summary,.work-agent-heading,.work-action-main"),
            ).filter((el) => el.scrollWidth > el.clientWidth + 1);
            const targets = Array.from(node.querySelectorAll("summary,.copy-button")).filter(
              (el) => el.getClientRects().length && el.getBoundingClientRect().height < 43.9,
            );
            const box = node.getBoundingClientRect();
            return {
              page: document.documentElement.scrollWidth <= innerWidth,
              fits:
                box.left >= 0 &&
                box.right <= innerWidth &&
                node.scrollWidth <= node.clientWidth + 1,
              scrollable:
                node.scrollHeight > node.clientHeight &&
                box.height <= Math.min(innerHeight * 0.28, 240) + 1,
              overflow: overflow.map((el) => el.className),
              targets: targets.map((el) => el.textContent),
            };
          },
          [theme, variant, color],
        );
        assert.deepEqual(
          metrics,
          { page: true, fits: true, scrollable: true, overflow: [], targets: [] },
          `${engine} ${theme} ${variant} ${width} ${JSON.stringify(metrics)}`,
        );
        if (
          width === 320 ||
          (width === 844 && theme === "crt-green") ||
          (width === 768 && theme === "hitech-2000s") ||
          (width === 1366 && theme === "organizer")
        )
          await page.screenshot({
            path: `${dir}/${theme}-${variant}-${width}.png`,
            animations: "disabled",
          });
      }
    }
    await page.setViewportSize({ width: 360, height: 750 });
    await panel.getByRole("button", { name: "Копировать изменения" }).tap();
    assert.equal(await page.evaluate(() => window.lastCopy), "+Проверенное изменение");
    await panel.getByRole("button", { name: "Копировать команду" }).tap();
    assert.equal(await page.evaluate(() => window.lastCopy), command.command);
    const log = panel.locator(".command-output");
    await log.locator("summary").tap();
    await expect(log.locator("pre")).toHaveText("begin\n");
    emit("item/completed", {
      item: {
        ...command,
        status: "completed",
        exitCode: 0,
        aggregatedOutput: "finished\n",
      },
    });
    await expect(log.locator("pre")).toHaveText("finished\n");
    await expect(log.locator("summary")).toContainText("Код 0");
    await expect(log).toHaveAttribute("open", "");
    const reads = logReads.length;
    await log.getByRole("button", { name: "Скачать лог" }).tap();
    const viewer = page.getByRole("dialog", { name: "Просмотр файла" });
    await expect(viewer).toBeVisible();
    await expect(viewer).toContainText("finished");
    await page.keyboard.press("Escape");
    await expect(viewer).not.toBeVisible();
    for (let i = 0; i < 2; i++)
      await page.waitForResponse((response) => response.url().includes("/progress?turnId=current"));
    assert.equal(logReads.length, reads);
    await panel.screenshot({ path: `${dir}/command.png`, animations: "disabled" });

    // An identical native command ID on a new turn cannot borrow the old log or open state.
    envelope.turnId = "another";
    emit("turn/started", { turn: { id: envelope.turnId } });
    emit("item/started", { item: command });
    emit("item/commandExecution/outputDelta", { itemId: command.id, delta: "new-turn\n" });
    await expect(recent).toHaveCount(0);
    await expect(log).toHaveCount(1);
    await expect(log).not.toHaveAttribute("open", "");
    await log.locator("summary").tap();
    await expect(log.locator("pre")).toHaveText("new-turn\n");
    assert.equal(logReads.at(-1), "another");
    await expect(editor).toHaveValue("Неотправленный черновик");
    assert.deepEqual(errors, []);
    assert.deepEqual(writes, []);
    console.log(
      `${engine} · 9 palettes × 7 viewports, public agent/hook updates, exact logs and draft preserved`,
    );
  } finally {
    await browser?.close();
    await f.close();
  }
}
