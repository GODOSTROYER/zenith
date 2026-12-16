/**
 * 45 Source activity — the pure parts: push filtering, status words and the
 * UTC times the design prints. The pushes themselves are example data from the
 * `sources.pushes` stub (Zenith doesn't receive GitHub pushes yet).
 */
import type { Push, PushStatus } from "@/lib/stubs/sources";

export type PushFilter = "all" | "failed" | "skipped";

export const PUSH_FILTERS: { value: PushFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "failed", label: "Failed" },
  { value: "skipped", label: "Skipped" },
];

/** Narrow a newest-first push list to one status; "all" keeps every push. */
export function filterPushes<P extends Pick<Push, "status">>(pushes: readonly P[], filter: PushFilter): P[] {
  return filter === "all" ? [...pushes] : pushes.filter((p) => p.status === filter);
}

/** `?filter=` → a known filter, defaulting to "all". */
export function parsePushFilter(raw: string | null | undefined): PushFilter {
  return raw === "failed" || raw === "skipped" ? raw : "all";
}

export const PUSH_STATUS: Record<PushStatus, { label: string; tone: "ok" | "idle" | "err" }> = {
  delivered: { label: "Delivered", tone: "ok" },
  skipped: { label: "Skipped", tone: "idle" },
  failed: { label: "Failed", tone: "err" },
};

/** What the empty list says under each filter. */
export function emptyPushesText(filter: PushFilter): string {
  if (filter === "failed") return "No failed deliveries.";
  if (filter === "skipped") return "No skipped pushes.";
  return "No pushes yet.";
}

const pad = (n: number) => String(n).padStart(2, "0");

/** "10:01" in UTC. */
export function utcClock(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

/** "Today · 09:48 UTC", "Yesterday · …", or "4 Dec 2026 · …" — UTC days, as the times are UTC. */
export function deliveryDateLine(iso: string, now: string | Date): string {
  const d = new Date(iso);
  const n = typeof now === "string" ? new Date(now) : now;
  if (Number.isNaN(d.getTime())) return "";
  const day = (x: Date) => Date.UTC(x.getUTCFullYear(), x.getUTCMonth(), x.getUTCDate());
  const diff = Math.round((day(n) - day(d)) / 86_400_000);
  const label =
    diff === 0
      ? "Today"
      : diff === 1
        ? "Yesterday"
        : d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  return `${label} · ${utcClock(iso)} UTC`;
}

/** Short commit id as printed ("a319f2c"). */
export function shortSha(sha: string): string {
  return sha.slice(0, 7);
}
