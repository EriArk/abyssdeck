import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { chromium, expect as playwrightExpect, webkit } from "@playwright/test";
import { HubError } from "../packages/shared/dist/index.js";
import { handoffFixture } from "./handoff-fixture.mjs";

const expect = playwrightExpect.configure({ timeout: 15000 });
const port = Number(process.env.ABYSSDECK_TEST_QUEUE_PORT ?? 23876);
const origin = `http://127.0.0.1:${port}`;
const out = ".local/qa-queue-reorder";
const submission = (id, text) => ({
  id,
  clientUserMessageId: randomUUID(),
  input: [{ type: "text", text }],
});
const palettes = [
  ["crt-green", "green", 320, 568],
  ["crt-green", "green", 440, 956],
  ["crt-green", "green", 440, 552],
  ["organizer", "light", 375, 812],
  ["hitech-2000s", "light", 390, 844],
  ["classic-dark", "dark", 768, 1024],
  ["crt-green", "light", 1024, 768],
  ["organizer", "dark", 1280, 800],
  ["hitech-2000s", "dark", 1366, 1024],
  ["classic-dark", "light", 844, 390],
  ["crt-green", "dark", 568, 320],
];

async function checkLayout(queue) {
  await expect
    .poll(() =>
      queue.evaluate((root) => {
        const list = root.querySelector(".queue-scroll");
        if (!list || list.clientHeight < 44) return ["queue clipped"];
        const issues = [];
        const pane = root.closest(".chat-pane");
        if (
          pane &&
          pane.scrollHeight > pane.clientHeight + 2 &&
          !["auto", "scroll"].includes(getComputedStyle(pane).overflowY)
        )
          issues.push(["composer clipped", pane.scrollHeight, pane.clientHeight]);
        for (const el of [
          root,
          ...root.querySelectorAll(
            ".queue-scroll, .queue-item, .queue-actions, .queue-files, .queue-copy, .queue-text, button",
          ),
        ]) {
          if (!el.clientWidth) continue;
          if (el.scrollWidth > el.clientWidth + 2)
            issues.push([el.className, "overflow", el.scrollWidth, el.clientWidth]);
          if (el.matches("button") && (el.offsetWidth < 44 || el.offsetHeight < 44))
            issues.push([el.className, "target", el.offsetWidth, el.offsetHeight]);
        }
        return issues;
      }),
    )
    .toEqual([]);
}

