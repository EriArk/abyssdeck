import { accountLocalStorage } from "./accountStorage.ts";
import type { Project } from "./types";

const keyFor = (server: boolean) => "codex-work-device:v1:" + (server ? "server" : "computer");

// Persist only opaque navigation identifiers within this account. A stored
// choice is never an authority for access, a machine binding or a chat write.
export function rememberWorkDevice(
  server: boolean,
  machine: string,
  project: string,
  thread: string,
) {
  try {
    accountLocalStorage.setItem(keyFor(server), JSON.stringify({ machine, project, thread }));
  } catch {}
}

export function workDestination(available: Project[], server: boolean) {
  const choices = available.filter(
    (p) =>
      !!p.ownerServer === server && !!p.machineId && !p.archived && !p.deleted && !p.serverArchived,
  );
  try {
    const last = JSON.parse(accountLocalStorage.getItem(keyFor(server)) ?? "null");
    const project = choices.find((p) => p.id === last?.project && p.machineId === last?.machine);
    if (project)
      return { project, thread: typeof last.thread === "string" ? last.thread : undefined };
  } catch {}
  const project =
    choices.find((p) => p.serverHome && !p.unassigned) ??
    choices.find((p) => !p.unassigned && p.source === "configured") ??
    choices.find((p) => !p.unassigned) ??
    choices[0];
  return project ? { project, thread: undefined } : undefined;
}
