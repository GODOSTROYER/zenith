"use client";
/**
 * 47 Infrastructure drift (state 1) — what the provider finds against the
 * revision deployed in this environment.
 *
 * Real: `GET /api/environments/[id]/drift` (items, fields, revision, provider,
 * observedAt, simulated), the environment and its connection. Sandbox drift is
 * a demonstration and carries "Simulated". Stubs: "Keep live value"
 * (`drift.acceptLive`, write — changes nothing and says so), the monthly cost
 * of restoring (`drift.previewRestore`, read — "Example data"). "Restore
 * setting" opens the confirm page; the restore itself is the `drift.restore`
 * write stub there.
 */
import Link from "next/link";
import { useState } from "react";
import { Activity, ChevronDown, GitBranch, History } from "lucide-react";
import { PageLayout, TwoColumn } from "@/components/flow/page-layout";
import { ServiceMark } from "@/components/marks/service-mark";
import { SimulatedChip } from "@/components/screens/badges";
import { ExampleDataChip } from "@/components/screens/example-data-chip";
import { PageHeader } from "@/components/screens/page-header";
import { useSelectedEnv } from "@/components/screens/project-data";
import { useStubAction, useStubRead } from "@/components/screens/use-stub";
import { requiredRoleOf, useShell } from "@/components/shell/shell-context";
import { useProjectHref } from "@/components/shell/use-project-href";
import { Button } from "@/components/ui/button";
import { KeyValueList, KeyValueRow } from "@/components/ui/key-value";
import { StatusBadge } from "@/components/ui/status-badge";
import { TimeAgo } from "@/components/ui/time-ago";
import { useEnvironmentDrift } from "@/lib/client/plan-release-drift";
import type { DriftResponse } from "@/lib/drift";
import { cx } from "@/lib/format";
import { drift as driftStubs } from "@/lib/stubs/drift";
import {
  differencesText,
  driftActionShortfall,
  driftDifferenceCount,
  driftHostingText,
  driftItemViews,
  driftNodeMark,
  driftState,
  restoreCostText,
  restoreParams,
  type DriftItemView,
} from "@/lib/view/plan-release-drift";
import { envDisplayName, hostingFacts } from "@/lib/view/plan-release-manifest";
import { DriftStateNotice } from "./drift-states";

/** A link drawn as the kit's `primary` button (no link-button in the kit yet — see the S4 progress file). */
const PRIMARY_LINK =
  "inline-flex h-10 items-center justify-center gap-2 whitespace-nowrap rounded-ctl border border-transparent bg-signal px-4 text-[14px] font-semibold text-on-signal transition-colors hover:bg-signal-strong";

