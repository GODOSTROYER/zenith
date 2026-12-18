"use client";
/**
 * 46 Connection health, state 2 — one connection.
 *
 * Real: provider, label, status pill and sentence (bootstrap connection +
 * platform `ConnectionView` when present), the masked account id
 * (`identity.accountId`), last checked, granted / declared permissions, and
 * "Check access again" and the AWS deploy role’s recorded name, not the
 * ARN. Reconnect is a separate lifecycle action.
 */
import { useState } from "react";
import { ChevronDown, Link2, RefreshCw, SearchX, ShieldCheck } from "lucide-react";
import { DetailCard } from "@/components/flow/detail-card";
import { PageLayout } from "@/components/flow/page-layout";
import { PageHeader } from "@/components/screens/page-header";
import { useRunAction } from "@/components/screens/use-run-action";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { StatusBadge } from "@/components/ui/status-badge";
import { cx } from "@/lib/format";
import {
  isUpcomingCloudOption,
  checkGate,
  connectionDetail,
  formatUtcTime,
  hostingGate,
} from "@/lib/view/setup-connections";
import { AvailabilityChip, CloudError, CloudSkeleton, LinkButton } from "./parts";
import { useCloudData, useCloudHref } from "./use-cloud-data";

export function ConnectionDetailScreen({ connectionId, awsOnly = false }: { connectionId: string; awsOnly?: boolean }) {
  const data = useCloudData();
  const { href } = useCloudHref();
  const back = { href: href("health"), label: "Connections" };

  if (data.loading)
    return (
      <PageLayout width="narrow">
        <PageHeader back={back} title="Connection" />
        <CloudSkeleton rows={2} />
      </PageLayout>
    );
  if (!data.ready)
    return (
      <PageLayout width="narrow">
        <PageHeader back={back} title="Connection" />
        <CloudError error={data.error} onRetry={data.refresh} />
      </PageLayout>
    );

  const view = connectionDetail(connectionId, { providers: data.providers, connections: data.connections, views: data.views });
  if (!view)
    return (
      <PageLayout width="narrow">
        <PageHeader back={back} title="Connection not found" />
        <EmptyState
          icon={<SearchX className="h-5 w-5" aria-hidden="true" />}
          title="This connection isn't in this workspace"
          body="It may have been disconnected, or the link points to another workspace."
          action={<LinkButton href={back.href}>Back to connections</LinkButton>}
        />
      </PageLayout>
    );

  return <Detail betaHistoryOnly={awsOnly && isUpcomingCloudOption(view.providerId, true)} key={view.connectionId} view={view} backHref={back.href} role={data.role} refresh={data.refresh} />;
}

