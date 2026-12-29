import assert from "node:assert/strict";
import test from "node:test";
import {
  notebookDueLabel,
  notebookKey,
  notebookLinkKey,
  notebookModifiedAt,
  notebookProject,
} from "../apps/web/src/notebookPresentation.ts";

test("project captions keep the client and availability of the exact scope", () => {
  const codex = { client: "codex", projectId: "same", name: "Дизайн" };
  const gpt = { ...codex, client: "gpt" };
  const projects = new Map([
    [notebookKey(codex), { scope: codex, availability: "archived" }],
    [notebookKey(gpt), { scope: gpt, availability: "missing" }],
  ]);
  assert.equal(notebookKey(null), "global");
  assert.equal(notebookProject(null, projects).label, "Без проекта");
  assert.equal(
    notebookProject({ ...codex, name: "Старое имя" }, projects).label,
    "Дизайн · Codex · Архив",
  );
  assert.equal(notebookProject(gpt, projects).label, "Дизайн · GPT · Недоступен");
  assert.equal(notebookProject({ ...gpt, projectId: "other" }, projects).label, "Дизайн · GPT");
});

test("link identity separates messages, turns, projects and clients, independent of the caption", () => {
  const original = {
    client: "codex",
    kind: "thread",
    id: "chat",
    threadId: "chat",
    projectId: "work",
    turnId: "turn",
    messageId: "m:1",
    title: "Черновик",
  };
  const key = notebookLinkKey(original);
  assert.equal(notebookLinkKey({ ...original, title: "Редакция" }), key);
  for (const field of ["client", "kind", "id", "threadId", "projectId", "turnId", "messageId"]) {
    const other = {
      ...original,
      [field]: field === "client" ? "gpt" : field === "kind" ? "file" : "other",
    };
    assert.notEqual(notebookLinkKey(other), key, field);
  }
  assert.notEqual(notebookLinkKey({ ...original, messageId: undefined }), key);
});

test("deadlines use the same calendar day as the task filter at month and year boundaries", () => {
  assert.equal(notebookDueLabel("2026-12-31", "2026-12-31"), "Сегодня");
  assert.equal(notebookDueLabel("2026-12-31", "2027-01-01"), "31.12.2026");
  assert.equal(notebookDueLabel("2028-02-29", "2028-02-28"), "29.02.2028");
});

test("draft timestamps use local time today, a date for older entries, and tolerate legacy drafts", () => {
  const now = new Date(2026, 6, 1, 0, 15);
  assert.equal(notebookModifiedAt(now.getTime(), now), "00:15");
  assert.match(notebookModifiedAt(new Date(2026, 5, 30, 23, 59).getTime(), now), /^30 /);
  assert.match(notebookModifiedAt(new Date(2025, 6, 1).getTime(), now), /25$/);
  assert.equal(notebookModifiedAt(undefined, now), "");
});
