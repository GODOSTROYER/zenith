"use client";
/**
 * 49 Deployment readiness, state 1 — "Checks".
 *
 * Every check is composed from real reads (deploy plan in plan mode,
 * validation issues, security findings, secret presence, drift, budget,
 * hosting connection) by `composeReadinessChecks`; each shows its source.
 * Nothing here executes — "Deploy" opens the plan-first confirm for
 * `deploy.apply`, and "Request approval" goes to state 3.
 */
import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Activity,
  Ban,
  ChevronDown,
  CircleCheck,
  Cloud,
  FileText,
  History,
  Pencil,
  Play,
  Shield,
  ShieldCheck,
  TriangleAlert,
  Wallet,
} from "lucide-react";
import { PageLayout, TwoColumn } from "@/components/flow/page-layout";
import { ActionConfirm, ErrorNote } from "@/components/screens/action-confirm";
import { ExampleDataChip } from "@/components/screens/example-data-chip";
import { PageHeader } from "@/components/screens/page-header";
import { useStubRead } from "@/components/screens/use-stub";
import { TopBarActions } from "@/components/shell/slots";
import { GimbalMark } from "@/components/marks/gimbal-mark";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { IconTile } from "@/components/ui/icon-tile";
import { StatusBadge } from "@/components/ui/status-badge";
import { useReadinessReads } from "@/lib/client/plan-release-readiness";
import { readiness } from "@/lib/stubs/readiness";
import {
  composeReadinessChecks,
  deployersLine,
  releaseCta,
  stubOnlyChecks,
  summarizeChecks,
  type ReleaseCheck,
} from "@/lib/view/plan-release-readiness";
import { MonthlyEstimateCard } from "./_shared/estimate-card";
import { LinkButton } from "./_shared/link-button";
import { NoEnvironment, ReleaseSkeleton } from "./_shared/states";
import { useRelease } from "./_shared/use-release";

const KIND_ICON: Record<ReleaseCheck["kind"], typeof Shield> = {
  secret: ShieldCheck,
  drift: Pencil,
  validation: FileText,
  security: Shield,
  budget: Wallet,
  connection: Cloud,
  provider: Cloud,
  plan: TriangleAlert,
};

function CheckRow({ check }: { check: Pick<ReleaseCheck, "kind" | "status" | "title" | "detail" | "source" | "fix"> }) {
  const Icon = check.status === "pass" ? CircleCheck : check.status === "blocker" ? Ban : KIND_ICON[check.kind];
  return (
    <li className="flex items-start gap-4 border-t border-line py-4 first:border-t-0">
      {check.status === "pass" ? (
        <span className="mt-0.5 inline-flex h-9 w-9 shrink-0 items-center justify-center text-ok" aria-hidden="true">
          <Icon className="h-[18px] w-[18px]" strokeWidth={1.75} />
        </span>
      ) : check.status === "blocker" ? (
        // IconTile has no error tone; same geometry, error tint.
        <span aria-hidden="true" className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-card bg-err-dim text-err">
          <Icon className="h-[18px] w-[18px]" strokeWidth={1.75} />
        </span>
      ) : (
        <IconTile tone="signal" size={36}>
          <Icon strokeWidth={1.75} />
        </IconTile>
      )}
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <h3 className="text-[15px] font-semibold leading-6 text-ink">{check.title}</h3>
          {check.status === "blocker" && (
            <StatusBadge tone="err" variant="pill">
              Blocks deploy
            </StatusBadge>
          )}
        </div>
        <p className="mt-0.5 text-[14px] leading-5 text-ink-mute [overflow-wrap:anywhere]">{check.detail}</p>
        <p className="mt-1 text-[12px] leading-4 text-ink-faint">{check.source}</p>
      </div>
      {check.fix && (
        <LinkButton href={check.fix.href} className="shrink-0">
          {check.fix.label}
        </LinkButton>
      )}
    </li>
  );
}

