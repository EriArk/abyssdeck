import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { chromium, expect, webkit } from "@playwright/test";
import { Notebook } from "../apps/hub/dist/notebook.js";
import { WorkspaceTasks } from "../apps/hub/dist/tasks.js";
import { handoffFixture } from "./handoff-fixture.mjs";

const origin = "http://127.0.0.1:19084";
const out = process.env.NOTEBOOK_OUTPUT ?? ".local/qa-notebook-surface";
const variants = [
  ["crt-green", "green", "graphite", 320, 568],
  ["organizer", "light", "green", 360, 740],
  ["hitech-2000s", "dark", "white", 390, 844],
  ["classic-dark", "light", "purple", 568, 320],
  ["crt-green", "light", "red", 844, 390],
  ["organizer", "dark", "yellow", 768, 1024],
  ["hitech-2000s", "light", "turquoise", 1024, 768],
  ["crt-green", "dark", "silver", 1280, 800],
  ["classic-dark", "dark", "blue", 1366, 1024],
];

function seed(f) {
  const scope = {
    client: "codex",
    projectId: "project",
    name: "Путеводитель по северному побережью · Иллюстрации и материалы для нового издания",
  };
  const title = "Обсуждение карты, условных обозначений и подписей к фотографиям";
  f.sessions.config.projects[0].name = scope.name;
  f.store.db.prepare("UPDATE threads SET origin='web', title=? WHERE id=?").run(title, f.thread.id);
  f.store.setPreferences({
    projectId: "project",
    threadId: f.thread.id,
    theme: "crt-green",
    view: "chat",
  });
  const notes = new Notebook(f.sessions);
  const tasks = new WorkspaceTasks(f.sessions);
  const link = {
    client: "codex",
    kind: "thread",
    projectId: "project",
    id: f.thread.id,
    threadId: f.thread.id,
    title,
  };
  const record = {
    scope,
    body: "Проверить названия старых улиц, приложить фотографии и обновить подписи на карте.",
    revision: 0,
    links: [
      { ...link, messageId: "m1" },
      { ...link, messageId: "m2" },
    ],
  };
  const note = notes.save(randomUUID(), {
    ...record,
    title: "Маршрут вдоль берега от старого маяка до городского причала и обратно через лесопарк",
  });
  f.store.db
    .prepare("UPDATE workspace_notes SET updatedAt = updatedAt - 10000 WHERE id=?")
    .run(note.id);
  for (let i = 0; i < 10; i++) {
    notes.save(randomUUID(), {
      ...record,
      title: i === 5 ? "А".repeat(120) : `Карта побережья · Лист №${i + 1}`,
      links: [],
    });
  }
  notes.pin(scope, link, true);
  tasks.save(randomUUID(), {
    ...record,
    title: "Проверить подписи на карте перед публикацией",
    status: "blocked",
    priority: 2,
    dueAt: "2024-02-29",
  });
  return note;
}

async function fit(panel, label) {
  const issues = await panel.evaluate((dialog) => {
    const issues = [];
    const viewport = window.visualViewport;
    const visible = (el) =>
      el.getClientRects().length && getComputedStyle(el).visibility === "visible";
    for (const el of [
      dialog,
      ...dialog.querySelectorAll(
        ".notebook-heading,.notebook-layout,.notebook-list,.notebook-row,.notebook-editor,.notebook-document,.notebook-mode,.notebook-save,.notebook-delete,.notebook-context,.task-fields,.notebook-links",
      ),
    ]) {
      if (visible(el) && el.scrollWidth > el.clientWidth + 1)
        issues.push(`${el.className} overflow ${el.scrollWidth} > ${el.clientWidth}`);
    }
    for (const el of dialog.querySelectorAll(
      'button:not(.window-resize-grip),select,input:not([type="checkbox"]:disabled),summary',
    )) {
      if (!visible(el)) continue;
      const box = el.getBoundingClientRect();
      const name = el.getAttribute("aria-label") || el.className;
      if (box.width < 43.5 || box.height < 43.5)
        issues.push(`${name} target ${box.width}×${box.height}`);
      if (!el.closest(".notebook-heading,.notebook-save,.notebook-delete")) continue;
      if (
        box.top < viewport.offsetTop - 1 ||
        box.bottom > viewport.offsetTop + viewport.height + 1 ||
        box.left < -1 ||
        box.right > innerWidth + 1
      )
        issues.push(`${name} outside visible viewport`);
    }
    return issues;
  });
  assert.deepEqual(issues, [], label);
}