function Detail({
  view,
  betaHistoryOnly,
  backHref,
  role,
  refresh,
}: {
  view: NonNullable<ReturnType<typeof connectionDetail>>;
  betaHistoryOnly: boolean;
  backHref: string;
  role: ReturnType<typeof useCloudData>["role"];
  refresh: () => void;
}) {
  const { run, busy } = useRunAction(refresh);
  const [reviewReconnect, setReviewReconnect] = useState(false);
  const [open, setOpen] = useState(false);
  const checked = formatUtcTime(view.checkedAt);
  const betaBlock = betaHistoryOnly ? "Previous connection: new provider checks and reconnect are not offered in this beta." : undefined;
  const check = betaBlock ?? (view.revoked ? "This connection has been revoked." : checkGate(role));
  const reconnectGate = betaBlock ?? hostingGate(role);
  const permissions = view.grantedPermissions.length ? view.grantedPermissions : view.declaredPermissions;
  const declaredOnly = view.declaredPermissions.filter((p) => !view.grantedPermissions.includes(p));

  return (
    <PageLayout width="narrow">
      <PageHeader
        back={{ href: backHref, label: "Connections" }}
        secondaryActions={
          <span className="text-[13px] text-ink-mute">
            {checked ? (
              <>
                Last checked <span aria-hidden="true">·</span> <span className="tabular-nums">{checked}</span>
              </>
            ) : (
              "Not checked yet"
            )}
          </span>
        }
        title={view.title}
        meta={
          <span className="inline-flex flex-wrap items-center gap-2">
            <span>{view.subline}</span>
            <AvailabilityChip label={view.availability} />
          </span>
        }
      />

      <DetailCard
        icon={<ShieldCheck aria-hidden="true" className="h-[18px] w-[18px]" strokeWidth={1.75} />}
        title={view.label}
        trailing={
          <StatusBadge tone={view.pill.tone} variant="pill">
            {view.pill.word}
          </StatusBadge>
        }
        divided={false}
      >
        <p className="text-[14px] leading-6 text-ink-mute">{view.sentence}</p>
        <div className="mt-4 border-t border-line">
          {view.showDeployRole && (
            <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-1 py-4">
              <span className="text-[14px] text-ink-mute">Configured deployment role</span>
              <span className="min-w-0 break-all font-mono text-[14px] text-ink">{view.deployRole ?? "Not recorded"}</span>
            </div>
          )}
          <button
            type="button"
            aria-expanded={open}
            aria-controls="permission-details"
            onClick={() => setOpen((v) => !v)}
            className={cx(
              "-mx-1.5 flex min-h-10 items-center gap-2 rounded-ctl px-1.5 text-[14px] font-semibold text-ink hover:bg-inset",
              view.showDeployRole ? "mt-0" : "mt-3"
            )}
          >
            <ChevronDown
              aria-hidden="true"
              className={cx("h-4 w-4 transition-transform duration-[var(--dur-fast)]", !open && "-rotate-90")}
            />
            Permission details
          </button>
          {open && (
            <div id="permission-details" className="mt-2 space-y-3 text-[13px] text-ink-mute">
              {permissions.length === 0 ? (
                <p>No permissions are recorded for this connection yet. Check access to record them.</p>
              ) : (
                <>
                  <p>
                    {view.grantedPermissions.length
                      ? "Recorded at the last check:"
                      : "Declared by the provider (not a live check):"}
                  </p>
                  <ul className="space-y-1.5 border-l border-line pl-4">
                    {permissions.map((p) => (
                      <li key={p} className="break-words font-mono text-[12.5px]">
                        {p}
                      </li>
                    ))}
                  </ul>
                </>
              )}
              {view.grantedPermissions.length > 0 && declaredOnly.length > 0 && (
                <>
                  <p>Declared by the provider today (metadata, not a live check):</p>
                  <ul className="space-y-1.5 border-l border-line pl-4">
                    {declaredOnly.map((p) => (
                      <li key={p} className="break-words font-mono text-[12.5px]">
                        {p}
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </div>
          )}
        </div>
      </DetailCard>

      {reviewReconnect && view.offersReconnect && !reconnectGate && (
        <section id="reconnect-review" aria-label="Reconnect review" className="mt-4 rounded-card border border-line bg-inset p-4">
          <h2 className="text-sm font-semibold">Reconnect review</h2>
          <p className="mt-1 text-sm text-ink-mute">
            No verification or rotation was started. If the trust policy changed, use the connection administration screen to review a rotation separately.
          </p>
          <LinkButton href="/platform/connections" className="mt-3">Open connection administration</LinkButton>
        </section>
      )}
      <div className="mt-6 flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
        <LinkButton href={backHref} className="w-full sm:w-auto sm:min-w-[102px]">
          Cancel
        </LinkButton>
        <Button
          variant={view.offersReconnect ? "quiet" : "primary"}
          className="w-full sm:w-auto"
          busy={busy}
          disabled={Boolean(check)}
          disabledReason={check}
          icon={<RefreshCw aria-hidden="true" className="h-4 w-4" strokeWidth={1.75} />}
          onClick={() => void run(view.platformOnly ? "connection.verify" : "connection.check", { input: { connectionId: view.connectionId } })}
        >
          Check access again
        </Button>
        {view.offersReconnect && (
          <Button
            variant="primary"
            className="w-full sm:w-auto sm:min-w-[206px]"
            disabled={Boolean(reconnectGate)}
            disabledReason={reconnectGate}
            aria-expanded={reviewReconnect}
            icon={<Link2 aria-hidden="true" className="h-4 w-4" strokeWidth={1.75} />}
            onClick={() => setReviewReconnect(value => !value)}
          >
            {reviewReconnect ? "Close reconnect review" : "Review reconnect"}
          </Button>
        )}
      </div>
    </PageLayout>
  );
}
