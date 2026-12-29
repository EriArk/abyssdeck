import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { nativeFileCandidates } from "../apps/hub/dist/file-matches.js";
import { watchFixture } from "./directory-watch.fixture.mjs";
import { controlsLab } from "./native-controls.fixture.mjs";

const result = (root, path, extra = {}) => ({
  root,
  path,
  file_name: path.split(/[\\/]/).at(-1),
  score: 33,
  match_type: "file",
  ...extra,
});

test("project file search matches exact roots, separators and indexed filenames", () => {
  const root = "C:\\Project";
  assert.deepEqual(
    nativeFileCandidates({ type: "ssh-windows" }, root, [
      result(root, "src\\Пример.ts"),
      result("c:/project", "src/ПРИМЕР.ts"),
      result(root, "other.ts", { file_name: "spoof" }),
      result(root, "C:\\wrong"),
      result(root, "./other"),
      result(root, "..\\doc"),
      result(root, "file:alt"),
      result("C:\\Project-b", "ok.txt"),
      result(root, "docs", { match_type: "directory" }),
    ]),
    ["src/Пример.ts"],
  );
  assert.deepEqual(
    nativeFileCandidates({ type: "local-linux" }, "/code", [
      result("/code", "x"),
      result("/code", "X"),
      result("/Code", "y"),
      result("/code", "path\\z"),
    ]),
    ["x", "X"],
  );
});
test("file search checks candidate paths through the Files inspector and rejects checkout drift", async (t) => {
  const base = await mkdtemp(join(tmpdir(), "deck-find-"));
  const root = join(base, "work");
  await mkdir(join(root, "src"), { recursive: true });
  await mkdir(join(root, ".git"));
  for (const path of ["sample.md", "src/sample.md", "secret.key", ".env.local", ".git/config"])
    await writeFile(join(root, path), "file");
  await symlink(join(root, "src"), join(root, "link"));
  const f = await watchFixture(root, "http://127.0.0.1");
  t.after(async () => {
    await f.close();
    await rm(base, { recursive: true, force: true });
  });
  let loads = 0,
    changed = false;
  const original = f.rpc.request.bind(f.rpc);
  f.rpc.request = async (m, p) => {
    if (m !== "fuzzyFileSearch") return original(m, p);
    loads++;
    assert.deepEqual(p, { roots: [root], query: "sa" });
    if (changed) f.sessions.catalog.library.save("project", "project", { archived: true });
    return {
      files: [
        "sample.md",
        ".git/config",
        "src/sample.md",
        "secret.key",
        ".env.local",
        "link/sample.md",
        "missing",
        "src",
        "../file",
      ].map((path) => result(root, path)),
    };
  };
  const checkout = f.sessions.catalog
    .publicProjects()
    .find((p) => p.id === "project").fileSearchScope;
  const search = (params = {}) =>
    f.app.inject({
      url:
        "/api/projects/project/files/find?" + new URLSearchParams({ q: "sa", checkout, ...params }),
      headers: f.headers,
    });
  assert.equal((await search({ checkout: "0".repeat(64) })).statusCode, 409);
  assert.equal((await search({ roots: "/" })).statusCode, 400);
  assert.equal((await search({ q: "s" })).statusCode, 400);
  assert.equal(loads, 0);
  assert.deepEqual((await search()).json(), { checkout, files: ["sample.md", "src/sample.md"] });
  changed = true;
  assert.equal((await search()).statusCode, 409);
  assert.equal((await search()).statusCode, 409);
  assert.equal(loads, 2);
});
test("installed native indexed file search is project-scoped and opens no chat", {
  skip: !process.env.ABYSSDECK_TEST_CODEX,
}, async (t) => {
  const { cwd, request, methods, close } = await controlsLab();
  t.after(close);
  await mkdir(join(cwd, "notes"));
  await writeFile(join(cwd, "notes", "launch-plan.md"), "file");
  const { projects } = await request("projects");
  const checkout = projects.find((p) => p.id === "project").fileSearchScope;
  const response = await request(
    "projects/project/files/find?" + new URLSearchParams({ q: "launch", checkout }),
  );
  assert.deepEqual(response.files, ["notes/launch-plan.md"]);
  assert.equal(methods.filter((m) => m === "fuzzyFileSearch").length, 1);
  assert.equal(
    methods.some((m) => ["turn/start", "thread/resume", "thread/start"].includes(m)),
    false,
  );
});
