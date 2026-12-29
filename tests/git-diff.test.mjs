import assert from "node:assert/strict";
import test from "node:test";
import {
  diffPreview,
  diffRows,
  exceedsDiffLimit,
  maxDiffLines,
  reviewDiff,
} from "../apps/web/src/gitDiffModel.ts";

const patch = [
  "diff --git a/a.ts b/a.ts",
  "--- a/a.ts",
  "+++ b/a.ts",
  "@@ -121000,4 +55,3 @@ export",
  " first",
  "--- before",
  "-old",
  "+++ after",
  " end",
  "@@ -130023,0 +140000,2 @@",
  "+one",
  "+two",
  "",
].join("\n");

test("unified display keeps Git order, exact content and both line numbers", () => {
  const { rows, header, added, removed, hunks, digits } = diffPreview(patch, false);
  assert.equal(header, "diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts");
  assert.deepEqual([added, removed, hunks, digits], [3, 2, 2, 6]);
  assert.deepEqual(
    rows
      .filter((row) => !row.hunk)
      .map((row) => [row.before?.line, row.after?.line, (row.before ?? row.after)?.text]),
    [
      [121000, 55, "first"],
      [121001, undefined, "-- before"],
      [121002, undefined, "old"],
      [undefined, 56, "++ after"],
      [121003, 57, "end"],
      [undefined, 140000, "one"],
      [undefined, 140001, "two"],
    ],
  );
});

test("uneven paired blocks stay within their hunk and keep the same counts", () => {
  const { rows, added, removed, hunks } = diffPreview(patch, true);
  assert.deepEqual([added, removed, hunks], [3, 2, 2]);
  assert.deepEqual(
    rows.map((row) => [row.before?.text, row.after?.text, row.hunk]),
    [
      [undefined, undefined, true],
      ["first", "first", undefined],
      ["-- before", "++ after", undefined],
      ["old", undefined, undefined],
      ["end", "end", undefined],
      [undefined, undefined, true],
      [undefined, "one", undefined],
      [undefined, "two", undefined],
    ],
  );
});

test("binary and mode-only messages are readable, never counted as changes", () => {
  const message = "diff --git a/test b/test\nBinary files a/test and b/test differ";
  const { header, rows, added, removed } = diffPreview(message, false);
  assert.equal(header, "");
  assert.deepEqual([added, removed], [0, 0]);
  assert.equal(rows.map((row) => row.meta).join("\n"), message);
  const multiple = diffRows("@@ -1 +1 @@\n-A\n+B\ndiff --git a/t b/t\n--- a/t\n+++ b/t");
  assert.equal(multiple.at(-1).meta, "+++ b/t");
});

test("display cap counts actual lines, including a trailing whitespace-only line", () => {
  const boundary = `@@ -0,0 +1,6000 @@\n${"+line\n".repeat(maxDiffLines - 1)}`;
  assert.equal(exceedsDiffLimit(boundary), false);
  assert.equal(exceedsDiffLimit(`${boundary} `), true);
  assert.equal(exceedsDiffLimit(`${boundary}\n`), true);
  const { rows, added, clipped } = diffPreview(`${boundary}+last`, false);
  assert.equal(rows.length, maxDiffLines);
  assert.equal(added, maxDiffLines - 1);
  assert.equal(clipped, true);
  assert.equal(rows.at(-1).after.text, "line");
});

test("remote file review distinguishes empty files, final newlines, and CRLF", () => {
  assert.equal(reviewDiff("", "file\n"), "@@ -0,0 +1,1 @@\n+file");
  assert.equal(reviewDiff("file\n", ""), "@@ -1,1 +0,0 @@\n-file");
  assert.equal(reviewDiff("", "\n"), "@@ -0,0 +1,1 @@\n+");
  assert.equal(
    reviewDiff("file\n", "file"),
    "@@ -1,1 +1,1 @@\n-file\n+file\n\\ Нет перевода строки в конце файла",
  );
  assert.equal(reviewDiff("a\r\n", "b\r\n"), "@@ -1,1 +1,1 @@\n-a\r\n+b\r");
  assert.equal(
    reviewDiff("same\nold\nend\n", "same\nnew\nend\n"),
    "@@ -1,3 +1,3 @@\n same\n-old\n+new\n end",
  );
});
