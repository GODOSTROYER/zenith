"use client";
/** Review a deterministic recommendation, then pick a cloud for an
 * environment through the shared plan-first dialogs:
 *  1. `placement.apply` stages a connected option in the working manifest,
 *     priced for the chosen environment's target (same engine as deploy.plan);
 *  2. `env.setTarget` records the cloud, region and management mode for that
 *     environment and re-prices it; its plan says what connection executes.
 * Options that cannot be staged (not connected yet, or VM-only prices) go
 * straight to step 2. Changing an input discards old results. */
import { useRef, useState } from "react";
import Link from "next/link";
import { PlacementComparison, candidateLabel } from "@/components/platform/placement-comparison";
import { ComputeRecommendationsPanel, type CloudChoice } from "@/components/platform/compute-recommendations-panel";
import { ManagementModeChoice } from "@/components/placement/management-mode-choice";
import { SignerUnavailableNote, isSignerUnavailable } from "@/components/placement/setup-help";
import { cloudName } from "@/components/placement/cloud-name";
import type { ComputeMinimum } from "@/components/placement/compute-request";
import { SimulatedChip } from "@/components/cost/cost-provenance";
import { ActionConfirm, ErrorNote } from "@/components/screens/action-confirm";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { executeAction } from "@/lib/client/api";
import { fmtUsd } from "@/lib/format";
import type { ManagementMode } from "@/lib/domain/types";
import type { PlacementRecommendation, RecommendedCandidate } from "@/lib/placement/recommend";

export interface PlacementEnvironment {
  id: string;
  name: string;
  class: "sandbox" | "staging" | "production";
  /** deploys run on Sandbox or LocalStack: figures are what it WOULD cost */
  simulated: boolean;
  managementMode?: ManagementMode;
  target?: { provider: string; region: string };
}
export interface PlacementProject { id: string; name: string; slug: string; minimum: ComputeMinimum; environments: PlacementEnvironment[] }

/** First non-production environment, else the first one. */
export const defaultTargetEnvironment = (envs: readonly PlacementEnvironment[]): string => (envs.find((e) => e.class !== "production") ?? envs[0])?.id ?? "";

