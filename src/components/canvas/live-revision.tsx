"use client";
/**
 * What the selected environment runs: "Revision N" (05, bottom-right of the
 * canvas) or "● Live now  Revision N" (11, 14, top-left behind a panel).
 *
 * Real data only: `selectedEnv.deployedRevisionId` resolved against the
 * project payload's revision metadata (`GET /api/projects/:slug` →
 * `revisions[]`, each `{ id, number }`), so no extra request. An environment
 * that was never deployed renders nothing in the corner and "Not deployed" in
 * the badge — the badge sits where a reader looks for "what is live", and an
 * empty spot there would read as "still loading".
 */
import { useProjectData, type RevisionMeta } from "@/components/shell/project-context";
import { cx } from "@/lib/format";

export interface LiveRevisionProps {
  variant: "corner" | "badge";
  className?: string;
}

/** "Revision 2" for the deployed revision, or null when nothing is deployed / it is unknown. */
export function revisionLabel(
  deployedRevisionId: string | undefined,
  revisions: readonly Pick<RevisionMeta, "id" | "number">[]
): string | null {
  if (!deployedRevisionId) return null;
  const rev = revisions.find((r) => r.id === deployedRevisionId);
  return rev ? `Revision ${rev.number}` : null;
}

export function LiveRevision({ variant, className }: LiveRevisionProps) {
  const { selectedEnv, revisions } = useProjectData();
  const deployed = Boolean(selectedEnv?.deployedRevisionId);
  const label = revisionLabel(selectedEnv?.deployedRevisionId, revisions);

  if (variant === "corner") {
    if (!label) return null;
    return (
      <p
        className={cx("font-mono text-[12.5px] tnum text-ink-mute", className)}
        title={selectedEnv ? `${selectedEnv.name} runs ${label.toLowerCase()}` : undefined}
      >
        {label}
      </p>
    );
  }

  if (!selectedEnv) return null;
  if (!deployed)
    return (
      <p className={cx("inline-flex items-center gap-2 text-[13.5px] text-ink-mute", className)}>
        <span aria-hidden="true" className="h-2 w-2 rounded-full bg-ink-faint" />
        Not deployed
      </p>
    );
  return (
    <p className={cx("inline-flex items-center gap-2.5 text-[13.5px]", className)}>
      <span className="inline-flex items-center gap-2 font-medium text-ink">
        <span aria-hidden="true" className="h-2 w-2 rounded-full bg-ok" />
        Live now
      </span>
      {/* A deployed revision missing from the metadata is still live; say so without a number. */}
      <span className="font-mono text-[12.5px] tnum text-ink-mute">{label ?? "Revision —"}</span>
    </p>
  );
}
