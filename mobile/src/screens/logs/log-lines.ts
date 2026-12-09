/** Local filtering and export of the log lines already loaded. Nothing here asks the server. */
import type { LogLine } from "@/lib/types";

export type LevelFilter = "all" | "warn" | "error";

const RANK: Record<LogLine["level"], number> = { debug: 0, info: 1, warn: 2, error: 3 };
const FLOOR: Record<LevelFilter, number> = { all: 0, warn: 2, error: 3 };

/** The contract does not promise an order; the newest line belongs at the end. */
export const oldestFirst = (lines: LogLine[]): LogLine[] => [...lines].sort((a, b) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : 0));

export const countAtLeast = (lines: LogLine[], level: LevelFilter) => lines.filter((line) => RANK[line.level] >= FLOOR[level]).length;

/** Lines at or above `level` whose message contains `query` (case-insensitive). */
export function filterLines(lines: LogLine[], level: LevelFilter, query: string): LogLine[] {
  const needle = query.trim().toLowerCase();
  if (level === "all" && !needle) return lines;
  return lines.filter((line) => RANK[line.level] >= FLOOR[level] && (!needle || line.message.toLowerCase().includes(needle)));
}

/** Plain text for the clipboard: full timestamp, level, message — one line each. */
export const linesAsText = (lines: LogLine[]) => lines.map((line) => `${line.ts} ${line.level.toUpperCase().padEnd(5)} ${line.message}`).join("\n");
