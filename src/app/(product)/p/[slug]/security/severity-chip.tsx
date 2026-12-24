/**
 * A finding's severity as a kit `Chip`: status tones only (high → err,
 * medium → warn, low → neutral), sentence case, and a tooltip that explains
 * severity rather than the change risk `RiskBadge` describes.
 */
import type { SecurityFinding } from "@/lib/domain/types";
import { Chip, type ChipTone } from "@/components/ui/chip";

type Severity = SecurityFinding["severity"];

const TONE: Record<Severity, ChipTone> = { high: "err", medium: "warn", low: "neutral" };
const LABEL: Record<Severity, string> = { high: "High", medium: "Medium", low: "Low" };
const EXPLAIN: Record<Severity, string> = {
  high: "High severity — review first.",
  medium: "Medium severity.",
  low: "Low severity.",
};

export function SeverityChip({ severity, className }: { severity: Severity; className?: string }) {
  return (
    <Chip tone={TONE[severity]} title={EXPLAIN[severity]} className={className}>
      {LABEL[severity]}
    </Chip>
  );
}

/** "fixed, not deployed" → "Fixed, not deployed": the stored labels stay lowercase for exports. */
export const sentence = (text: string) => (text ? text[0].toUpperCase() + text.slice(1) : text);
