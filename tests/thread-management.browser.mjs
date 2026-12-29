import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { chromium, expect, webkit } from "@playwright/test";
import { inventoryReply } from "./native-inventory.fixture.mjs";
import { managedFixture } from "./thread-management.fixture.mjs";

const out = ".local/qa-thread-management";
await mkdir(out, { recursive: true });
for (const type of [chromium, webkit]) {
  const origin = "http://127.0.0.1:18973";
  const f = await managedFixture(origin);
  f.store.setPreferences({
    projectId: "project",
    threadId: f.id,
    machineClients: { pc: "web" },
    view: "chat",
    theme: "crt-green",
  });
  const original = f.rpc.request.bind(f.rpc);
  f.rpc.request = async (m, p) =>
    m !== "skills/list" ? (inventoryReply(m, p) ?? original(m, p)) : original(m, p);
  const browser = await type.launch();
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    serviceWorkers: "block",
    reducedMotion: "reduce",
  });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const shot = (tag) =>
    page.screenshot({ path: out + "/" + type.name() + "-" + tag + ".png", animations: "disabled" });
  const dlg = page.getByRole("dialog", { name: "Инструменты Codex" });
  const button = (name, scope = dlg) => scope.getByRole("button", { name, exact: true });
  const palette = page.getByRole("dialog", { name: "Поиск и команды" });
  const search = async (term, title) => {
    await page.keyboard.press("Control+k");
    await palette.getByRole("combobox").fill(term);
    const opt = palette.getByRole("option", { name: title, exact: true });
    await expect(opt).toBeVisible();
    await shot("search-" + term);
    await opt.click();
    await expect(palette).toBeHidden();
    await expect(dlg).toBeVisible();
  };
  const more = () => button("Другие инструменты Codex").click();
  const close = async () => {
    await page.keyboard.press("Escape");
    await expect(dlg).toBeHidden();
  };
  try {
    await f.app.listen({ port: 18973, host: "127.0.0.1" });
    const [name, value] = f.headers.cookie.split("=");
    await page.context().addCookies([{ name, value, url: origin, httpOnly: true }]);
    await page.goto(origin);
    const editor = page.getByRole("textbox", { name: "Сообщение Codex" });
    await editor.fill("Сохрани этот черновик");
    await editor.blur();
    await button("Инструменты Codex", page).click();
    await more();
    await shot("more");
    await button("Группы чатов").click();
    await button("Создать группу").click();
    await dlg.getByRole("textbox", { name: "Название группы" }).fill("Путевые заметки");
    await shot("create");
    await button("Создать").click();
    await button("Перенести чат").click();
    await expect(dlg.getByRole("status")).toContainText("Путевые заметки");
    await expect(dlg.getByRole("combobox")).toHaveValue(f.native.source.section.id);
    await shot("groups");
    await close();
    await button("Открыть проекты", page).click();
    await expect(page.locator(".nav-scroll:visible").first()).toContainText("Путевые заметки");
    await button("Закрыть проекты", page).click();
    await search("timeline", "Недавние запросы");
    await expect(dlg).toContainText("Первый тестовый запрос");
    await expect(dlg).not.toContainText("PRIVATE_COMMAND");
    await dlg.getByLabel("Фильтр по ходу работы").selectOption("edits");
    await expect(dlg).toContainText("Правок 2");
    await expect(dlg).not.toContainText("Другой запрос");
    await shot("recent");
    await close();
    await search("tags", "Ветки и метки чата");
    await dlg.getByLabel("Новая метка").fill("Путешествия");
    await button("Добавить").click();
    await button("путешествия").click();
    await expect(dlg).toContainText("других доступных чатов");
    await shot("topics");
    await button("Снять метку «путешествия»").click();
    await button("Снять метку", dlg.getByRole("group")).click();
    await expect(dlg).toContainText("Метка снята с этого чата.");
    await close();
    await search("skills", "Мои навыки");
    await expect(dlg).toContainText("mobile-checks");
    await button("Отключить").click();
    await shot("confirmation");
    await button("Отключить", dlg.getByRole("group")).click();
    await expect(dlg).toContainText("Навык выключен");
    await expect(button("Включить")).toBeEnabled();
    await close();
    await search("memory", "Память чата");
    await expect(dlg).toContainText("Запомнить настройки редактора");
    await button("Отключить память").click();
    await button("Отмена").click();
    assert.equal(
      f.state.calls.some(([m]) => m === "thread/memoryMode/set"),
      false,
    );
    await more();
    await button("Фоновые процессы").click();
    await expect(dlg).toContainText("PID 123");
    await expect(dlg).not.toContainText("PRIVATE_ARGUMENT");
    await expect(button("Остановить")).toBeDisabled();
    for (const [width, height] of [
      [320, 650],
      [844, 390],
      [1280, 800],
    ]) {
      await page.setViewportSize({ width, height });
      await expect
        .poll(() =>
          dlg.evaluate(
            (el) =>
              el.scrollWidth <= el.clientWidth + 2 &&
              el.getBoundingClientRect().bottom <= innerHeight + 2,
          ),
        )
        .toBe(true);
      await shot("processes-" + width);
    }
    await close();
    await search("review", "Проверка кода");
    await expect(dlg.locator('[data-tool="review"]')).toBeVisible();
    await close();
    await expect(editor).toHaveValue("Сохрани этот черновик");
    for (const m of ["thread/resume", "turn/start", "review/start", "turn/steer"])
      assert.equal(f.requests(m).length, 0, m);
    assert.deepEqual(errors, []);
    console.log(
      type.name(),
      "verified native tools, scoped navigation, group move, palette, skills, memory, background jobs and draft",
    );
  } catch (e) {
    await shot("failure");
    throw e;
  } finally {
    await browser.close();
    await f.close();
  }
}
