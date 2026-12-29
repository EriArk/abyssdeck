import { z } from "zod";
import type { InventoryGroup, InventoryItem, InventoryKind } from "./native-work.js";

/** Public, display-only projection of the native catalog. */
export interface NativeCatalogItem extends InventoryItem {
  facts?: { label: string; value: string }[];
  pluginId?: string;
  appId?: string;
}
export type NativeCatalogKind = InventoryKind | "capabilities" | "modes" | "config";
export interface NativeCatalogSection extends Omit<InventoryGroup, "kind"> {
  kind: NativeCatalogKind;
  items: NativeCatalogItem[];
  failure?: "timeout" | "unsupported" | "unavailable";
}
/** Keep the original stream identifiers and the three-list legacy endpoint stable. */
export interface NativeCatalogGroup extends InventoryGroup {
  items: NativeCatalogItem[];
  failure?: NativeCatalogSection["failure"];
  related?: NativeCatalogSection[];
}

// Requests contain public IDs only. Marketplace paths and native thread IDs
// must be re-established by the receiving workspace.
export const catalogLookup = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("app"), id: z.string().regex(/^[a-zA-Z0-9_.:-]{1,150}$/) }).strict(),
  z
    .object({
      kind: z.literal("plugin"),
      id: z.string().regex(/^[a-zA-Z0-9_.:-]{1,150}(?:@[a-zA-Z0-9_.:-]{1,150})?$/),
    })
    .strict(),
  z
    .object({
      kind: z.literal("search"),
      scope: z.enum(["all", "apps", "plugins"]),
      query: z
        .string()
        .trim()
        .min(2)
        .max(100)
        .regex(/^[^\p{Cc}\p{Cf}]+$/u),
    })
    .strict(),
]);
export type CatalogLookup = z.infer<typeof catalogLookup>;
export interface CatalogPreview {
  items: { name: string; label: string; description: string }[];
  description?: string;
  incomplete: boolean;
}

export interface ScheduledTask {
  id: string;
  title: string;
  prompt: string;
  enabled: boolean;
  schedule: string;
  displaySchedule: string;
  timezone: string;
  timing: string;
  nextRuns: string[];
  lastRun: string | null;
  conversationId: string | null;
  eventDriven: boolean;
  canEdit: boolean;
  canDelete: boolean;
  revision: string;
}
export interface GptCanvas {
  id: string;
  conversationId: string;
  title: string;
  type: string;
  content: string;
  version: number;
  revision: string;
}
export interface NativeWorkspaceReceipt {
  id: string;
  state: "pending" | "unknown" | "completed" | "failed";
  error: string;
  kind: "canvas" | "schedule";
  targetId: string;
}
