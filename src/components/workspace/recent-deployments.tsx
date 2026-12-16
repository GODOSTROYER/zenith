/**
 * "Recent deployments" on the Projects home (01): the workspace's newest
 * deployments across every project, each row opening that deployment.
 *
 * Desktop: status icon, project, change summary, environment, `Rev. N`,
 * relative time, chevron. Phone: two lines — project + time, then the
 * summary — as drawn; the environment and revision are dropped there.
 */
import Link from "next/link";
import { ChevronRight, CircleAlert, CircleCheck, CircleSlash, CircleX, LoaderCircle, RotateCcw } from "lucide-react";
import type { DeploymentStatus } from "@/lib/domain/types";
import { cx } from "@/lib/format";
import { TimeAgo } from "@/components/ui/time-ago";
import type { RecentDeployment } from "@/lib/view/workspace-home-estimate";

const STATUS: Record<DeploymentStatus, { word: string; Icon: typeof CircleCheck; className: string }> = {
  succeeded: { word: "Succeeded", Icon: CircleCheck, className: "text-ok" },
  failed: { word: "Failed", Icon: CircleX, className: "text-err" },
  awaiting_approval: { word: "Awaiting approval", Icon: CircleAlert, className: "text-warn" },
  planning: { word: "Planning", Icon: LoaderCircle, className: "text-signal-text motion-safe:animate-spin" },
  applying: { word: "Deploying", Icon: LoaderCircle, className: "text-signal-text motion-safe:animate-spin" },
  verifying: { word: "Verifying", Icon: LoaderCircle, className: "text-signal-text motion-safe:animate-spin" },
  rolling_back: { word: "Rolling back", Icon: LoaderCircle, className: "text-signal-text motion-safe:animate-spin" },
  rolled_back: { word: "Rolled back", Icon: RotateCcw, className: "text-ink-mute" },
  cancelled: { word: "Cancelled", Icon: CircleSlash, className: "text-ink-mute" },
};

export const deploymentStatusWord = (s: DeploymentStatus): string => STATUS[s]?.word ?? s;

/** "Production" — environment names are lower-case slugs in the store ("production", "staging"). */
const envLabel = (name: string) => (name ? name.charAt(0).toUpperCase() + name.slice(1) : name);

const COLS = "sm:grid-cols-[20px_minmax(0,180px)_minmax(0,1fr)_minmax(0,150px)_88px_minmax(0,104px)_16px]";

export function RecentDeployments({ deployments, className }: { deployments: RecentDeployment[]; className?: string }) {
  return (
    <section aria-labelledby="recent-deployments" className={className}>
      <h2 id="recent-deployments" className="text-[20px] font-semibold leading-7 text-ink">
        Recent deployments
      </h2>
      {deployments.length === 0 ? (
        <p className="mt-4 border-t border-line pt-4 text-[14px] text-ink-mute">
          No deployments yet. Each project&apos;s deploys will be listed here.
        </p>
      ) : (
        <ul className="mt-4 border-t border-line sm:mt-6">
          {deployments.map((d) => {
            const s = STATUS[d.status] ?? STATUS.cancelled;
            const Icon = s.Icon;
            return (
              <li key={d.id}>
                <Link
                  href={`/p/${d.projectSlug}/deploys/${d.id}`}
                  className={cx(
                    "grid grid-cols-[20px_minmax(0,1fr)_auto_16px] items-center gap-x-3 border-b border-line px-1 py-3.5 sm:min-h-[68px] sm:gap-x-6",
                    COLS,
                    "transition-colors duration-[var(--dur-fast)] hover:bg-inset focus-visible:outline-offset-[-2px]"
                  )}
                >
                  <span className="self-start pt-0.5 sm:self-center sm:pt-0">
                    <Icon aria-hidden="true" className={cx("h-[18px] w-[18px]", s.className)} />
                    <span className="sr-only">{s.word}: </span>
                  </span>
                  <span className="min-w-0">
                    <span className="block truncate text-[15px] font-semibold text-ink">{d.projectName}</span>
                    <span className="mt-0.5 block truncate text-[14px] text-ink-mute sm:hidden">{d.summary}</span>
                  </span>
                  <span className="hidden min-w-0 truncate text-[14.5px] font-medium text-ink sm:block" title={d.summary}>
                    {d.summary}
                  </span>
                  <span className="hidden min-w-0 truncate text-[14.5px] text-ink-mute sm:block">{envLabel(d.envName)}</span>
                  <span className="hidden font-mono text-[13px] text-ink-mute sm:block">
                    {d.revisionNumber != null ? `Rev. ${d.revisionNumber}` : ""}
                  </span>
                  <span className="self-start text-right text-[13.5px] text-ink-mute sm:self-center">
                    <TimeAgo iso={d.at} />
                  </span>
                  <ChevronRight aria-hidden="true" className="h-4 w-4 self-start text-ink-mute sm:self-center" />
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
