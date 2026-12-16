"use client";
/**
 * 35b Infrastructure plan. Reads the selected environment's real changeset
 * from the project payload; the Terraform and Drift tabs read their own real
 * routes. Only the infrastructure addresses (and, where the export cannot show
 * the draft, the Terraform preview) are example data, labelled where shown.
 * Read-only: nothing on this page writes.
 */
import Link from "next/link";
import { useMemo } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { FileText } from "lucide-react";
import { GimbalMark } from "@/components/marks/gimbal-mark";
import { PageLayout, TwoColumn } from "@/components/flow/page-layout";
import { DetailCard } from "@/components/flow/detail-card";
import { PageHeader } from "@/components/screens/page-header";
import { useSelectedEnv } from "@/components/screens/project-data";
import { useStubRead } from "@/components/screens/use-stub";
import { useShell } from "@/components/shell/shell-context";
import { useProjectHref } from "@/components/shell/use-project-href";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Chip } from "@/components/ui/chip";
import { EmptyState } from "@/components/ui/empty-state";
import { EstimateBlock } from "@/components/ui/estimate-block";
import { KeyValueList, KeyValueRow } from "@/components/ui/key-value";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { cx } from "@/lib/format";
import { plan as planStubs } from "@/lib/stubs/plan";
import { estimateDelta, money } from "@/lib/view/cost";
import {
  billedBy,
  gimbalPlanQuestion,
  parsePlanTab,
  planChecks,
  planGroups,
  planNodeRefs,
  regionLabel,
  type PlanTab,
} from "@/lib/view/plan-release-plan";
import { PlanSummary } from "./plan-summary";
import { TerraformTab } from "./terraform-tab";
import { DriftTab } from "./drift-tab";
import { QUIET_LINK } from "./plan-ui";

const TAB_OPTIONS: { value: PlanTab; label: string }[] = [
  { value: "summary", label: "Summary" },
  { value: "terraform", label: "Terraform" },
  { value: "drift", label: "Drift" },
];

const title = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);