export function ReadinessScreen() {
  const r = useRelease();
  const { env, data, boot } = r;
  const reads = useReadinessReads({
    projectId: r.projectId,
    workspaceId: boot?.workspace.id,
    env,
    manifestHash: data.manifestHash,
  });
  const [confirming, setConfirming] = useState(false);
  const router = useRouter();

  // The stub is read only for kinds the real composition cannot produce (today: none).
  const stub = useStubRead(readiness.check, r.projectId, env?.id ?? "", { projectSlug: r.slug });
  const stubChecks = useMemo(() => stubOnlyChecks(stub.data?.checks ?? []), [stub.data]);

  const connection = useMemo(() => {
    const conn = boot?.connections.find((c) => c.id === env?.connectionId);
    const provider = conn ? boot?.providers.find((p) => p.id === conn.provider) : undefined;
    return { label: conn?.label, status: conn?.status, providerName: provider?.displayName, availability: provider?.availability };
  }, [boot, env?.connectionId]);

  const plan = reads.plan.plan;
  const checks = useMemo(() => {
    if (!env || !plan || !reads.drift || !reads.secrets) return undefined;
    return composeReadinessChecks({
      envName: r.envName,
      environmentId: env.id,
      plan,
      workingIssues: data.workingIssues,
      findings: data.findings,
      manifest: r.working,
      secrets: reads.secrets,
      drift: reads.drift,
      budgetUsdMonthly: env.policies.budgetUsdMonthly,
      projectedMonthlyUsd: r.changeset?.projectedMonthlyUsd ?? 0,
      connection,
      links: r.links,
    });
  }, [env, plan, reads.drift, reads.secrets, r.envName, r.working, r.changeset, r.links, data.workingIssues, data.findings, connection]);

  if (!env) return <NoEnvironment title="Deployment readiness" />;

  const open = checks?.filter((c) => c.status !== "pass") ?? [];
  const passed = checks?.filter((c) => c.status === "pass") ?? [];
  const summary = summarizeChecks(checks ?? []);
  const cta = releaseCta({
    role: r.role,
    requiredRole: plan?.requiredRole,
    requiresApproval: plan?.requiresApproval ?? env.policies.approvalRequired,
    changeCount: r.changeCount,
    deployed: Boolean(env.deployedRevisionId),
    blockers: summary.blockers,
  });
  const deployers = deployersLine({
    envName: r.envName,
    approvalRequired: env.policies.approvalRequired,
    role: r.role,
    members: boot?.members ?? [],
    viewerId: boot?.user?.id,
  });

  const header = (
    <PageHeader
      back={{ href: r.href("draft"), label: "Edit draft" }}
      secondaryActions={
        <Button
          icon={<History aria-hidden="true" className="h-4 w-4" strokeWidth={1.75} />}
          onClick={reads.checkAgain}
          busy={reads.rechecking && !reads.loading}
        >
          Check again
        </Button>
      }
      title="Deployment readiness"
      meta={r.meta}
    />
  );

  const simulate = (
    <TopBarActions>
      <LinkButton href={r.href("", { panel: "simulate" })} icon={<Play aria-hidden="true" strokeWidth={1.75} />} size="sm">
        Simulate changes
      </LinkButton>
    </TopBarActions>
  );

  if (reads.plan.error && !plan)
    return (
      <PageLayout>
        {simulate}
        {header}
        <ErrorNote error={reads.plan.error} />
        <p className="mt-4 text-[14px] text-ink-mute">The checks start from the deployment plan. Press Check again to retry.</p>
      </PageLayout>
    );

  if (!checks || !r.estimate)
    return (
      <PageLayout>
        {simulate}
        {header}
        <ReleaseSkeleton label="Checking the release" />
      </PageLayout>
    );

  const noChanges = r.changeCount === 0;

  return (
    <PageLayout>
      {simulate}
      {header}
      <TwoColumn
        asideLabel="Monthly estimate"
        main={
          <div className="min-w-0">
            {noChanges && (
              <Callout tone="info" className="mb-6">
                {env.deployedRevisionId
                  ? `${r.envName} already runs the draft — there is nothing to release. The checks below still describe ${r.envName}.`
                  : `The draft is empty, so there is nothing to release to ${r.envName} yet.`}
              </Callout>
            )}
            <h2 className="flex items-center gap-3 border-b border-line pb-4 text-[19px] font-semibold leading-7 text-ink">
              {open.length ? (
                <Activity aria-hidden="true" className="h-5 w-5 text-signal-text" strokeWidth={1.75} />
              ) : (
                <CircleCheck aria-hidden="true" className="h-5 w-5 text-ok" strokeWidth={1.75} />
              )}
              {summary.heading}
            </h2>
            {open.length > 0 && (
              <ul aria-label="Checks that need attention">
                {open.map((c) => (
                  <CheckRow key={c.id} check={c} />
                ))}
              </ul>
            )}

            <details className="group border-y border-line" open={open.length === 0 || undefined}>
              <summary className="flex cursor-pointer list-none items-center gap-3 py-4 text-[15px] font-semibold text-ink [&::-webkit-details-marker]:hidden">
                <CircleCheck aria-hidden="true" className="h-[18px] w-[18px] text-ok" strokeWidth={1.75} />
                <span className="flex-1">
                  Show passed checks <span className="font-normal text-ink-mute">({passed.length})</span>
                </span>
                <ChevronDown aria-hidden="true" className="h-4 w-4 text-ink-mute transition-transform group-open:rotate-180" />
              </summary>
              <ul className="pb-2">
                {passed.map((c) => (
                  <CheckRow key={c.id} check={c} />
                ))}
              </ul>
            </details>

            {stubChecks.length > 0 && (
              <section className="mt-6" aria-labelledby="stub-checks">
                <div className="flex items-center gap-2">
                  <h2 id="stub-checks" className="text-[15px] font-semibold text-ink">
                    Not checked by Zenith yet
                  </h2>
                  <ExampleDataChip stubId={readiness.check.info.id} />
                </div>
                <ul>
                  {stubChecks.map((c) => (
                    <CheckRow key={c.id} check={c} />
                  ))}
                </ul>
              </section>
            )}

            <LinkButton
              href={r.href("", { panel: "gimbal", ask: `Is ${data.project.name} ready to deploy to ${r.envName}?` })}
              icon={<GimbalMark size={20} />}
              className="mt-4 -ml-1 border-transparent bg-transparent px-1 hover:bg-inset"
            >
              Ask Gimbal
            </LinkButton>
          </div>
        }
        aside={
          <div className="flex flex-col gap-4">
            <MonthlyEstimateCard estimate={r.estimate}>
              <LinkButton href={r.href("draft/release-plan")} icon={<FileText aria-hidden="true" strokeWidth={1.75} />} block>
                View plan
              </LinkButton>
              {cta.kind === "deploy" && (
                <Button variant="primary" block onClick={() => setConfirming(true)} disabled={reads.rechecking} disabledReason="Checking again…">
                  Deploy to {r.envName}
                </Button>
              )}
              {cta.kind === "request" && (
                <LinkButton href={r.href("draft/approval")} variant="primary" block>
                  Request approval
                </LinkButton>
              )}
              {(cta.kind === "resolve" || cta.kind === "nothing") && (
                <Button
                  variant="primary"
                  block
                  disabled
                  disabledReason={cta.reason}
                  icon={<ShieldCheck aria-hidden="true" className="h-4 w-4" strokeWidth={1.75} />}
                >
                  {cta.kind === "resolve" ? "Resolve checks to continue" : "Nothing to deploy"}
                </Button>
              )}
            </MonthlyEstimateCard>
            {cta.kind === "restricted" && <p className="text-[13px] leading-5 text-ink-mute">{cta.reason}</p>}
            <p className="text-[13px] leading-5 text-ink-mute">{deployers}</p>
          </div>
        }
      />
      {cta.kind === "deploy" && (
        <ActionConfirm
          open={confirming}
          onClose={() => setConfirming(false)}
          actionId="deploy.apply"
          input={{ projectId: r.projectId, environmentId: env.id }}
          scope={{ projectId: r.projectId, environmentId: env.id }}
          title={`Deploy to ${r.envName}`}
          description={`${r.step?.label ?? ""} · ${r.meta[1]}`}
          confirmLabel="Deploy"
          typeToConfirm={env.class === "production" ? env.name : undefined}
          onDone={(result) => {
            const id = (result.data as { deploymentId?: string } | undefined)?.deploymentId;
            if (id) router.push(r.href(`deploys/${encodeURIComponent(id)}`));
          }}
        />
      )}
    </PageLayout>
  );
}
