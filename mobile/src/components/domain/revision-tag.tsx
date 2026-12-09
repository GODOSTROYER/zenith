import { Chip, type StatusTone } from "@/components/ui";
import { rev } from "@/lib/format";

/** A revision, written `r12` in mono — the same everywhere. */
export function RevisionTag({ number, tone = "neutral" }: { number: number | undefined; /** `signal` for a proposed revision; neutral otherwise */ tone?: StatusTone }) {
  return <Chip label={rev(number)} mono tone={tone} />;
}
