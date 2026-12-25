/** Expiry of one environment on its own page: what is happening, and the two ways out of it. */
import type { WorkspaceRole } from "@/lib/domain/roles";
import { lifetimeNextStep, utcMinute, type LifetimeSummary } from "@/lib/env-lifetime/view";
import { Callout } from "@/components/ui/callout";
import { PlatformLinkButton } from "../../_components/platform-page";

export function EnvironmentExpiry({ summary, role, environmentId, projectSlug }: { summary: LifetimeSummary; role: WorkspaceRole | "none"; environmentId: string; projectSlug: string }) {
  if (summary.state !== "expired" && summary.state !== "expiring") return null;
  const expired = summary.state === "expired";
  return (
    <Callout tone="warn" live="off" title={summary.text.replace(/\.$/, "")}
      actions={<div className="mt-3 flex flex-wrap gap-2">
        {expired && <PlatformLinkButton href="#teardown">Go to teardown</PlatformLinkButton>}
        {role === "admin" && <PlatformLinkButton href={`/p/${encodeURIComponent(projectSlug)}/settings?env=${encodeURIComponent(environmentId)}#environments`}>Extend</PlatformLinkButton>}
      </div>}>
      <p>{lifetimeNextStep(summary, role)} Nothing is deleted automatically, and AWS keeps charging until it is torn down.</p>
      {expired && <p className="mt-1">New deploys are off. Rollback and teardown still work.</p>}
      {(summary.at || summary.reviewOpenedAt) && <p className="mt-1 text-[13px] text-ink-mute">
        {summary.at && <>{expired ? "Expired" : "Expires"} <time dateTime={summary.at}>{utcMinute(summary.at)}</time>.</>}
        {summary.reviewOpenedAt && <> Teardown review opened <time dateTime={summary.reviewOpenedAt}>{utcMinute(summary.reviewOpenedAt)}</time>.</>}
      </p>}
    </Callout>
  );
}
