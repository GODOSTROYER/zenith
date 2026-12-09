/**
 * Arithmetic and wording for the Cost screen. Everything here works on an
 * estimate (the Zenith price table applied to a manifest) — never on a bill.
 */
import type { StatusTone } from "@/components/ui";
import type { CostLine } from "@/lib/types";

/** Largest first; ties by name so the order is stable between refreshes. */
export function sortLines(lines: CostLine[]): CostLine[] {
  return [...lines].sort((a, b) => b.monthlyUsd - a.monthlyUsd || a.nodeName.localeCompare(b.nodeName));
}

/** "54%", "<1%", or "—" for a line that adds nothing to the estimate. */
export function shareLabel(value: number, total: number): string {
  if (total <= 0 || value <= 0) return "—";
  const pct = (value / total) * 100;
  return pct < 1 ? "<1%" : `${Math.round(pct)}%`;
}

export interface BudgetState {
  /** estimate as a whole percent of the budget */
  pct: number;
  /** quiet until the estimate nears the budget: warn at 80%, err at 100% */
  tone: Extract<StatusTone, "neutral" | "warn" | "err">;
  /** budget minus estimate; negative when over */
  headroomUsd: number;
}

export function budgetState(monthlyUsd: number, budgetUsd: number): BudgetState {
  const ratio = monthlyUsd / budgetUsd;
  return {
    pct: Math.round(ratio * 100),
    tone: ratio >= 1 ? "err" : ratio >= 0.8 ? "warn" : "neutral",
    headroomUsd: budgetUsd - monthlyUsd,
  };
}

/** Services run your code; everything else is what they use. The bar and its legend split on this. */
export const lineTone = (line: CostLine): Extract<StatusTone, "info" | "neutral"> => (line.nodeType === "service" ? "info" : "neutral");

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Axis label for a history month: "2026-07" → "Jul"; anything already worded is shortened to three letters. */
export function monthLabel(month: string): string {
  const iso = /^\d{4}-(\d{2})/.exec(month);
  if (iso) return MONTHS[Number(iso[1]) - 1] ?? month;
  return month.length > 3 ? month.slice(0, 3) : month;
}