export function PlanScreen() {
  const { data, env, refresh } = useSelectedEnv();
  const { boot } = useShell();
  const href = useProjectHref();
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const tab = parsePlanTab(params.get("tab"));

  const setTab = (next: PlanTab) => {
    const q = new URLSearchParams(params.toString());
    if (env) q.set("env", env.id);
    if (next === "summary") q.delete("tab");
    else q.set("tab", next);
    router.replace(`${pathname}?${q.toString()}`, { scroll: false });
  };

  const changeset = env ? data.changesets[env.id] : undefined;
  const connection = boot?.connections.find((c) => c.id === env?.connectionId);
  const provider = boot?.providers.find((p) => p.id === connection?.provider);
  const providerName = provider?.displayName ?? connection?.provider ?? "Unknown provider";
  const region = env ? regionLabel(env.region, provider) : undefined;

  const manifests = useMemo(() => ({ working: data.project.workingManifest }), [data.project.workingManifest]);
  const nodes = useMemo(() => (changeset ? planNodeRefs(changeset, manifests) : []), [changeset, manifests]);
  const addresses = useStubRead(planStubs.resourceAddresses, env?.id ?? "", { nodes });
  const groups = useMemo(
    () => (changeset ? planGroups(changeset, manifests, addresses.loading ? {} : (addresses.data ?? {})) : []),
    [changeset, manifests, addresses.data, addresses.loading]
  );
  const checks =
    changeset && env ? planChecks(changeset, env, { role: boot?.role ?? null, providerName, manifests }) : [];

  const back = { href: href("", { panel: "review" }), label: "Back to review" };

  if (!env)
    return (
      <PageLayout>
        <PageHeader back={back} title="Infrastructure plan" />
        <EmptyState
          title="No environment to plan for"
          body="This project has no environments yet. Create one, then come back to see what a deploy would change."
          action={
            <Link className={QUIET_LINK} href={href("settings")}>
              Open project settings
            </Link>
          }
        />
      </PageLayout>
    );

  const envName = title(env.name);
  const est = changeset ? estimateDelta(changeset) : undefined;
  const ask = gimbalPlanQuestion(envName, groups);
  const gimbalHref = href("", { panel: "gimbal", ask });
  const manifestHref = href("plan/manifest");

  const deltaText = est ? `${money(est.deltaUsd, { perMonth: true, sign: true })} est.` : undefined;

  return (
    <PageLayout className="pb-20 sm:pb-0">
      <PageHeader
        back={back}
        title="Infrastructure plan"
        status={
          est?.simulated ? (
            <Chip tone="neutral" title="This environment runs on the Sandbox: nothing is created in a real cloud and nothing is billed.">
              Simulated
            </Chip>
          ) : undefined
        }
        meta={[
          envName,
          providerName,
          region ? (
            <span key="region" className={cx(!region.known && "font-mono text-[13px]")}>
              {region.label}
            </span>
          ) : null,
          deltaText && est && est.deltaUsd !== 0 ? (
            <span key="delta" className={cx("font-semibold sm:hidden", est.deltaUsd > 0 ? "text-signal-text" : "text-ok")}>
              {deltaText}
            </span>
          ) : null,
        ]}
        actions={
          <Link href={manifestHref} className={cx(QUIET_LINK, "hidden sm:inline-flex")}>
            <FileText aria-hidden="true" className="h-4 w-4" strokeWidth={1.75} />
            Open manifest
          </Link>
        }
        className="!mb-6"
      />

      <div className="mb-8 w-full sm:w-[350px]">
        <SegmentedControl
          label="Plan view"
          appearance="tinted"
          block
          options={TAB_OPTIONS}
          value={tab}
          onChange={setTab}
        />
      </div>

      <TwoColumn
        asideWidth="md"
        asideLabel="Monthly estimate and deployment target"
        main={
          tab === "summary" ? (
            changeset ? (
              <PlanSummary
                envName={envName}
                groups={groups}
                checks={checks}
                addressesShown={!addresses.loading && Object.keys(addresses.data ?? {}).length > 0}
                addressStubId={planStubs.resourceAddresses.info.id}
                addressLabel={planStubs.resourceAddresses.info.label}
                backHref={back.href}
                manifestHref={(nodeId) => href("plan/manifest", { node: nodeId })}
              />
            ) : (
              <Callout
                tone="err"
                title={`The plan for ${envName} isn't available`}
                actions={
                  <Button size="sm" onClick={refresh}>
                    Try again
                  </Button>
                }
              >
                The project loaded without a changeset for this environment. Try again; if it persists, open the review panel
                to plan the deploy there.
              </Callout>
            )
          ) : tab === "terraform" ? (
            <TerraformTab env={env} pendingChanges={changeset?.items.length ?? 0} nodes={nodes} />
          ) : (
            <DriftTab env={env} driftHref={href("plan/drift")} />
          )
        }
        aside={
          <div className="flex flex-col gap-4">
            <DetailCard title="Monthly estimate" headingLevel="h2" divided={false} className="!p-5">
              {est ? (
                <EstimateBlock
                  current={money(est.currentUsd, { perMonth: true })}
                  after={money(est.afterUsd, { perMonth: true })}
                  change={money(est.deltaUsd, { perMonth: true, sign: true })}
                  changeTone={est.deltaUsd > 0 ? "increase" : est.deltaUsd < 0 ? "decrease" : "neutral"}
                  note={
                    <>
                      {est.simulated ? "Simulated: nothing is billed. " : ""}
                      All figures are estimates{est.basisLabel ? `. ${est.basisLabel}` : "."}
                    </>
                  }
                />
              ) : (
                <p className="text-[14px] text-ink-mute">No estimate without a plan for this environment.</p>
              )}
              <h2 className="mt-6 border-t border-line pt-5 text-[17px] font-semibold leading-6 text-ink sm:text-[18px]">
                Deployment target
              </h2>
              <KeyValueList className="mt-2" aria-label="Deployment target">
                <KeyValueRow label="Provider" value={providerName} />
                <KeyValueRow label="Region" value={region?.label ?? "—"} mono={region ? !region.known : false} />
                <KeyValueRow label="Account" value={connection?.label ?? "No connection"} />
                <KeyValueRow
                  label="Billed by"
                  value={billedBy({
                    providerId: connection?.provider ?? "",
                    providerName,
                    simulated: est?.simulated ?? false,
                  })}
                />
              </KeyValueList>
            </DetailCard>
            <Link href={gimbalHref} className={cx(QUIET_LINK, "hidden w-full font-semibold sm:inline-flex")}>
              <GimbalMark size={18} />
              Explain with Gimbal
            </Link>
          </div>
        }
      />

      {/* Phone: the header's actions move to a sticky bar. */}
      <div className="fixed inset-x-0 bottom-0 z-20 grid grid-cols-2 gap-3 border-t border-line bg-bg1 px-4 py-3 sm:hidden">
        <Link href={manifestHref} className={QUIET_LINK}>
          <FileText aria-hidden="true" className="h-4 w-4" strokeWidth={1.75} />
          Open manifest
        </Link>
        <Link href={gimbalHref} className={cx(QUIET_LINK, "font-semibold")}>
          <GimbalMark size={18} />
          Ask Gimbal
        </Link>
      </div>
    </PageLayout>
  );
}
