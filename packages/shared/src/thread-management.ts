import { z } from "zod";

// The web client never supplies native skill paths, command lines or process IDs.
const token = z.string().regex(/^[0-9a-f]{64}$/);
const sectionId = z.string().uuid();
const name = z
  .string()
  .trim()
  .min(1)
  .max(80)
  .refine((value) => !/\p{Cc}/u.test(value));
export const topicName = z
  .string()
  .trim()
  .transform((value) => value.normalize("NFC").replace(/ +/g, " ").toLowerCase())
  .pipe(
    z
      .string()
      .min(1)
      .max(36)
      .regex(/^[\p{L}\p{N}][\p{L}\p{N}\p{M} .+_#-]*$/u),
  );
export const effortKey = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/);
export const managementTab = z.enum([
  "turn",
  "sections",
  "memory",
  "processes",
  "skills",
  "related",
  "overview",
]);
export type ManagementTab = z.infer<typeof managementTab>;
export const managedAction = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("turnEffort"), effort: effortKey }).strict(),
  z.object({ kind: z.literal("readState"), read: z.boolean() }).strict(),
  z.object({ kind: z.literal("addTopic"), name: topicName }).strict(),
  z.object({ kind: z.literal("removeTopic"), token }).strict(),
  z.object({ kind: z.literal("createSection"), name }).strict(),
  z.object({ kind: z.literal("renameSection"), sectionId, name }).strict(),
  z.object({ kind: z.literal("removeSection"), sectionId }).strict(),
  z.object({ kind: z.literal("move"), sectionId: sectionId.nullable() }).strict(),
  z.object({ kind: z.literal("memory"), enabled: z.boolean() }).strict(),
  z.object({ kind: z.literal("terminate"), token }).strict(),
  z.object({ kind: z.literal("skill"), token, enabled: z.boolean() }).strict(),
]);
export type ManagedAction = z.infer<typeof managedAction>;
export function managementTarget(action: Pick<ManagedAction, "kind">): ManagementTab {
  switch (action.kind) {
    case "turnEffort":
      return "turn";
    case "readState":
      return "overview";
    case "addTopic":
    case "removeTopic":
      return "related";
    case "memory":
      return "memory";
    case "terminate":
      return "processes";
    case "skill":
      return "skills";
    default:
      return "sections";
  }
}
export const managementRequest = z
  .object({
    projectId: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/),
    revision: token,
    action: managedAction,
  })
  .strict();
export type ManagementRequest = z.infer<typeof managementRequest>;
export interface ChatSection {
  id: string;
  name: string;
  reserved: boolean;
}
export interface ChatProcess {
  token: string;
  name: string;
  pid: number | null;
  cpu: number | null;
  rssKb: number | null;
}
export interface ChatSkill {
  token: string;
  name: string;
  scope: "repo" | "user";
  enabled: boolean;
}
export interface RecentTurn {
  id: string;
  request: string;
  startedAt?: number;
  durationMs?: number;
  state: "completed" | "failed" | "inProgress" | "interrupted" | "unknown";
  tools: number;
  edits: number;
  searches: number;
  agents: boolean;
  partial: boolean;
}
export interface RelatedChat {
  id: string;
  title: string;
}
export interface ChatTopic {
  name: string;
  token: string;
}
export type ManagementView = {
  threadId: string;
  projectId: string;
  machineName: string;
  revision: string;
  editable: boolean;
} & (
  | { tab: "turn"; model?: string; efforts: string[] }
  | { tab: "sections"; sections: ChatSection[]; selected: string | null }
  | { tab: "overview"; items: RecentTurn[]; more: boolean; read?: boolean; firstUnread?: string }
  | {
      tab: "related";
      origin?: RelatedChat;
      branches: RelatedChat[];
      topics: ChatTopic[] | null;
      selected: string | null;
      related: RelatedChat[];
      limited: boolean;
    }
  | {
      tab: "memory";
      loaded: boolean;
      summary: string | null;
      truncated: boolean;
      index?: { ready: boolean; count: number };
    }
  | { tab: "processes"; loaded: boolean; items: ChatProcess[] }
  | { tab: "skills"; items: ChatSkill[] }
);
export interface ManagementResult {
  threadId: string;
  projectId: string;
  kind: ManagedAction["kind"];
  section?: ChatSection | null;
  enabled?: boolean;
  terminated?: boolean;
  turnUpdate?: "applied" | "targetUnavailable";
  effort?: string;
  read?: boolean;
}
