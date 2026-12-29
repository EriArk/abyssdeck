import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { chromium, expect as playwrightExpect, webkit } from "@playwright/test";
import { deliveryFixture } from "./delivery-fixture.mjs";

const out = ".local/qa-project-git";
const expect = playwrightExpect.configure({ timeout: 15000 });
const port = Number(process.env.ABYSSDECK_TEST_GIT_PORT || 22836);
const palettes = [
  ["crt-green", "green"],
  ["crt-green", "light"],
  ["crt-green", "dark"],
  ["organizer", "light"],
  ["organizer", "dark"],
  ["hitech-2000s", "light"],
  ["hitech-2000s", "dark"],
  ["classic-dark", "light"],
  ["classic-dark", "dark"],
];
const renamed = "src/руководство и материалы/длинное-имя-для-проверки-экрана.ts";
const fixtureChanges = [
  { path: renamed, previousPath: "legacy/screen.ts", working: " ", index: "R" },
  { path: "nested/screen.ts", working: "M", index: " " },
  { path: "removed.ts", working: "D", index: " " },
  { path: "new.ts", working: "?", index: "?" },
  { path: "conflict.ts", working: "U", index: "U" },
  { path: "folder/", working: "?", index: "?" },
];
const assertFits = async (dialog) => {
  await expect
    .poll(() =>
      dialog.evaluate((root) => {
        const elements = [
          root,
          ...root.querySelectorAll(
            ":scope > header, .git-source-bar, .git-section-tabs, .git-section-tabs button, .git-actions, .git-actions button, .git-side, .git-entries, .git-entry, .git-commit-form, .git-commit-input, .git-detail-heading, .git-detail-scroll, .git-diff-tools, .git-diff, .git-diff-cell, .git-information, .github-file-branch, .github-file-body, .file-copy-actions",
          ),
        ];
        return elements
          .filter((el) => el.clientWidth && el.scrollWidth > el.clientWidth + 2)
          .map((el) => [el.className, el.clientWidth, el.scrollWidth])
          .slice(0, 6);
      }),
    )
    .toEqual([]);
  const close = dialog.locator(":scope > header").getByRole("button", { name: /Закрыть/ });
  await expect(close).toBeInViewport({ ratio: 0.98 });
  const box = await close.boundingBox();
  assert.ok(box.width >= 44 && box.height >= 44, "close remains touch-sized");
};
await mkdir(out, { recursive: true });
for (const [engine, type] of [
  ["chromium", chromium],
  ["webkit", webkit],
]) {
  if (["chromium", "webkit"].includes(process.env.BROWSER) && engine !== process.env.BROWSER)
    continue;
  const origin = `http://127.0.0.1:${port}`,
    f = await deliveryFixture(origin, {
      configure(config) {
        config.projects[0].name = "Project — длинное название рабочей копии для проверки заголовка";
      },
    });
  await f.release();
  f.store.setPreferences({
    projectId: "project",
    threadId: f.thread.id,
    theme: "crt-green",
    view: "chat",
  });
  const browser = await type.launch();
  const context = await browser.newContext({
    viewport: { width: 1366, height: 1000 },
    serviceWorkers: "block",
    // Exercise the shared window animation in Chromium. In headless WebKit
    // without compositing, animation.finished can stall until a screenshot.
    reducedMotion: engine === "webkit" ? "reduce" : "no-preference",
  });
  const [name, value] = f.headers.cookie.split("=");
  await context.addCookies([{ name, value, url: origin }]);
  const page = await context.newPage(),
    errors = [],
    diffReads = [];
  let gitOverride;
  const gitTheme = (theme, variant) =>
    page.evaluate(
      ([theme, variant]) => {
        document.documentElement.dataset.theme = theme;
        document.documentElement.dataset.themeVariant = variant;
      },
      [theme, variant],
    );
  page.on("pageerror", (e) => errors.push(e.message));
  const snap = async (name, description) => {
    if (engine !== "webkit") {
      if (
        [
          "tablet-crt-green-green",
          "phone-crt-green-green",
          "phone-unified-320",
          "github-rename",
          "remote-review-320-568",
        ].includes(name)
      )
        await page.screenshot({ path: `${out}/${engine}-${name}.png`, animations: "disabled" });
      return;
    }
    await page.screenshot({ path: `${out}/${name}.png`, animations: "disabled" });
    await writeFile(
      `${out}/${name}.md`,
      `# ${description}\n\nProduction UI on a deterministic local fixture, WebKit. No real repository writes.\n`,
    );
  };
  try {
    await f.app.listen({ host: "127.0.0.1", port });
    await page.route(/^https?:\/\//, (route) =>
      new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
    );
    await page.route("**/api/projects/project/git", (r) =>
      r.fulfill({
        json: {
          ...f.state(),
          changes: f.state().paths,
          commits: [
            {
              id: "abc1234",
              subject: "Preserve the working draft",
              author: "Author",
              date: "2026-10-03T10:00:00Z",
            },
          ],
          ...gitOverride,
        },
      }),
    );
    await page.route("**/api/projects/project/git/repository", (r) =>
      r.fulfill({
        json: {
          repository: true,
          name: "Project",
          readme: {
            path: "README.md",
            text: "# Project\nA repository for the Git interface check.",
            truncated: false,
          },
          branches: [
            { name: "feature/mobile", current: true, upstream: "origin/feature/mobile" },
            { name: "main", current: false, upstream: "origin/main" },
          ],
          tags: [{ name: "v1.0", date: "2026-10-03", subject: "First release" }],
        },
      }),
    );
    await page.route("**/api/projects/project/git/releases", (r) =>
      r.fulfill({ json: { state: "ok", checkedAt: Date.now(), items: [] } }),
    );
    await page.route("**/api/projects/project/git/diff?**", (r) => {
      const u = new URL(r.request().url());
      diffReads.push(u.searchParams.get("staged"));
      const path = u.searchParams.get("path");
      const staged = u.searchParams.get("staged") === "1";
      if (path === renamed || path === "nested/screen.ts")
        return r.fulfill({
          json: {
            path,
            staged,
            truncated: false,
            text: `diff --git a/screen.ts b/${path}\n@@ -123456,2 +123456,2 @@\n-old 1\n-old 2\n+new 1\n+new 2\n@@ -234567 +234567 @@\n-removed\n+${"long".repeat(40)}\n`,
          },
        });
      if (path === "removed.ts" || path === "conflict.ts")
        return r.fulfill({
          json: {
            path: path === "removed.ts" ? renamed : path,
            staged: path === "conflict.ts" ? !staged : staged,
            text: "incorrect source",
            truncated: false,
          },
        });
      if (path === "new.ts")
        return r.fulfill({ json: { path, staged, text: "", truncated: false } });
      return r.fulfill({
        json: {
          path: u.searchParams.get("path"),
          staged: u.searchParams.get("staged") === "1",
          truncated: false,
          text: "diff --git a/app.ts b/app.ts\n--- a/app.ts\n+++ b/app.ts\n@@ -1,3 +1,3 @@\n export function render() {\n-  return oldLayout;\n+  return attachedPanels;\n }\n@@ -10 +10 @@\n--- old heading\n+++ new heading\n",
        },
      });
    });
    await page.route("**/api/projects/project/files?**", (r) =>
      r.fulfill({
        json: {
          path: "",
          entries: [
            { name: "app.ts", path: "app.ts", kind: "file", size: 100, modifiedAt: Date.now() },
          ],
          nextOffset: null,
          truncated: false,
        },
      }),
    );
    await page.route("**/api/projects/project/files/content?**", (r) =>
      r.fulfill({ body: "export const attachedPanels = true;", contentType: "text/plain" }),
    );
    await page.goto(origin);
    const chat = page.getByRole("textbox", { name: "Сообщение Codex", exact: true });
    await chat.fill("Parent chat draft");
    await chat.blur();
    const openGit = page.getByRole("button", { name: "Git проекта", exact: true });
    if (engine === "webkit") await openGit.press("Enter");
    else await openGit.click();
    const git = page.getByRole("dialog", { name: "Git проекта", exact: true });
    await expect(git.locator(".git-diff")).toContainText("attachedPanels");
    await expect(git.locator(".git-diff-cell.removed").last()).toContainText("-- old heading");
    await git.getByRole("button", { name: "Индекс", exact: true }).click();
    await expect.poll(() => diffReads.at(-1)).toBe("1");
    await git.getByRole("button", { name: "Рабочая копия", exact: true }).click();
    await git.getByRole("checkbox", { name: "Включить app.ts в коммит" }).check();
    const message = git.getByRole("textbox", { name: "Описание коммита" });
    await message.fill("Keep the same file workspace");
    await message.blur();
    const divider = git.getByRole("separator", { name: "Ширина списка Git" });
    const width = (await git.locator(".git-side").boundingBox()).width;
    await divider.focus();
    await divider.press("ArrowRight");
    await expect
      .poll(async () => (await git.locator(".git-side").boundingBox()).width)
      .toBeGreaterThan(width);
    await git.getByRole("button", { name: "Открыть в Файлах", exact: true }).click();
    const files = page.getByRole("dialog", { name: "Файлы проекта", exact: true });
    await expect(files).toHaveAttribute("data-window-source", "project");
    await expect(files.locator(".file-browser")).toBeVisible();
    await expect(files.getByRole("button", { name: /^app.ts/ })).toBeVisible();
    await files.getByRole("button", { name: "Закрыть файлы", exact: true }).click();
    await expect(files).toHaveCount(0);
    await expect(message).toHaveValue("Keep the same file workspace");
    await git.getByRole("button", { name: "Свернуть окно", exact: true }).click();
    await expect(git).toBeHidden();
    await page.getByRole("button", { name: /Восстановить: Git/ }).click();
    await expect(message).toHaveValue("Keep the same file workspace");
    for (const [theme, variant] of palettes) {
      await gitTheme(theme, variant);
      await snap(`tablet-${theme}-${variant}`, `Git — ${theme} ${variant}, tablet`);
      await assertFits(git);
    }
    await git.getByRole("button", { name: "Разница рядом", exact: true }).click();
    await expect(git.locator(".git-diff")).toHaveAttribute("data-paired", "true");
    await snap("paired", "Side-by-side diff");
    for (const label of ["История", "Ветки", "Релизы"]) {
      await git.getByRole("button", { name: label, exact: true }).click();
      await expect(git.getByRole("button", { name: label, exact: true })).toHaveAttribute(
        "aria-pressed",
        "true",
      );
    }
    await expect(git).toContainText("Опубликованных релизов пока нет");
    await git.getByRole("button", { name: /^Изменения/ }).click();
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(git.locator(".git-detail")).toBeHidden();
    await snap("phone-list", "Git — phone file selection and commit draft");
    await git.getByRole("button", { name: /app.ts/ }).click();
    await expect(git.locator(".git-detail")).toBeVisible();
    await snap("phone-diff", "Git — phone diff, return to list");
    await git.getByRole("button", { name: "К списку Git" }).click();
    await expect(message).toHaveValue("Keep the same file workspace");
    await git.getByRole("button", { name: "Найти файл" }).click();
    const search = git.getByRole("searchbox");
    await search.fill("README");
    await expect(git.locator(".git-entry")).toHaveCount(1);
    await expect(git.locator(".git-commit-input")).toContainText("вне поиска");
    await search.fill("no-such-file");
    await expect(git.getByText("Совпадений нет")).toBeVisible();
    await git.getByRole("button", { name: "Закрыть поиск по пути" }).click();
    await expect(git.getByRole("checkbox", { name: "Включить app.ts в коммит" })).toBeChecked();
    const toggle = git.locator(".git-commit-toggle");
    await toggle.click();
    await expect(message).toBeHidden();
    await toggle.click();
    await expect(message).toHaveValue("Keep the same file workspace");
    // A lost preparation acknowledgement must be read by its exact identity, never recreated.
    await page.setViewportSize({ width: 1366, height: 430 });
    await expect(message).toBeVisible();
    await git
      .getByRole("button", { name: "Проверить коммит", exact: true })
      .scrollIntoViewIfNeeded();
    await expect(
      git.getByRole("button", { name: "Проверить коммит", exact: true }),
    ).toBeInViewport();
    await snap("keyboard-height", "Git — reduced tablet height while entering a commit");
    await page.setViewportSize({ width: 390, height: 844 });
    let lost = false;
    await page.route("**/api/projects/project/delivery/*", async (r) => {
      if (r.request().method() === "PUT" && !lost) {
        lost = true;
        await r.fetch();
        await r.abort("failed");
      } else await r.continue();
    });
    await git.getByRole("button", { name: "Проверить коммит", exact: true }).click();
    const delivery = page.getByRole("dialog", { name: "Доставка проекта", exact: true });
    await expect(delivery.getByRole("button", { name: "Проверить подготовку" })).toBeVisible();
    assert.equal(f.deliveryCalls.filter((c) => c.request.op === "apply").length, 0);
    await delivery.getByRole("button", { name: "Закрыть доставку" }).click();
    await git.getByRole("button", { name: "Проверить коммит", exact: true }).click();
    await delivery.getByRole("button", { name: "Проверить подготовку" }).click();
    await expect(delivery.getByRole("button", { name: "Подтвердить коммит" })).toBeVisible();
    assert.equal(f.deliveryCalls.filter((c) => c.request.op === "prepare").length, 1);
    const receipt = [...f.receipts.values()][0];
    assert.deepEqual(receipt.input.paths, ["app.ts"]);
    assert.equal(receipt.input.message, "Keep the same file workspace");
    assert.ok((await delivery.boundingBox()).height < 650, "review is a compact confirmation");
    await snap("commit-review", "Exact commit review before execution");
    await delivery.getByRole("button", { name: "Подтвердить коммит" }).click();
    await expect(delivery.locator(".delivery-operation")).toHaveAttribute(
      "data-state",
      "completed",
      { timeout: 15000 },
    );
    await delivery.getByRole("button", { name: "Закрыть доставку" }).click();
    await expect(message).toHaveValue("");
    await expect(git.getByRole("checkbox", { name: "Включить app.ts в коммит" })).toHaveCount(0);
    assert.equal(f.deliveryCalls.filter((c) => c.request.op === "apply").length, 1);
    await message.fill("New draft after completed commit");
    await page.evaluate(
      (operation) =>
        window.dispatchEvent(
          new CustomEvent("project-delivery-completed", {
            detail: { projectId: "project", operation },
          }),
        ),
      { ...receipt, state: "completed", updatedAt: 1 },
    );
    await expect(message).toHaveValue("New draft after completed commit");
    await git.getByRole("button", { name: "Отправить коммиты" }).click();
    await expect(delivery.getByRole("button", { name: "Подтвердить push" })).toBeVisible();
    assert.equal([...f.receipts.values()].at(-1).input.kind, "push");
    assert.equal(f.deliveryCalls.filter((c) => c.request.op === "apply").length, 1);
    await delivery.getByRole("button", { name: "Закрыть доставку" }).click();
    await expect(delivery).toHaveCount(0);

    const refresh = git.getByRole("button", { name: "Обновить Git", exact: true });
    gitOverride = {
      branch: "feature/длинная-ветка-для-проверки-разметки",
      upstream: "origin/feature/длинная-ветка-для-проверки-разметки",
      changes: fixtureChanges,
      ahead: 24,
      behind: 17,
      dirty: true,
    };
    await refresh.click();
    const change = git.getByRole("button", { name: new RegExp(renamed) });
    await expect(change).toBeVisible();
    await expect.poll(() => diffReads.at(-1)).toBe("1");
    await expect(git.getByRole("checkbox", { name: /folder\// })).toBeDisabled();
    for (const [theme, variant] of palettes) {
      await gitTheme(theme, variant);
      await page.setViewportSize({ width: 320, height: 568 });
      await assertFits(git);
      await expect(git.locator(".git-entries")).toBeInViewport();
      await snap(`phone-${theme}-${variant}`, `Git — ${theme} ${variant}, 320px`);
    }
    await gitTheme("organizer", "light");
    await git.getByRole("button", { name: "Найти файл" }).click();
    await git.getByRole("searchbox").fill("legacy");
    await expect(git.locator(".git-entry")).toHaveCount(1);
    await expect(change).toBeVisible();
    await git.getByRole("button", { name: "Закрыть поиск по пути" }).click();
    await change.click();
    const indexButton = git.getByRole("button", { name: "Индекс", exact: true });
    await expect(indexButton).toHaveAttribute("aria-pressed", "true");
    await expect(git.locator(".git-diff-hunk")).toHaveCount(2);
    await expect(git.locator(".git-path-status")).toContainText("legacy/screen.ts");
    await assertFits(git);
    await snap("phone-paired-320", "Two-column comparison on a small phone");
    await git.locator(".git-path-status summary").click();
    await expect(git.locator(".git-path-status details .git-path")).toHaveText(renamed);
    await git.locator(".git-path-status summary").click();
    const reviewedChoice = git.getByRole("checkbox", { name: `Включить ${renamed} в коммит` });
    await reviewedChoice.check();
    await git.getByRole("button", { name: "К списку Git" }).click();
    await expect(reviewedChoice).toBeChecked();
    await expect(message).toHaveValue("New draft after completed commit");
    await change.click();
    await reviewedChoice.uncheck();
    const header = git.getByRole("button", { name: "Заголовок diff" });
    await header.click();
    await expect(git.locator(".git-diff-meta").first()).toContainText(renamed);
    await header.click();
    await git.getByRole("button", { name: "Разница одним списком" }).click();
    await expect(git.locator(".git-diff-cell code")).toHaveText([
      "old 1",
      "old 2",
      "new 1",
      "new 2",
      "removed",
      "long".repeat(40),
    ]);
    await expect(git.locator(".git-diff-counts")).toContainText("+3−3");
    await git.getByRole("button", { name: "Следующий фрагмент" }).click();
    await expect(git.locator(".git-diff-hunk").last()).toBeInViewport();
    await git.getByRole("button", { name: "Предыдущий фрагмент" }).click();
    await expect(git.locator(".git-diff-hunk").first()).toBeInViewport();
    await assertFits(git);
    await snap("phone-unified-320", "Unified Git order and large line numbers");
    const next = git.getByRole("button", { name: "Следующий файл", exact: true });
    await next.click();
    await expect(indexButton).toHaveAttribute("aria-pressed", "false");
    await expect(git.locator(".git-detail-heading strong")).toHaveText("screen.ts");
    for (const [width, height] of [
      [568, 320],
      [844, 390],
      [768, 1024],
      [1024, 768],
      [1280, 800],
    ]) {
      await page.setViewportSize({ width, height });
      await expect(git.locator(".git-detail")).toBeVisible();
      await assertFits(git);
      await snap(`diff-${width}-${height}`, `Git review at ${width} × ${height}`);
    }
    await next.click();
    await expect(git.getByRole("alert")).toContainText("не соответствует");
    await expect(git.getByRole("button", { name: "Копировать diff" })).toHaveCount(0);
    await expect(git).not.toContainText("incorrect source");
    await next.click();
    await expect(git.locator(".git-empty")).toContainText("не отслеживает");
    await next.click();
    await expect(git.getByRole("alert")).toContainText("не соответствует");
    await expect(git.locator(".git-path-status")).toContainText("Конфликт");
    await expect(git).not.toContainText("incorrect source");

    // Remote previews must never open the local checkout or silently retarget a path draft.
    const remoteCalls = [];
    await page.route("**/api/projects/project/github-files/**", async (route) => {
      const body = route.request().postDataJSON();
      remoteCalls.push(body);
      assert.equal(body.kind, "repository-files");
      const branch = body.branch || "main";
      return route.fulfill({
        json: {
          repository: "Owner/Remote",
          repositoryId: 51,
          identity: { id: 11, login: "FixtureUser" },
          binding: "fixture",
          repositoryFiles: {
            branch,
            head: (branch === "main" ? "a" : "b").repeat(40),
            path: body.path,
            ...(body.path
              ? {
                  file: {
                    path: body.path,
                    sha: "c".repeat(40),
                    content: Buffer.from("original\n").toString("base64"),
                    bytes: 9,
                  },
                }
              : {
                  entries:
                    branch === "empty"
                      ? []
                      : [{ kind: "file", name: "README.md", path: "README.md" }],
                }),
          },
        },
      });
    });
    await page.setViewportSize({ width: 320, height: 568 });
    await git.getByRole("button", { name: "О репозитории", exact: true }).click();
    await assertFits(git);
    await git.getByRole("button", { name: "Файлы GitHub", exact: true }).click();
    const remote = page.getByRole("dialog", { name: "Файлы GitHub", exact: true });
    const remoteReadme = remote.getByRole("button", { name: "README.md", exact: true });
    await remoteReadme.click();
    const rename = remote.getByRole("button", { name: "Переименовать", exact: true });
    await rename.click();
    await remote.getByLabel("Путь файла").fill("docs/moved.md");
    const remoteBranch = remote.getByLabel("Ветка GitHub");
    await remoteBranch.fill("feature/pending");
    await expect(remote.locator(".github-source")).toContainText("main");
    await assertFits(remote);
    await snap("github-rename", "Remote path draft and current branch on phone");
    const switchBranch = remote.getByRole("button", { name: "Открыть ветку", exact: true });
    await switchBranch.click();
    await expect(remote.locator(".github-source")).toContainText("feature/pending");
    await remoteReadme.click();
    await expect(rename).toBeVisible();
    await expect(remote.getByLabel("Путь файла")).toHaveCount(0);
    await remoteBranch.fill("main");
    await switchBranch.click();
    await remoteReadme.click();
    await expect(remote.getByLabel("Путь файла")).toHaveValue("docs/moved.md");
    await remote.getByRole("button", { name: "Отмена", exact: true }).click();
    await remote.getByRole("button", { name: "Удалить", exact: true }).click();
    const review = page.getByRole("dialog", { name: "Коммит GitHub", exact: true });
    await expect(review).toContainText("@FixtureUser");
    await expect(review).toContainText("Owner/Remote");
    await expect(review.locator(".git-diff-cell.removed code")).toHaveText("original");
    await expect(review.locator(".git-diff-cell.added")).toHaveCount(0);
    for (const [width, height] of [
      [320, 568],
      [390, 420],
      [844, 390],
      [1024, 768],
    ]) {
      await page.setViewportSize({ width, height });
      await assertFits(review);
      await expect(review.getByRole("button", { name: "Подготовить коммит" })).toBeInViewport();
      await snap(`remote-review-${width}-${height}`, "Remote review before any operation");
    }
    await review.getByRole("button", { name: "Отменить изменение" }).click();
    await expect(review).toHaveCount(0);
    await remoteBranch.fill("empty");
    await switchBranch.click();
    await expect(remote).toContainText("пока нет файлов");
    await remote.getByRole("button", { name: "Закрыть файлы GitHub" }).click();
    assert.ok(remoteCalls.every(({ kind }) => kind === "repository-files"));
    await git.getByRole("button", { name: /^Изменения/ }).click();
    await expect(message).toHaveValue("New draft after completed commit");
    gitOverride = { changes: [], commits: [], hiddenCount: 2, dirty: true };
    await refresh.click();
    await expect(git).toContainText("Скрыто служебных путей");
    await expect(git).not.toContainText("Рабочая копия без изменений");
    gitOverride = { changes: [], commits: [], dirty: false };
    await refresh.click();
    await expect(git).toContainText("Рабочая копия без изменений");
    await git.getByRole("button", { name: "История", exact: true }).click();
    await expect(git).toContainText("Коммитов пока нет");
    gitOverride = { repository: false, changes: [], commits: [] };
    await refresh.click();
    await expect(git).toContainText("нет Git-репозитория");
    await assertFits(git);
    assert.equal(f.deliveryCalls.filter((c) => c.request.op === "apply").length, 1);
    await git.getByRole("button", { name: "Закрыть Git" }).click();
    await expect(chat).toHaveValue("Parent chat draft");
    assert.deepEqual(errors, []);
    console.log(
      `${engine}: Git selection, diff identity and order, shared Files, dock, nine palettes, phone, receipt recovery, push, GitHub review and empty states passed`,
    );
  } catch (error) {
    await page
      .screenshot({ path: `${out}/${engine}-failure.png`, animations: "disabled" })
      .catch(() => {});
    throw error;
  } finally {
    await context.close();
    await browser.close();
    await f.close();
  }
}
