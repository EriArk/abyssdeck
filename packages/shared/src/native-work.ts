export interface NativeWork {
  turnId: string | null;
  plan?: {
    explanation: string;
    steps: { text: string; status: "pending" | "inProgress" | "completed" }[];
  };
  usage?: { input: number; output: number; cached: number; total: number; capacity: number | null };
  diff?: { text: string; truncated: boolean };
  activity?: NativeWorkActivity;
}

/** Agent numbers are local to one turn. A completed call need not mean a completed agent. */
export interface NativeAgent {
  number: number;
  status:
    | "started"
    | "pendingInit"
    | "running"
    | "interrupted"
    | "completed"
    | "errored"
    | "shutdown"
    | "notFound"
    | "unknown";
}
export interface NativeWorkStep {
  key: string;
  kind: "delegation" | "hook" | "review" | "sleep" | "tool";
  /** Fixed public labels only. No native prompts, hook output or tool arguments. */
  label: string;
  detail?: string;
  agentNumbers?: number[];
  durationMs?: number;
  status:
    | "inProgress"
    | "completed"
    | "failed"
    | "interrupted"
    | "blocked"
    | "stopped"
    | "approved"
    | "denied"
    | "timedOut"
    | "aborted"
    | "unknown";
}
export interface NativeWorkActivity {
  updatedAt: number;
  agents: NativeAgent[];
  steps: NativeWorkStep[];
  truncated: boolean;
}
export interface NativeCommand {
  itemId: string;
  command: string;
  status: string;
  exitCode: number | null;
  text: string;
  truncated: boolean;
  retainedChars: number;
}
export type InventoryKind =
  | "skills"
  | "plugins"
  | "mcp"
  | "apps"
  | "hooks"
  | "models"
  | "profiles"
  | "features"
  | "providers";
export interface InventoryItem {
  name: string;
  description: string;
  state: string;
  detail?: string;
  tools?: string[];
  insert?: string;
  unavailable?: boolean;
  lastUse?: { at: string; name: string; success: boolean | null };
}
export interface InventoryGroup {
  kind: InventoryKind;
  available: boolean;
  more: boolean;
  items: InventoryItem[];
  problems?: number;
}
export interface NativeInventory {
  groups: InventoryGroup[];
  unsupportedTools: { name: string; count: number; lastAt?: string }[];
}
