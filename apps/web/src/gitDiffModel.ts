export const maxDiffLines = 6000;
export function exceedsDiffLimit(text: string) {
  const lines = text.split("\n", maxDiffLines + 2);
  const count = lines.length - (lines.at(-1) === "" ? 1 : 0);
  return count > maxDiffLines;
}
export type Cell = { text: string; line: number; kind: "context" | "added" | "removed" };
export type Row = { before?: Cell; after?: Cell; meta?: string; hunk?: boolean };
export function diffRows(text: string, paired = true) {
  const rows: Row[] = [];
  let inHunk = false;
  let oldLine = 0,
    newLine = 0;
  let removed: Cell[] = [],
    added: Cell[] = [];
  const flush = () => {
    for (let i = 0; i < Math.max(removed.length, added.length); i++)
      rows.push({ before: removed[i], after: added[i] });
    removed = [];
    added = [];
  };
  const lines = text.split("\n", maxDiffLines + 1);
  if (lines.at(-1) === "") lines.pop();
  for (const line of lines.slice(0, maxDiffLines)) {
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (hunk) {
      flush();
      inHunk = true;
      oldLine = Number(hunk[1]);
      newLine = Number(hunk[2]);
      rows.push({ meta: line, hunk: true });
    } else if (line.startsWith("diff --git ")) {
      flush();
      inHunk = false;
      rows.push({ meta: line });
    } else if (inHunk) {
      // Pair replacement blocks only in the two-column view. A unified patch
      // must keep every deletion/addition in its original Git order.
      if (line.startsWith("-")) {
        const before: Cell = { text: line.slice(1), line: oldLine++, kind: "removed" };
        if (paired) removed.push(before);
        else rows.push({ before });
      } else if (line.startsWith("+")) {
        const after: Cell = { text: line.slice(1), line: newLine++, kind: "added" };
        if (paired) added.push(after);
        else rows.push({ after });
      } else if (line.startsWith(" ")) {
        flush();
        rows.push({
          before: { text: line.slice(1), line: oldLine++, kind: "context" },
          after: { text: line.slice(1), line: newLine++, kind: "context" },
        });
      } else {
        flush();
        rows.push({ meta: line });
      }
    } else rows.push({ meta: line });
  }
  flush();
  return rows.map((row, index) => ({ ...row, key: `diff-line:${index}` }));
}

export function diffPreview(text: string, paired: boolean) {
  const all = diffRows(text, paired);
  const first = all.findIndex((row) => row.hunk);
  let hunks = 0,
    added = 0,
    removed = 0,
    max = 99;
  for (const row of all) {
    if (row.hunk) hunks++;
    if (row.before?.kind === "removed") removed++;
    if (row.after?.kind === "added") added++;
    max = Math.max(max, row.before?.line ?? 0, row.after?.line ?? 0);
  }
  const header =
    first > 0
      ? all
          .splice(0, first)
          .map((row) => row.meta)
          .join("\n")
      : "";
  return {
    rows: all,
    header,
    hunks,
    added,
    removed,
    digits: String(max).length,
    clipped: exceedsDiffLimit(text),
  };
}

// Keep line endings in the comparison. A final newline is part of its line,
// not a second empty change. An empty file has zero lines.
export function reviewDiff(before: string, after: string) {
  const lines = (s: string) => s.match(/[^\n]*\n|[^\n]+$/g) ?? [];
  const a = lines(before),
    b = lines(after);
  let start = 0,
    end = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  while (
    end < a.length - start &&
    end < b.length - start &&
    a[a.length - 1 - end] === b[b.length - 1 - end]
  )
    end++;
  const from = Math.max(0, start - 3),
    tail = Math.min(3, end);
  const line = (prefix: string) => (v: string) =>
    prefix + (v.endsWith("\n") ? v.slice(0, -1) : `${v}\n\\ Нет перевода строки в конце файла`);
  return [
    `@@ -${a.length ? from + 1 : 0},${a.length - end - from + tail} +${b.length ? from + 1 : 0},${b.length - end - from + tail} @@`,
    ...a.slice(from, start).map(line(" ")),
    ...a.slice(start, a.length - end).map(line("-")),
    ...b.slice(start, b.length - end).map(line("+")),
    ...a.slice(a.length - end, a.length - end + 3).map(line(" ")),
  ].join("\n");
}
