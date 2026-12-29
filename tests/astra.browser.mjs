import assert from "node:assert/strict";
import { chromium, expect, webkit } from "@playwright/test";
import { handoffFixture } from "./handoff-fixture.mjs";

for (const type of [chromium, webkit]) {
  const origin = "http://127.0.0.1:18961";
  const f = await handoffFixture(origin);
  const original = f.rpc.request.bind(f.rpc);
  f.rpc.request = async (method, params) => {
    const result = await original(method, params);
    if (method === "model/list") {
      const model = result.data[0];
      model.displayName = "GPT-6.3-Astra";
      model.supportedReasoningEfforts.push({ reasoningEffort: "persistent" });
      model.serviceTiers = [{ id: "priority", name: "Fast" }];
    }
    return result;
  };
  let cancelled = false;
  f.rpc.searchThreads = async (params, signal, receive) => {
    receive([
      { thread: { id: f.thread.codexThreadId, cwd: "C:/Project" }, snippet: "Исходный запрос" },
    ]);
    await new Promise((resolve) => {
      const timer = setTimeout(resolve, 10000);
      signal.addEventListener(
        "abort",
        () => {
          cancelled = true;
          clearTimeout(timer);
          resolve();
        },
        { once: true },
      );
    });
    return {};
  };
  await f.release();
  await f.sessions.resume(f.thread.id);
  f.store.setPreferences({
    projectId: "project",
    threadId: f.thread.id,
    view: "chat",
    theme: "crt-green",
    machineClients: { pc: "web" },
  });
  const executablePath = type === chromium ? process.env.CHROMIUM_PATH : process.env.WEBKIT_PATH;
  const browser = await type.launch({ executablePath });
  try {
    await f.app.listen({ host: "127.0.0.1", port: 18961 });
    const context = await browser.newContext({
      viewport: { width: 393, height: 852 },
      hasTouch: true,
      serviceWorkers: "block",
    });
    const [name, value] = f.headers.cookie.split("=");
    await context.addCookies([{ name, value, url: origin, httpOnly: true }]);
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(origin);
    const effort = page.getByRole("combobox", { name: "Уровень размышления", exact: true });
    await effort.selectOption("persistent");
    const fast = page.getByRole("button", { name: /^Fast/ });
    await fast.click();
    await expect(fast).toHaveAttribute("aria-pressed", "true");
    await expect.poll(() => f.store.threadSettings(f.thread.id)?.fast).toBe(true);
    await page.reload();
    await expect(effort).toHaveValue("persistent");
    await expect(fast).toHaveAttribute("aria-pressed", "true");
    for (const width of [320, 393, 1280]) {
      await page.setViewportSize({ width, height: 852 });
      const rect = await fast.boundingBox();
      assert(rect.x >= 0 && rect.x + rect.width <= width + 1);
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      if (width === 393 && process.env.ABYSS_QA_DIR)
        await page.screenshot({ path: process.env.ABYSS_QA_DIR + "/" + type.name() + ".png" });
    }
    await fast.click();
    await expect.poll(() => f.store.threadSettings(f.thread.id)?.fast).toBe(false);
    await page.getByRole("combobox", { name: "Модель Codex", exact: true }).selectOption("qa-text");
    await expect(fast).toHaveCount(0);
    await expect(effort).toHaveValue("low");
    await page.setViewportSize({ width: 393, height: 852 });
    await page.getByRole("button", { name: "Открыть проекты", exact: true }).click();
    await page.getByRole("button", { name: /^Поиск и команды/ }).click();
    const palette = page.getByRole("dialog", { name: "Поиск и команды" });
    const everywhere = palette.getByRole("button", { name: "Везде", exact: true });
    await everywhere.click();
    await expect(everywhere).toHaveAttribute("aria-pressed", "true");
    await palette.getByRole("combobox").fill("запрос");
    await palette.getByRole("option", { name: /поиск по содержимому/ }).click();
    const modal = page.getByRole("dialog", { name: "Поиск по содержимому" });
    await expect(modal.getByRole("combobox", { name: "Где искать" })).toHaveValue("all");
    await expect(modal.getByText("Исходный запрос")).toBeVisible();
    await modal.getByRole("button", { name: "Остановить", exact: true }).click();
    await expect.poll(() => cancelled).toBe(true);
    assert.deepEqual(errors, []);
    assert(!f.calls.some((c) => c.method === "turn/start"));
    console.log(
      type.name(),
      "persistent, Fast, responsive layout and native stream cancellation passed",
    );
  } finally {
    await browser.close();
    await f.close();
  }
}
