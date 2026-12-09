/**
 * Level of one application log line, for the Observe log filter.
 *
 * `level` is present ONLY when it is genuinely known:
 *  - `levelSource: "parsed"`    the line itself names it (JSON `level`/`severity`,
 *                               `level=…`, or an uppercase `INFO`/`WARN`/`ERROR` token
 *                               near the start). Pino numeric levels count.
 *  - `levelSource: "simulated"` Zenith's sandbox generator chose it; the line is
 *                               not real provider output.
 * Otherwise both fields are absent = level unknown. stderr is NOT promoted to
 * error and stdout is NOT promoted to info: a stream says where a line was
 * written, not how severe it is. Failure vocabulary ("Exception") is not parsed
 * either. The UI must treat a missing `level` as "unknown", never as info.
 */
import { inferExplicitSeverity } from "./normalize";
import type { Severity } from "./types";

export type LogLevel = "debug" | "info" | "warn" | "error";
export type LogLevelSource = "parsed" | "simulated";

export interface LevelInfo {
  level?: LogLevel;
  levelSource?: LogLevelSource;
}

/** trace→debug, fatal→error (the filter has four levels); unknown→undefined. */
export function toLogLevel(s: Severity): LogLevel | undefined {
  switch (s) {
    case "trace":
    case "debug":
      return "debug";
    case "info":
      return "info";
    case "warn":
      return "warn";
    case "error":
    case "fatal":
      return "error";
    default:
      return undefined;
  }
}

/** Level named by the line text; `{}` when it names none. `stream` is accepted to document that it is ignored. */
export function parseLogLevel(line: string, _stream?: string): LevelInfo {
  const level = toLogLevel(inferExplicitSeverity(line).severity);
  return level ? { level, levelSource: "parsed" } : {};
}

/** Keep a level a producer already set; otherwise parse the text. */
export function withLogLevel<T extends { line: string; stream?: string } & LevelInfo>(l: T): T {
  if (l.level) return l;
  return { ...l, ...parseLogLevel(l.line, l.stream) };
}