await mkdir(out, { recursive: true });
for (const [name, engine] of [
  ["chromium", chromium],
  ["webkit", webkit],
]) {
  if (["chromium", "webkit"].includes(process.env.BROWSER) && process.env.BROWSER !== name)
    continue;
  const f = await handoffFixture(origin);
  const browser = await engine.launch();
  let gate, readGate;
  let waitingForRead = false;
  try {
    const { thread, store, sessions, rpc } = f;
    sessions.catalog.history = async (t) => ({ ...store.history(t.id), nextBefore: null });
    sessions.catalog.syncThreads = async () => {};
    const other = store.createThread("project", randomUUID(), "Соседний чат");
    store.setPreferences({
      projectId: "project",
      threadId: thread.id,
      view: "chat",
      theme: "organizer",
      machineClients: { pc: "web" },
    });
    await sessions.startTurn(thread.id, "Проверь сборку проекта");
    const turn = store.thread(thread.id).activeTurnId;
    const a = submission("a", "Обнови примеры.");
    const b = submission("b", "Сравни результаты с прошлой версией.");
    const c = submission("c", `Проверь длинный путь /${"проекты/".repeat(32)}итоги.txt`);
    let native = [a, b, c];
    const neighbor = submission("a", "Другая очередь");
    const receipt = store.db.prepare("INSERT INTO queue_transfers VALUES(?,?,?,?)");
    for (const [q, state] of [
      [a, "queued"],
      [c, "queued"],
      [submission("consumed", "Подготовь список."), "queued"],
      [submission("lost", "Уточнение"), "unknown"],
    ])
      receipt.run(thread.id, q.id, JSON.stringify(q), state);
    const file = await sessions.attachments.put(
      thread.id,
      `${"документ".repeat(10)}.txt`,
      Buffer.from("local"),
    );
    sessions.attachments.bind(thread.id, c.clientUserMessageId, [file]);
    const request = rpc.request.bind(rpc);
    const moves = [],
      writes = [],
      errors = [];
    let stale = false,
      lose = false,
      unsupported = false;
    rpc.request = async (method, params) => {
      if (!method.startsWith("thread/queue/")) return request(method, params);
      f.calls.push({ method, params });
      if (method === "thread/queue/list") {
        if (readGate && params.threadId === thread.codexThreadId) {
          waitingForRead = true;
          await readGate.promise;
        }
        return {
          data: structuredClone(
            params.threadId === thread.codexThreadId
              ? native
              : params.threadId === other.codexThreadId
                ? [neighbor]
                : [],
          ),
        };
      }
      assert.equal(params.threadId, thread.codexThreadId);
      if (method === "thread/queue/reorder") {
        moves.push(params);
        if (gate) await gate.promise;
        if (unsupported) throw new HubError(501, "CODEX_METHOD_UNSUPPORTED", "Unsupported");
        const byId = new Map(native.map((q) => [q.id, q]));
        assert.deepEqual(params.queuedSubmissionIds.toSorted(), [...byId.keys()].sort());
        native = params.queuedSubmissionIds.map((id) => byId.get(id));
        if (lose) throw new HubError(504, "CODEX_REQUEST_TIMEOUT", "Lost queue ACK");
        return {};
      }
      if (method === "thread/queue/update") {
        const item = native.find((q) => q.id === params.queuedSubmissionId);
        item.input = params.input;
        return { queuedSubmission: item };
      }
      assert.fail(`Unexpected native mutation ${method}`);
    };
    await f.app.listen({ host: "127.0.0.1", port });
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      serviceWorkers: "block",
      reducedMotion: "reduce",
    });
    const [cookieName, value] = f.headers.cookie.split("=");
    await context.addCookies([{ name: cookieName, value, url: origin, httpOnly: true }]);
    const page = await context.newPage();
    page.on("pageerror", (e) => errors.push(e.message));
    await page.route(`**/api/threads/${thread.id}/queue/reorder`, async (route) => {
      const req = route.request();
      writes.push({ key: req.headers()["idempotency-key"], body: req.postDataJSON() });
      // A second client reorders the exact same IDs after this page chose a move.
      if (stale) {
        native = [c, b, a];
        stale = false;
      }
      await route.continue();
    });
    await page.goto(origin);
    const queue = page.locator(".message-queue");
    const composer = page.getByRole("textbox", { name: "Сообщение Codex" });
    const row = (id) => queue.locator(`[data-queue-id="${id}"]`);
    const button = (id, label) => row(id).getByRole("button", { name: label, exact: true });
    const up = (id) => button(id, "Переместить выше");
    const down = (id) => button(id, "Переместить ниже");
    const order = async (...ids) =>
      expect
        .poll(() =>
          queue
            .locator(".queue-item:has(.queue-position)")
            .evaluateAll((rows) => rows.map((el) => el.dataset.queueId)),
        )
        .toEqual(ids);
    const refresh = () =>
      page.evaluate(
        (id) => window.dispatchEvent(new CustomEvent("codex-queue-changed", { detail: id })),
        thread.id,
      );
    const draft = "Сохрани этот черновик";
    await order("a", "b", "c");
    await composer.fill(draft);
    await composer.blur();
    await expect(up("a")).toBeDisabled();
    await expect(down("c")).toBeDisabled();
    await expect(row("consumed")).toContainText("Принято Codex");
    await expect(row("consumed").locator("button")).toHaveCount(0);
    await expect(row("lost").locator(".queue-move")).toHaveCount(0);
    await expect(button("lost", "Вернуть в очередь")).toBeEnabled();
    await expect(button("a", "Steer")).toBeEnabled();
    for (const [theme, variant, width, height] of palettes) {
      await page.setViewportSize({ width, height });
      await page.evaluate(
        async ([family, mode]) => {
          document.documentElement.dataset.theme = family;
          document.documentElement.dataset.themeVariant = mode;
          document.documentElement.style.colorScheme = mode === "light" ? "light" : "dark";
          await document.fonts.ready;
        },
        [theme, variant],
      );
      await expect(page.locator("html")).toHaveAttribute(
        "data-chat-height",
        height <= 540 ? "short" : "normal",
      );
      await checkLayout(queue);
      await queue.scrollIntoViewIfNeeded();
      await page.screenshot({
        path: `${out}/${name}-${width}-${height}-${theme}-${variant}.png`,
        animations: "disabled",
      });
      await composer.scrollIntoViewIfNeeded();
      await expect(composer).toBeInViewport();
    }
    await page.setViewportSize({ width: 320, height: 568 });
    await button("c", "Показать сообщение целиком").tap();
    await expect(row("c").locator(".queue-text")).toHaveAttribute("data-expanded", "true");
    await button("c", "Свернуть текст").tap();
    await expect(row("c").locator(".queue-files")).toContainText(file.name);

    gate = Promise.withResolvers();
    await down("a").tap();
    await expect.poll(() => moves.length).toBe(1);
    await expect(up("b")).toBeDisabled();
    await expect(button("c", "Изменить сообщение")).toBeDisabled();
    await expect(button("a", "Steer")).toBeDisabled();
    await order("a", "b", "c");
    readGate = Promise.withResolvers();
    gate.resolve();
    gate = undefined;
    await expect.poll(() => waitingForRead).toBe(true);
    await order("a", "b", "c");
    await expect(up("b")).toBeDisabled();
    await expect(button("c", "Изменить сообщение")).toBeDisabled();
    readGate.resolve();
    readGate = undefined;
    await order("b", "a", "c");
    assert.deepEqual(moves[0], {
      threadId: thread.codexThreadId,
      queuedSubmissionIds: ["b", "a", "c"],
    });
    assert.deepEqual(Object.keys(writes[0].body).sort(), ["orderRevision", "queuedSubmissionIds"]);
    assert.match(writes[0].body.orderRevision, /^[\da-f]{64}$/);
    await expect(up("a")).toBeEnabled();
    await up("a").press("Enter");
    await order("a", "b", "c");
    await expect(down("a")).toBeFocused();
    await expect(row("a")).toHaveAttribute("aria-label", "Позиция 1 из 3");

    stale = true;
    await down("a").tap();
    await expect(queue.getByRole("alert")).toContainText("Очередь изменилась");
    await order("c", "b", "a");
    assert.equal(moves.length, 2, "a stale client never replaces the newer order");
    lose = true;
    await up("a").tap();
    await expect(queue.getByRole("alert")).toContainText("Изменение порядка не подтверждено");
    await order("c", "a", "b");
    lose = false;
    await refresh();
    await expect(composer).toHaveValue(draft);
    assert.equal(moves.length, 3, "lost acknowledgement only triggers a read");

    const editor = queue.getByRole("textbox", { name: "Изменить сообщение в очереди" });
    await button("b", "Изменить сообщение").tap();
    await editor.fill("Локальная правка");
    await queue.locator(".queue-heading").tap();
    await expect(editor).toBeHidden();
    await queue.locator(".queue-heading").tap();
    await expect(editor).toHaveValue("Локальная правка");
    await up("a").tap();
    await expect(row("a")).toHaveAttribute("aria-label", "Позиция 1 из 3");
    await expect(editor).toHaveValue("Локальная правка");
    b.input[0].text = "Правка на другом устройстве";
    await refresh();
    await expect(queue.locator(".queue-editor")).toContainText("Сообщение изменилось");
    await expect(editor).toHaveValue("Локальная правка");
    await expect(button("b", "Сохранить")).toBeDisabled();
    await button("b", "Отмена").tap();
    await expect(row("b").locator(".queue-text")).toHaveText(b.input[0].text);
    await button("b", "Изменить сообщение").tap();
    await editor.fill("Проверенная правка");
    await button("b", "Сохранить").tap();
    await expect(row("b").locator(".queue-text")).toHaveText("Проверенная правка");

    // Responses from an old queue must not land on a chat with the same row ID.
    await page.setViewportSize({ width: 1366, height: 1024 });
    const select = async (id) => {
      await expect(page.locator(".desktop-nav")).toBeVisible();
      const folder = page.locator('.nav-project[data-project-id="project"]:visible');
      await expect(folder).toBeVisible();
      if ((await folder.getAttribute("aria-expanded")) === "false") await folder.click();
      await page.locator(`[data-thread-id="${id}"]`).filter({ visible: true }).first().click();
      await expect.poll(() => store.preferences().threadId).toBe(id);
    };
    gate = Promise.withResolvers();
    await down("a").click();
    await expect.poll(() => moves.length).toBe(5);
    await select(other.id);
    await expect(queue.locator(".queue-text")).toHaveText("Другая очередь");
    await expect(queue.locator(".queue-move")).toHaveCount(0);
    await composer.fill("Другой черновик");
    gate.resolve();
    gate = undefined;
    await expect.poll(() => native.map((q) => q.id)).toEqual(["c", "a", "b"]);
    await expect(queue.locator(".queue-text")).toHaveText("Другая очередь");
    await expect(composer).toHaveValue("Другой черновик");
    await select(thread.id);
    await order("c", "a", "b");
    await expect(composer).toHaveValue(draft);
    unsupported = true;
    await up("a").click();
    await expect(queue.getByRole("alert")).toContainText("не поддерживает");
    await expect(queue.locator(".queue-move")).toHaveCount(0);
    await expect(button("a", "Изменить сообщение")).toBeEnabled();
    await expect(button("a", "Steer")).toBeEnabled();
    assert.equal(writes.length, 7);
    assert.equal(new Set(writes.map((w) => w.key)).size, writes.length);
    for (const { key } of writes) assert.match(key, /^[\da-f-]{36}$/);
    assert.equal(store.thread(thread.id).activeTurnId, turn);
    assert.equal(f.calls.filter((c) => c.method === "turn/start").length, 1);
    assert(
      !f.calls.some((c) =>
        [
          "thread/queue/add",
          "thread/queue/delete",
          "thread/queue/start",
          "turn/steer",
          "turn/interrupt",
        ].includes(c.method),
      ),
    );
    assert.deepEqual(errors, []);
    console.log(
      name,
      "native queue order, touch and keyboard moves, stale and lost replies, drafts, nine palettes PASS",
    );
    f.finishTurn();
  } finally {
    gate?.resolve();
    readGate?.resolve();
    await browser.close();
    await f.close();
  }
}
