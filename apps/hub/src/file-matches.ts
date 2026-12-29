import { posix, win32 } from "node:path";
import { inspectProject, normalizedProjectPath } from "@codex-web/machines";
import { HubError, type MachineConfig } from "@codex-web/shared";

// Search is an index hint only. A native path is never turned directly into
// a file link, a UI label or a request for file contents.
export function nativeFileCandidates(machine: MachineConfig, root: string, rows: unknown) {
  const windows = machine.type === "ssh-windows",
    path = windows ? win32 : posix;
  const key = (s: string) => (windows ? s.toLocaleLowerCase("en-US") : s);
  const base = key(normalizedProjectPath(machine, root));
  const result = new Map<string, string>();
  if (!Array.isArray(rows))
    throw new HubError(502, "BAD_SEARCH_RESULT", "Клиент не вернул список файлов.");
  for (const row of rows.slice(0, 256)) {
    if (
      row?.match_type !== "file" ||
      typeof row.root !== "string" ||
      typeof row.path !== "string" ||
      typeof row.file_name !== "string"
    )
      continue;
    const candidate = windows ? row.path.replaceAll("\\", "/") : row.path;
    if (
      !candidate ||
      candidate.length > 2048 ||
      candidate.includes("\\") ||
      candidate.includes(":") ||
      path.isAbsolute(candidate) ||
      candidate.split("/").some((v: string) => !v || v === ".." || v === "." || v.length > 255) ||
      posix.basename(candidate) !== row.file_name
    )
      continue;
    try {
      if (!path.isAbsolute(row.root) || key(normalizedProjectPath(machine, row.root)) !== base)
        continue;
    } catch {
      continue;
    }
    if (!result.has(key(candidate))) result.set(key(candidate), candidate);
    if (result.size >= 64) break;
  }
  return [...result.values()];
}

export async function verifiedFileMatches(machine: MachineConfig, root: string, rows: unknown) {
  const candidates = nativeFileCandidates(machine, root, rows);
  if (!candidates.length) return [];
  const result = await inspectProject(machine, root, { op: "validateFiles", paths: candidates });
  if (!("paths" in result) || !Array.isArray(result.paths))
    throw new HubError(502, "BAD_SEARCH_RESULT", "Не удалось проверить найденные файлы.");
  const valid = new Set(result.paths);
  return candidates.filter((p) => valid.has(p)).slice(0, 24);
}