for (const type of [chromium, webkit]) {
  const engine = type.name();
  const f = await handoffFixture(origin);
  const note = seed(f);
  const browser = await type.launch();
  const context = await browser.newContext({
    viewport: { width: 320, height: 568 },
    hasTouch: true,
    reducedMotion: "reduce",
    serviceWorkers: "block",
  });
  const [name, value] = f.headers.cookie.split("=");
  await context.addCookies([{ name, value, url: origin, httpOnly: true, sameSite: "Strict" }]);
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const panel = page.locator("dialog.personal-notebook[open]");
  const list = panel.locator(".notebook-list");
  const editor = panel.locator(".notebook-editor");
  const button = (name) => panel.getByRole("button", { name, exact: true });
  const viewport = async (width, height) => {
    await page.setViewportSize({ width, height });
    await page.evaluate(() => window.dispatchEvent(new Event("resize")));
    await expect
      .poll(() =>
        page.evaluate(() =>
          parseFloat(document.documentElement.style.getPropertyValue("--app-height")),
        ),
      )
      .toBe(height);
  };
  const open = async (label) => {
    await page.getByRole("button", { name: "Открыть проекты", exact: true }).click();
    await page
      .locator(".workspace-shortcuts:visible")
      .getByRole("button", { name: label, exact: true })
      .click();
    await expect(panel).toBeVisible();
  };
  const checkList = async (label) => {
    await expect(list.locator(".notebook-entry").first()).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    await expect(editor).toBeHidden();
    await fit(panel, label);
    await page.screenshot({ path: `${out}/${engine}-${label}-list.png` });
  };
  const checkThemes = async (module) => {
    for (const [theme, variant, caseColor, width, height] of variants) {
      await viewport(width, height);
      await page.evaluate(
        async ({ theme, variant, caseColor }) => {
          Object.assign(document.documentElement.dataset, {
            theme,
            themeVariant: variant,
            caseColor,
          });
          document.documentElement.style.colorScheme = variant === "light" ? "light" : "dark";
          await document.fonts.ready;
        },
        { theme, variant, caseColor },
      );
      const split = width >= 768 && height > 420;
      await expect(list).toBeVisible({ visible: split });
      await expect(editor).toBeVisible();
      await expect(panel.locator(".notebook-back")).toBeVisible({ visible: !split });
      await expect(panel.locator(".panel-divider")).toBeVisible({ visible: split });
      const id = `${engine}-${module}-${theme}-${variant}-${width}`;
      await fit(panel, id);
      await page.screenshot({ path: `${out}/${id}.png`, animations: "disabled" });
    }
  };
  try {
    await mkdir(out, { recursive: true });
    await f.app.listen({ host: "127.0.0.1", port: 19084 });
    await page.route("**/api/workspace/projects*", async (route) => {
      if (new URL(route.request().url()).searchParams.get("offset") === "100") {
        return route.fulfill({
          json: {
            items: [
              {
                scope: { client: "gpt", projectId: "project", name: note.scope.name },
                availability: "archived",
              },
            ],
            nextOffset: null,
          },
        });
      }
      const response = await route.fetch();
      return route.fulfill({ response, json: { ...(await response.json()), nextOffset: 100 } });
    });
    await page.goto(origin);
    const chat = page.getByRole("textbox", { name: "Сообщение Codex" });
    await chat.fill("Не отправлять этот черновик");
    await open("Заметки");
    await checkList("notes");
    const item = list.locator(".notebook-entry").filter({ hasText: "Маршрут" });
    await item.scrollIntoViewIfNeeded();
    const position = await list.evaluate((el) => el.scrollTop);
    assert(position > 0);
    await item.tap();
    await button("К списку заметок").tap();
    await expect(list).toBeVisible();
    assert(Math.abs((await list.evaluate((el) => el.scrollTop)) - position) < 2);
    await item.tap();
    const body = panel.getByRole("textbox", { name: "Текст заметки" });
    await expect(body).toHaveValue(note.body);
    const project = editor.getByRole("combobox", { name: "Проект заметки" });
    await project.selectOption("load-more");
    await expect(project.locator('option[value="gpt:project"]')).toContainText("GPT · Архив");
    await expect(project).toHaveValue("codex:project");
    await expect(editor.locator(".notebook-save .notebook-status")).toHaveText("Сохранено");
    // A link to the conversation itself is distinct from the two captured message links.
    await panel.locator(".notebook-links .notebook-context").tap();
    await expect(panel.locator(".notebook-links > div")).toHaveCount(3);
    await body.fill(
      "# Решение\n\nНачинаем прогулку у маяка. Городской причал будет виден с набережной.\n\n## На карте\n\n- Смотровая площадка\n- Спуск к воде\n- Вход в лесопарк",
    );
    await body.evaluate((el) => el.setSelectionRange(2, 9));
    await button("Просмотр").tap();
    await expect(panel.getByRole("heading", { name: "Решение" })).toBeVisible();
    await button("Текст").tap();
    assert.deepEqual(await body.evaluate((el) => [el.selectionStart, el.selectionEnd]), [2, 9]);
    await panel.locator(".notebook-document").evaluate((el) => {
      el.scrollTop = 0;
    });
    await list.evaluate((el) => {
      el.scrollTop = 0;
    });
    await checkThemes("notes");
    // A resized desktop window has the same reversible narrow layout as a phone.
    const grip = panel.locator('.window-resize-grip[data-direction="se"]');
    const box = await grip.boundingBox();
    await page.mouse.move(box.x + 8, box.y + 8);
    await page.mouse.down();
    await page.mouse.move(box.x - 480, box.y + 8, { steps: 4 });
    await page.mouse.up();
    await expect(list).toBeHidden();
    await expect(button("К списку заметок")).toBeVisible();
    await grip.press("Home");
    await expect(list).toBeVisible();
    await expect(body).toHaveValue(/^# Решение/);
    await viewport(320, 568);
    await button("Удалить заметку").tap();
    await fit(panel, "delete confirmation");
    await button("Отмена").tap();
    await button("Закрыть заметки").tap();
    assert.equal(new Notebook(f.sessions).get(note.id).revision, 1);
    const gate = Promise.withResolvers();
    let pending = false;
    await page.route(
      /\/api\/workspace\/tasks\?/,
      async (route) => {
        pending = true;
        await gate.promise;
        await route.continue();
      },
      { times: 1 },
    );
    try {
      await open("Задачи");
      await expect.poll(() => pending).toBe(true);
      await expect(list.locator(".notebook-entry, .task-complete")).toHaveCount(0);
    } finally {
      gate.resolve();
    }
    await checkList("tasks");
    await list.locator(".notebook-entry").first().tap();
    await expect(panel.getByLabel("Статус задачи")).toHaveValue("blocked");
    await checkThemes("tasks");
    await viewport(320, 568);
    const taskBody = panel.getByRole("textbox", { name: "Описание задачи" });
    await taskBody.fill("Черновик задачи");
    await page.evaluate(() => {
      Object.defineProperty(window.visualViewport, "height", { configurable: true, value: 275 });
      Object.defineProperty(window.visualViewport, "offsetTop", { configurable: true, value: 80 });
      window.visualViewport.dispatchEvent(new Event("resize"));
    });
    await expect(page.locator("html")).toHaveAttribute("data-keyboard", "true");
    await expect
      .poll(() =>
        taskBody.evaluate((el) => {
          const visible = el.closest(".notebook-document").getBoundingClientRect();
          const field = el.getBoundingClientRect();
          return field.top >= visible.top - 1 && field.bottom <= visible.bottom + 1;
        }),
      )
      .toBe(true);
    await fit(panel, "keyboard");
    await page.screenshot({ path: `${out}/${engine}-task-keyboard.png` });
    await button("К списку задач").tap();
    await list.getByRole("region", { name: "Черновики задач" }).getByRole("button").first().tap();
    await expect(taskBody).toHaveValue("Черновик задачи");
    await button("Закрыть задачи").tap();
    await expect(chat).toHaveValue("Не отправлять этот черновик");
    assert.equal(
      f.calls.filter((c) => ["turn/start", "thread/resume"].includes(c.method)).length,
      0,
    );
    assert.deepEqual(errors, []);
    console.log(
      `${engine} Notebook layout and draft continuity passed for all nine theme variants`,
    );
  } finally {
    await context.close();
    await browser.close();
    await f.close();
  }
}