function DriftItemCard({
  view,
  envId,
  restoreHref,
  keepBlocked,
  restoreBlocked,
}: {
  view: DriftItemView;
  envId: string;
  restoreHref: string;
  keepBlocked: string | undefined;
  restoreBlocked: string | undefined;
}) {
  const [open, setOpen] = useState(false);
  const accept = useStubAction(driftStubs.acceptLive);
  const { item } = view;
  const detailsId = `drift-details-${view.key}`;
  return (
    <div>
      <article className="rounded-card border border-control-line bg-bg2 p-5 sm:p-6" aria-labelledby={`${detailsId}-title`}>
        <div className="flex items-start gap-3">
          <span className="mt-0.5 inline-flex shrink-0">
            <ServiceMark kind={driftNodeMark(item.nodeKind)} size={20} />
          </span>
          <div className="min-w-0 flex-1">
            <h3 id={`${detailsId}-title`} className="truncate text-[17px] font-semibold text-ink">
              {view.title}
            </h3>
            <p className="text-[13px] text-ink-mute">{view.kindLabel}</p>
          </div>
          <StatusBadge variant="pill" tone={view.status.tone}>
            {view.status.label}
          </StatusBadge>
        </div>
        <p className="mt-3 text-[14px] leading-6 text-ink-mute">{item.detail}</p>

        {view.fields.length > 0 && (
          <div className="mt-3 border-t border-line">
            {view.fields.map((f) => (
              <div key={f.field} className="border-b border-line py-1">
                {view.fields.length > 1 && <p className="pt-2 text-[12px] font-semibold uppercase tracking-wide text-ink-faint">{f.label}</p>}
                <KeyValueList divided aria-label={f.label}>
                  <KeyValueRow label={view.fields.length > 1 ? "Saved in Zenith" : `Saved in Zenith · ${f.label}`} value={f.expected} mono />
                  <KeyValueRow label="Running now" value={f.observed} mono />
                </KeyValueList>
              </div>
            ))}
          </div>
        )}

        <button
          type="button"
          aria-expanded={open}
          aria-controls={detailsId}
          onClick={() => setOpen((o) => !o)}
          className="mt-3 inline-flex min-h-9 items-center gap-2 rounded-ctl text-[14px] font-semibold text-ink hover:text-signal-text"
        >
          <ChevronDown aria-hidden="true" className={cx("h-4 w-4 transition-transform", open && "rotate-180")} />
          Configuration details
        </button>
        {open && (
          <div id={detailsId}>
          <KeyValueList aria-label="Configuration details" className="mt-1">
            {item.nodeId && <KeyValueRow label="Node id" value={item.nodeId} mono />}
            {item.externalRef && <KeyValueRow label="Provider id" value={item.externalRef} mono />}
            <KeyValueRow label="Kind" value={item.nodeKind} mono />
            <KeyValueRow label="Severity" value={item.severity === "high" ? "High" : item.severity === "medium" ? "Medium" : "Low"} />
            {view.fields.map((f) => (
              <KeyValueRow key={f.field} label="Field" value={f.field} mono />
            ))}
          </KeyValueList>
          </div>
        )}
      </article>

      {view.resolvable && (
        <div className="mt-4 flex flex-wrap justify-end gap-3 max-sm:grid max-sm:grid-cols-2">
          <Button
            variant="quiet"
            className="sm:min-w-[160px]"
            disabled={!!keepBlocked}
            disabledReason={keepBlocked}
            busy={accept.pending}
            onClick={() => void accept.run(envId, item.nodeId, view.fields.map((f) => f.field))}
          >
            Keep live value
          </Button>
          {restoreBlocked ? (
            <Button variant="primary" icon={<History aria-hidden="true" className="h-4 w-4" />} disabled disabledReason={restoreBlocked}>
              Restore setting
            </Button>
          ) : (
            <Link href={restoreHref} className={cx(PRIMARY_LINK, "sm:min-w-[180px]")}>
              <History aria-hidden="true" className="h-4 w-4" />
              Restore setting
            </Link>
          )}
        </div>
      )}
      {accept.last && (
        <p role="status" className="mt-2 text-right text-[13px] text-ink-mute">
          {accept.last.message}
        </p>
      )}
      {item.kind === "missing" && (
        <p className="mt-3 text-[13px] text-ink-mute">Deploying this environment again puts it back.</p>
      )}
    </div>
  );
}

function ProjectCheck({
  drift,
  envId,
  regionLabel,
  firstResolvable,
}: {
  drift: DriftResponse;
  envId: string;
  regionLabel: string | undefined;
  firstResolvable: DriftItemView | undefined;
}) {
  const preview = useStubRead(
    driftStubs.previewRestore,
    envId,
    firstResolvable?.item.nodeId ?? "",
    firstResolvable?.fields[0]?.field ?? ""
  );
  const count = driftDifferenceCount(drift.items);
  return (
    <section aria-labelledby="project-check-title">
      <h2 id="project-check-title" className="flex items-center gap-2.5 border-b border-line pb-3 text-[18px] font-semibold text-ink">
        <Activity aria-hidden="true" className="h-[18px] w-[18px]" />
        Project check
      </h2>
      <KeyValueList divided aria-label="Project check">
        <KeyValueRow label="Hosting" value={driftHostingText(drift, regionLabel)} />
        <KeyValueRow label="Differences" value={differencesText(count)} />
        {firstResolvable && (
          <KeyValueRow
            label="Monthly cost"
            value={
              <span className="flex items-center gap-2">
                <ExampleDataChip stubId={driftStubs.previewRestore.info.id} label={driftStubs.previewRestore.info.label} />
                <span className="text-[14px] font-medium text-ink">
                  {preview.data ? restoreCostText(preview.data.costDeltaUsd) : "…"}
                </span>
              </span>
            }
          />
        )}
      </KeyValueList>
      <p className="mt-4 border-t border-line pt-4 text-[13px] leading-5 text-ink-mute">
        This check excludes the changes in your draft. You can review them separately in the plan.
        {drift.simulated && " Sandbox drift is a demonstration: no real infrastructure was inspected."}
      </p>
      <p className="mt-3 text-[13px] text-ink-mute">
        <TimeAgo iso={drift.observedAt} prefix="Checked" />
      </p>
    </section>
  );
}

