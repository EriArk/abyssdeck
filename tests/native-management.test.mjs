import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { controlsLab } from "./native-controls.fixture.mjs";

test("installed Codex through Hub: groups, skills, memory and processes on a cold private profile", {
  skip: !process.env.ABYSSDECK_TEST_CODEX,
}, async (t) => {
  const { id, methods, requests, request, http, read, close, cwd } = await controlsLab();
  t.after(close);
  const path = "threads/" + id + "/manage";
  const view = (tab) => request(path + "?projectId=project&tab=" + tab);
  const write = async (tab, action) =>
    request(path, { projectId: "project", revision: (await view(tab)).revision, action });
  const sections = () => view("sections");
  const group = (action) => write("sections", action);
  const overview = await view("overview");
  assert.equal(overview.items.length, 2);
  assert.match(overview.items[0].request, /local test/);
  assert.equal(overview.items[0].state, "completed");
  assert.equal(typeof overview.items[0].durationMs, "number");
  assert.equal(overview.read, false);
  assert.equal(overview.firstUnread, overview.items[1].id);
  await write("overview", { kind: "readState", read: true });
  assert.equal((await view("overview")).read, true);
  await write("overview", { kind: "readState", read: false });
  assert.equal((await view("overview")).read, false);
  const initialTopics = await view("related");
  assert.deepEqual(initialTopics.topics, []);
  await write("related", { kind: "addTopic", name: "Летний  Отдых" });
  const label = (await view("related")).topics[0];
  assert.equal(label.name, "летний отдых");
  const related = await request(path + "?projectId=project&tab=related&topic=" + label.token);
  assert.equal(related.selected, label.token);
  assert.deepEqual(related.related, []);
  await write("related", { kind: "removeTopic", token: label.token });
  assert.deepEqual((await view("related")).topics, []);
  assert.equal(typeof (await view("memory")).index.ready, "boolean");
  const first = await sections();
  assert.equal(first.selected, null);
  assert.equal(
    first.sections.some((s) => s.reserved),
    true,
  );
  const { section } = await group({ kind: "createSection", name: "На потом" });
  assert.ok(section?.id);
  const sectionId = section.id;
  await group({ kind: "move", sectionId });
  assert.equal((await sections()).selected, sectionId);
  assert.equal((await read()).section.id, sectionId);
  const threads = await request("projects/project/threads");
  assert.equal(threads.threads.find((t) => t.id === id).section?.id, sectionId);
  await group({ kind: "renameSection", sectionId, name: "В отпуске" });
  assert.equal((await read()).section.name, "В отпуске");
  await group({ kind: "move", sectionId: null });
  await group({ kind: "removeSection", sectionId });
  assert.equal(
    (await sections()).sections.some((r) => r.id === sectionId),
    false,
  );
  assert.equal((await view("memory")).loaded, false);
  const processes = await view("processes");
  assert.equal(processes.loaded, false);
  assert.deepEqual(processes.items, []);
  assert.equal(processes.editable, false);
  const skills = join(cwd, ".agents", "skills", "local-test");
  await mkdir(skills, { recursive: true });
  await writeFile(
    join(skills, "SKILL.md"),
    "---\nname: local-test\ndescription: Test fixture.\n---\n# Test\n",
  );
  const skill = async () => (await view("skills")).items.find((i) => i.name === "local-test");
  const entry = await skill();
  assert.ok(entry?.enabled);
  assert.equal(
    (await write("skills", { kind: "skill", token: entry.token, enabled: false })).enabled,
    false,
  );
  assert.equal((await skill()).enabled, false);
  const result = await http(path, {
    projectId: "project",
    revision: (await view("skills")).revision,
    action: { kind: "skill", token: entry.token, enabled: true },
  });
  assert.equal(result.statusCode, 409);
  assert.equal(
    (await write("skills", { kind: "skill", token: (await skill()).token, enabled: true })).enabled,
    true,
  );
  assert.equal((await skill()).enabled, true);
  assert.equal((await write("memory", { kind: "memory", enabled: false })).enabled, false);
  assert.equal(
    methods.some((s) => ["thread/resume", "thread/start", "turn/start", "turn/steer"].includes(s)),
    false,
  );
  assert.equal(requests.length, 2);
});
