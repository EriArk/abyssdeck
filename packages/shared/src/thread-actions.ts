import { z } from "zod";

const nativeReference = z
  .string()
  .min(1)
  .max(256)
  .regex(/^[ -~\u0080-\uffff]+$/);
export const forkSourceSchema = z
  .object({
    projectId: z.string().min(1).max(100),
    turnId: nativeReference,
    messageId: nativeReference,
  })
  .strict();
export type ForkSource = z.infer<typeof forkSourceSchema>;

export const goalStatus = z.enum([
  "active",
  "paused",
  "usageLimited",
  "budgetLimited",
  "blocked",
  "complete",
]);
export type GoalStatus = z.infer<typeof goalStatus>;
export const goalSchema = z.object({
  objective: z.string().min(1).max(8000),
  status: goalStatus,
  tokenBudget: z
    .number()
    .int()
    .positive()
    .nullish()
    .transform((v) => v ?? null),
  tokensUsed: z.number().int().nonnegative(),
  timeUsedSeconds: z.number().int().nonnegative(),
  createdAt: z.number().int(),
  updatedAt: z.number().int(),
});
export type ThreadGoal = z.infer<typeof goalSchema>;

const branch = z
  .string()
  .trim()
  .min(1)
  .max(240)
  .refine(
    (s) =>
      !s.startsWith("-") &&
      !s.endsWith(".") &&
      !s.includes("..") &&
      !s.includes("@{") &&
      s !== "@" &&
      !Array.from(s).some(
        (ch) => ch.charCodeAt(0) < 33 || ch.charCodeAt(0) === 127 || "~^:?*[\\".includes(ch),
      ) &&
      s.split("/").every((part) => !!part && !part.startsWith(".") && !part.endsWith(".lock")),
    "Укажи имя ветки",
  );
export const reviewTargetSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("uncommittedChanges") }).strict(),
  z.object({ type: z.literal("baseBranch"), branch }).strict(),
  z
    .object({
      type: z.literal("commit"),
      sha: z
        .string()
        .trim()
        .regex(/^[a-f0-9]{7,64}$/i),
    })
    .strict(),
  z
    .object({ type: z.literal("custom"), instructions: z.string().trim().min(1).max(4000) })
    .strict(),
]);
export type ReviewTarget = z.infer<typeof reviewTargetSchema>;
export const threadActionSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("compact") }).strict(),
  z.object({ kind: z.literal("review"), target: reviewTargetSchema }).strict(),
  z
    .object({
      kind: z.literal("saveGoal"),
      objective: z.string().trim().min(1).max(4000),
      tokenBudget: z.number().int().positive().nullable(),
      replace: z.boolean().default(false),
    })
    .strict(),
  z.object({ kind: z.literal("startGoal") }).strict(),
  z.object({ kind: z.literal("pauseGoal") }).strict(),
  z.object({ kind: z.literal("clearGoal") }).strict(),
]);
export type ThreadAction = z.infer<typeof threadActionSchema>;
export const threadActionRequestSchema = z
  .object({
    projectId: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/),
    revision: z.string().regex(/^[a-f0-9]{64}$/),
    action: threadActionSchema,
  })
  .strict();
export type ThreadActionRequest = z.infer<typeof threadActionRequestSchema>;
export interface ThreadActions {
  threadId: string;
  projectId: string;
  revision: string;
  goal: ThreadGoal | null;
  goalsAvailable: boolean;
  idle: boolean;
  pauseAvailable: boolean;
  projectFolder: boolean;
  machineName: string;
  cwd: string;
  fullAccess: boolean;
}
export interface ThreadActionResult {
  kind: ThreadAction["kind"];
  goal?: ThreadGoal | null;
  turnId?: string;
}
