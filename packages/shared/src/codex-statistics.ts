// Aggregate-only responses. No account, thread, process or provider identifiers.
export type UsagePeriod = { date: string; tokens: number };
export type CodexStatistics = {
  machineId: string;
  at: string;
} & (
  | {
      kind: "usage";
      total?: number;
      peak?: number;
      longestSeconds?: number;
      streak?: number;
      longestStreak?: number;
      days: UsagePeriod[];
    }
  | {
      kind: "process";
      resident?: number;
      footprint?: number;
      active?: number;
      live?: number;
      queued?: number;
      loaded?: number;
      additional?: boolean;
    }
);
/** Native estimate for an explicitly selected chat. Monetary values are
 * integer millionths and stay distinct from the native dollar amount. */
export interface ChatUsage {
  creditsMicros: number;
  estimatedUsdMicros?: number;
  nativeUsdMicros?: number;
  groups: {
    model?: string;
    effort?: string;
    speed?: string;
    creditsMicros: number;
    total?: number;
    input?: number;
    fresh?: number;
    cached?: number;
    output?: number;
  }[];
  incomplete: boolean;
}

export type StatisticsKind = CodexStatistics["kind"];
