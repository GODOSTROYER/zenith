"use client";
import Link from "next/link";
import { useEffect } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { PageLayout } from "@/components/flow/page-layout";
import { PageHeader } from "@/components/screens/page-header";
import { SimulatedChip } from "@/components/screens/badges";
import { useSelectedEnv } from "@/components/screens/project-data";
import { useProjectHref } from "@/components/shell/use-project-href";
import { Callout } from "@/components/ui/callout";
import { useEnvironmentDrift } from "@/lib/client/plan-release-drift";
import type { Environment } from "@/lib/domain/types";
import { driftFieldLabel, driftState, findRestoreTarget, restoreSentence, type RestoreTarget } from "@/lib/view/plan-release-drift";
import { envDisplayName } from "@/lib/view/plan-release-manifest";
import { LinkButton } from "../../../draft/readiness/_shared/link-button";
import { ReferenceIcon } from "../../../draft/readiness/_shared/reference-icon";
import { DriftStateNotice } from "../drift-states";

function Comparison({target, revision, simulated}: { target: RestoreTarget; revision: number; simulated: boolean }) {
  return <section aria-label="Setting comparison" className="rounded-card border border-line bg-bg2 px-5 py-4 sm:p-6">
    <div className="flex items-center justify-between gap-3 border-b border-line pb-3">
      <h2 className="flex min-w-0 items-center gap-2.5 text-[17px] font-semibold"><ReferenceIcon name="terminal" />{target.item.nodeName}</h2>
      <span className="shrink-0 font-mono text-[12px] text-ink-mute">Revision {revision}</span>
    </div>
    {target.fields.map(f => <div key={f.field} className="border-b border-line py-3">
      <h3 className="text-[14px] font-normal text-ink-mute">Change to {driftFieldLabel(f.field)}</h3>
      <p className="mt-2 flex flex-wrap items-center gap-3 font-mono text-[19px] font-semibold [overflow-wrap:anywhere]">
        <span><span className="sr-only">Running now: </span>{f.observed}</span><ReferenceIcon name="drift-arrow" className="text-ink-mute" />
        <span className="text-signal-text"><span className="sr-only">Saved in Zenith: </span>{f.expected}</span>
      </p>
    </div>)}
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line py-3 text-[14px]">
      <span className="text-ink-mute">Restoration cost</span>
      <span className="font-medium">Not estimated</span>
    </div>
    <details className="group pt-3"><summary className="flex cursor-pointer list-none items-center gap-2 text-[14px] font-semibold [&::-webkit-details-marker]:hidden"><ReferenceIcon name="disclosure" className="transition-transform group-open:rotate-180" />Configuration details</summary>
      <p className="mt-2 text-[13px] text-ink-mute">{target.item.detail} {simulated && <SimulatedChip />}</p>
    </details>
  </section>;
}

/** Review a real observation only; this provider has no priced, field-level restore plan. */
export function RestoreScreen() {
  const {env} = useSelectedEnv();
  return <ScopedRestoreScreen key={env?.id ?? "none"} env={env} />;
}

function ScopedRestoreScreen({ env }: { env: Environment | undefined }) {
  const href = useProjectHref();
  const query = useSearchParams();
  const router = useRouter();
  const back = href("plan/drift");
  const fetch = useEnvironmentDrift(env?.id, Boolean(env?.deployedRevisionId));
  const state = driftState({deployed:Boolean(env?.deployedRevisionId), data:fetch.data, error:fetch.error});
  const name = env ? envDisplayName(env.name) : "This environment";
  const stale = (state.kind === "drift" || state.kind === "clear") && state.drift.revision.id !== env?.deployedRevisionId;
  const target = state.kind === "drift" && !stale ? findRestoreTarget(state.drift, query.get("node"), query.get("field")) : null;
  useEffect(() => {
    const close = (event: KeyboardEvent) => { if (event.key === "Escape" && !event.defaultPrevented) router.push(back); };
    document.addEventListener("keydown", close);
    return () => document.removeEventListener("keydown", close);
  }, [back,router]);
  return <PageLayout width="narrow">
    <PageHeader title="Compare running and saved values" back={{href:back,label:"Drift"}} meta={target ? restoreSentence(target) : "Review the running setting against the saved revision."}
      secondaryActions={<span className="text-[13px] text-ink-mute">{name}</span>} className="mb-6 sm:mb-6" />
    {state.kind !== "clear" && state.kind !== "drift" ? <DriftStateNotice state={state} envName={name} draftHref={href("draft")} onRetry={fetch.refresh} retrying={fetch.loading} /> :
      stale ? <Callout tone="info" title="The deployed revision changed"><p>Check the selected environment again. Values from the previous revision are not used in this review.</p><button type="button" className="mt-2 font-semibold text-signal-text hover:underline" onClick={fetch.refresh}>Check again</button></Callout> :
      !target || !env ? <Callout tone="info" title="No matching difference"><p>This setting isn’t currently listed as drifted. <Link className="font-semibold text-signal-text hover:underline" href={back}>View current differences</Link>.</p></Callout> : <>
        <Comparison target={target} revision={state.drift.revision.number} simulated={state.drift.simulated} />
        <p className="mt-4 text-[14px] text-ink-mute">Field-level restoration is not enabled. Review the affected resources and existing deployment approval before any future repair. This comparison does not change your draft or running resources.</p>
        <div className="mt-5 flex justify-end"><LinkButton href={back} className="min-w-28">Back to drift</LinkButton></div>
      </>}
  </PageLayout>;
}