/** The candidate's primary compute site: what env.setTarget records (mirrors `candidateSite` on the server). */
function siteOf(c: Pick<RecommendedCandidate, "assignments">): { provider: string; region: string } | undefined {
  const entries = Object.entries(c.assignments).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const site = (entries.find(([address]) => /^(container_service|scheduled_job|static_site)\//.test(address)) ?? entries[0])?.[1];
  return site ? { provider: site.provider, region: site.region } : undefined;
}

function choiceFor(c: RecommendedCandidate): CloudChoice | undefined {
  const site = siteOf(c);
  if (!site) return undefined;
  return {
    provider: site.provider, region: site.region, candidateId: c.id, catalogVersion: c.cost.catalogVersion, monthlyUsd: c.cost.monthlyUsd,
    label: `${cloudName(site.provider)} ${site.region}`,
    figureNote: `The comparison showed ${fmtUsd(c.cost.monthlyUsd)}/month for ${candidateLabel(c)} (catalog ${c.cost.catalogVersion}).`,
  };
}

type Step = { kind: "stage"; candidate: RecommendedCandidate; choice: CloudChoice } | { kind: "target"; choice: CloudChoice; staged: boolean };

export function PlacementPlanner({ workspaceId, projects }: { workspaceId: string; projects: PlacementProject[] }) {
  const [projectId, setProjectId] = useState(projects[0]?.id ?? "");
  const [environmentId, setEnvironmentId] = useState("");
  const [targetEnvironmentId, setTargetEnvironmentId] = useState(defaultTargetEnvironment(projects[0]?.environments ?? []));
  const [mode, setMode] = useState<ManagementMode>(projects[0]?.environments.find((e) => e.id === targetEnvironmentId)?.managementMode ?? "zenith_managed");
  const [includeUnconnected, setIncludeUnconnected] = useState(false);
  const [userRegion, setUserRegion] = useState("");
  const [recommendation, setRecommendation] = useState<PlacementRecommendation>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const [step, setStep] = useState<Step>();
  const [done, setDone] = useState<{ summary: string; envName: string }>();
  const sequence = useRef(0);
  const project = projects.find((p) => p.id === projectId);
  const targetEnv = project?.environments.find((e) => e.id === targetEnvironmentId);
  const compareEnv = project?.environments.find((e) => e.id === environmentId);
  const clear = () => { sequence.current++; setRecommendation(undefined); setStep(undefined); setError(undefined); setBusy(false); };
  const pickTarget = (id: string) => {
    setTargetEnvironmentId(id);
    const env = project?.environments.find((e) => e.id === id);
    if (env?.managementMode) setMode(env.managementMode);
  };
  const constraints = userRegion ? { userRegions: [userRegion] } : undefined;
  const request = async () => {
    const turn = ++sequence.current;
    setBusy(true); setError(undefined); setRecommendation(undefined); setDone(undefined);
    try {
      const result = await executeAction("placement.recommend", { input: { projectId, environmentId: environmentId || undefined, includeUnconnected, constraints }, scope: { projectId, environmentId: environmentId || undefined } });
      if (!result.ok) throw new Error(result.error ?? result.summary);
      if (sequence.current === turn) setRecommendation(result.data as PlacementRecommendation);
    } catch (failure) { if (sequence.current === turn) setError(failure); }
    finally { if (sequence.current === turn) setBusy(false); }
  };
  const use = (choice: CloudChoice, candidate?: RecommendedCandidate) => {
    setDone(undefined);
    // A connected single-region or cross-cloud option is staged first, so the
    // deploy plan prices the same topology the comparison priced.
    if (candidate && !candidate.requiresConnection && candidate.topology !== "multi_region") setStep({ kind: "stage", candidate, choice });
    else setStep({ kind: "target", choice, staged: false });
  };
  const candidates = recommendation ? [...(recommendation.result.chosen ? [recommendation.result.chosen] : []), ...recommendation.result.alternatives] : [];
  const simulated = !!targetEnv?.simulated;
  const cloudButton = (c: RecommendedCandidate) => {
    const choice = choiceFor(c);
    return <Button key={c.id} className="mr-2 mb-2" variant="primary" size="sm" aria-label={`Use this cloud: ${candidateLabel(c)}`}
      disabled={!choice || !targetEnv || c.topology === "multi_region"}
      disabledReason={!targetEnv ? "Choose the environment this cloud is for." : c.topology === "multi_region" ? "Multi-region application requires deployment wiring." : "This option has no placed components."}
      onClick={() => choice && use(choice, c)}>Use this cloud: {candidateLabel(c)}</Button>;
  };

  return <div className="mx-auto max-w-[1200px] space-y-6 p-4 sm:p-8">
    <div><h1 className="text-xl font-medium text-ink">Where should this run?</h1>
      <p className="mt-2 text-sm text-ink-mute">Compare your working manifest across clouds, then choose one for an environment. Every step shows its plan and cost before anything is saved.</p></div>
    {projects.length === 0 ? <Callout tone="info" title="No projects yet">Create a project to compare placement options.</Callout> : <div className="flex flex-wrap items-end gap-4">
      <label className="space-y-1 text-sm">Project<select className="block rounded border border-line bg-bg2 p-2" value={projectId} onChange={(e) => {
        clear(); setDone(undefined); setProjectId(e.target.value); setEnvironmentId("");
        const next = projects.find((p) => p.id === e.target.value);
        const id = defaultTargetEnvironment(next?.environments ?? []); setTargetEnvironmentId(id);
        setMode(next?.environments.find((x) => x.id === id)?.managementMode ?? "zenith_managed");
      }}>
        {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select></label>
      <label className="space-y-1 text-sm">User region<select className="block rounded border border-line bg-bg2 p-2" value={userRegion} onChange={(e) => { clear(); setUserRegion(e.target.value); }}>
        <option value="">Use manifest user regions</option>{["india", "singapore", "us-east", "us-west", "europe", "japan", "australia", "brazil"].map((r) => <option key={r} value={r}>{r}</option>)}
      </select></label>
      <label className="space-y-1 text-sm">Compare with the limits of<select aria-label="Environment" className="block rounded border border-line bg-bg2 p-2" value={environmentId} onChange={(e) => { clear(); setEnvironmentId(e.target.value); }}>
        <option value="">Working copy without an environment</option>{project?.environments.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
      </select></label>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={includeUnconnected} onChange={(e) => { clear(); setIncludeUnconnected(e.target.checked); }} />Also explore unconnected clouds</label>
      <Button variant="primary" busy={busy} disabled={!projectId || busy} disabledReason={busy ? "Placement is being computed." : "Choose a project."} onClick={() => void request()}>Compare placement</Button>
    </div>}
    {compareEnv && <p className="text-[13px] text-ink-mute">Options are checked against {compareEnv.name}&apos;s budget and policies. Choose &quot;Working copy without an environment&quot; to see every option.</p>}
    {error ? (isSignerUnavailable(error) ? <SignerUnavailableNote /> : <ErrorNote error={error} />) : null}

    {project && <section aria-label="Environment to use the cloud for" className="space-y-3 rounded-card border border-line p-4">
      <h2 className="font-medium">Use a cloud for</h2>
      {project.environments.length === 0 ? <Callout tone="info" title="No environments yet">Create an environment for {project.name} before choosing its cloud.</Callout> : <>
        <label className="block space-y-1 text-sm">Environment<select aria-label="Target environment" className="block rounded border border-line bg-bg2 p-2" value={targetEnvironmentId} onChange={(e) => { setStep(undefined); setDone(undefined); pickTarget(e.target.value); }}>
          {project.environments.map((e) => <option key={e.id} value={e.id}>{e.name}{e.class === "production" ? " (production)" : ""}</option>)}
        </select></label>
        {targetEnv && <p className="flex flex-wrap items-center gap-2 text-[13px] text-ink-mute">
          {targetEnv.target ? <>Currently targets {cloudName(targetEnv.target.provider)} {targetEnv.target.region}.</> : <>No cloud chosen yet.</>}
          {targetEnv.simulated && <>{" "}Deploys run as a simulated rehearsal until a real connection is set up, so figures below are what it would cost. <SimulatedChip /></>}
        </p>}
        <ManagementModeChoice value={mode} onChange={setMode} />
      </>}
    </section>}

    <PlacementComparison result={recommendation?.result} feasibility={recommendation?.feasibility} loading={busy} simulated={simulated} />
    {recommendation && <>
      <section aria-label="Placement explanation"><h2 className="mb-2 font-medium">Why this placement</h2><pre className="whitespace-pre-wrap break-words text-sm text-ink-mute">{recommendation.explanation}</pre></section>
      {candidates.length > 0 && <section className="space-y-2" aria-label="Apply placement"><h2 className="font-medium">Choose a connected option</h2>
        <p className="text-sm text-ink-mute">Stages the option in the working manifest, then points {targetEnv?.name ?? "the environment"} at that cloud. You review each step&apos;s plan and cost first.</p>
        <div>{candidates.map(cloudButton)}</div>
      </section>}
      {recommendation.unconnectedCandidates.length > 0 && <section aria-label="Unconnected discovery" className="space-y-2"><h2 className="font-medium">Explore after connecting</h2><p className="text-sm text-ink-mute">These options need a verified connection before the manifest can be staged. You can still choose one as {targetEnv?.name ?? "the environment"}&apos;s target: it is priced there and keeps deploying through its current connection until you connect.</p>
        {recommendation.unconnectedCandidates.map((c) => <Callout key={c.id} tone="warn" title={candidateLabel(c)}>
          <p className="flex flex-wrap items-center gap-2">Estimate {fmtUsd(c.cost.monthlyUsd)}/month (catalog {c.cost.catalogVersion}{c.cost.computedAt ? `, prices as of ${c.cost.computedAt.slice(0, 10)}` : ""}). {simulated && <SimulatedChip />} Connect and verify {c.missingProviders.join(", ")} to stage it.</p>
          <div className="mt-2">{cloudButton(c)}</div>
        </Callout>)}
      </section>}
    </>}

    {project && <ComputeRecommendationsPanel workspaceId={workspaceId} minimum={project.minimum}
      environment={targetEnv ? { id: targetEnv.id, name: targetEnv.name, simulated: targetEnv.simulated } : undefined}
      onUse={(choice) => use(choice)} />}

    {done && <Callout tone="ok" title={done.summary}>
      <p>The deploy plan for {done.envName} is now priced for this cloud. <Link className="underline" href={`/p/${encodeURIComponent(project?.slug ?? "")}/deploys`}>Review the deploy plan</Link></p>
    </Callout>}

    {recommendation && step?.kind === "stage" && targetEnv && <ActionConfirm open onClose={() => setStep(undefined)} actionId="placement.apply"
      title={`Stage ${candidateLabel(step.candidate)} in the working manifest`} confirmLabel="Stage placement"
      description={<>Step 1 of 2. Next you confirm {step.choice.label} as {targetEnv.name}&apos;s cloud. {step.choice.figureNote}</>}
      input={{ projectId, environmentId: environmentId || undefined, includeUnconnected, constraints, candidateId: step.candidate.id, expectedHash: recommendation.manifestHash, expectedSeed: recommendation.result.deterministicSeed, targetEnvironmentId: targetEnv.id }}
      scope={{ projectId, environmentId: environmentId || undefined }}
      onDone={(result) => { if (result.ok) { const choice = step.choice; clear(); setStep({ kind: "target", choice, staged: true }); } }} />}

    {step?.kind === "target" && targetEnv && <ActionConfirm open onClose={() => setStep(undefined)} actionId="env.setTarget"
      title={`Use ${step.choice.label} for ${targetEnv.name}`} confirmLabel="Use this cloud"
      description={<>{step.staged ? "Step 2 of 2. The placement is staged. " : ""}{step.choice.figureNote} Nothing running is moved or deleted.</>}
      input={{ environmentId: targetEnv.id, provider: step.choice.provider, region: step.choice.region,
        ...(step.choice.candidateId ? { candidateId: step.choice.candidateId } : {}),
        ...(step.choice.catalogVersion ? { catalogVersion: step.choice.catalogVersion } : {}),
        ...(step.choice.monthlyUsd !== undefined ? { monthlyUsd: step.choice.monthlyUsd } : {}),
        managementMode: mode }}
      scope={{ projectId, environmentId: targetEnv.id }}
      onDone={(result) => { setStep(undefined); if (result.ok) setDone({ summary: result.summary, envName: targetEnv.name }); }} />}
  </div>;
}