export function DriftScreen() {
  const { env } = useSelectedEnv();
  const { boot, catalog } = useShell();
  const href = useProjectHref();
  const deployed = Boolean(env?.deployedRevisionId);
  const fetch = useEnvironmentDrift(env?.id, deployed);
  const state = driftState({ deployed, data: fetch.data, error: fetch.error });
  const envName = env ? envDisplayName(env.name) : "This environment";
  const connection = boot?.connections.find((c) => c.id === env?.connectionId);
  const regionLabel = hostingFacts(env, connection, boot?.providers)?.region;
  const role = boot?.role;
  const keepBlocked = driftActionShortfall("keep", role, requiredRoleOf(catalog, "system.setEnvVar", "editor"));
  const restoreBlocked = driftActionShortfall("restore", role, requiredRoleOf(catalog, "deploy.apply", "editor"));

  const canCheck = state.kind !== "not-deployed" && state.kind !== "unsupported";
  const header = (
    <PageHeader
      back={{ href: href("plan"), label: "Plan" }}
      title="Infrastructure drift"
      meta="Compare the running project with the settings saved in Zenith."
      secondaryActions={
        canCheck ? (
          <Button variant="quiet" icon={<History aria-hidden="true" className="h-4 w-4" />} busy={fetch.loading && !!fetch.data} onClick={fetch.refresh}>
            Check again
          </Button>
        ) : undefined
      }
    />
  );

  if (state.kind !== "clear" && state.kind !== "drift")
    return (
      <PageLayout width="document">
        {header}
        <DriftStateNotice state={state} envName={envName} draftHref={href("draft")} onRetry={fetch.refresh} retrying={fetch.loading} />
      </PageLayout>
    );

  const { drift } = state;
  const views = driftItemViews(drift.items);
  const firstResolvable = views.find((v) => v.resolvable);

  const main = (
    <section aria-labelledby="drift-env-title">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 id="drift-env-title" className="flex items-center gap-2.5 text-[18px] font-semibold text-ink">
          <GitBranch aria-hidden="true" className="h-[18px] w-[18px]" />
          {envName}
          {drift.simulated && <SimulatedChip title="Sandbox drift is a demonstration — no real infrastructure was inspected." />}
        </h2>
        <span className="font-mono text-[13px] text-ink-mute">Revision {drift.revision.number}</span>
      </div>
      {views.length === 0 ? (
        <div className="rounded-card border border-control-line bg-bg2 p-6">
          <h3 className="text-[17px] font-semibold text-ink">No differences</h3>
          <p className="mt-1 text-[14px] text-ink-mute">
            Everything {drift.provider.displayName} reports matches revision {drift.revision.number}.
          </p>
        </div>
      ) : (
        <div className="flex flex-col gap-6">
          {views.map((v) => (
            <DriftItemCard
              key={v.key}
              view={v}
              envId={env!.id}
              restoreHref={href("plan/drift/restore", restoreParams(v.item))}
              keepBlocked={keepBlocked}
              restoreBlocked={restoreBlocked}
            />
          ))}
        </div>
      )}
    </section>
  );

  return (
    <PageLayout width="document">
      {header}
      <TwoColumn
        main={main}
        aside={<ProjectCheck drift={drift} envId={env!.id} regionLabel={regionLabel} firstResolvable={firstResolvable} />}
        asideWidth="md"
        asideLabel="Project check"
      />
    </PageLayout>
  );
}
