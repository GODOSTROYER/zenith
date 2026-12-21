"use client";
/**
 * "Apply to project": review the proposed manifest as a server plan (diff, cost, warnings), then
 * confirm. Creates a new project with a sandbox environment, or replaces an existing project's
 * working copy. Nothing is deployed. Runs `project.applyAnalysis`.
 */
import Link from "next/link";
import { useRef, useState } from "react";
import type { ActionPlan } from "@/lib/actions/core";
import type { Manifest } from "@/lib/domain/types";
import { executeAction, planAction } from "@/lib/client/api";
import { roleShortfall } from "@/lib/domain/roles";
import type { RoleName } from "@/components/platform/labels";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Select } from "@/components/ui/select";
import { classifySourceError, type SourceErrorView } from "./source-errors";

export interface ProjectOption { id: string; name: string; slug: string }
export interface ApplySource { owner: string; repo: string; commitSha: string; root: string }

type Target = "new" | "existing";
type Phase = "idle" | "planning" | "review" | "applying" | "done";

const newKey = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `apply-${Date.now()}-${Math.random().toString(36).slice(2)}`);

export function ApplyPlan({ manifest, source, projects, viewerRole }: { manifest: Manifest; source: ApplySource; projects: ProjectOption[]; viewerRole: RoleName }) {
  const [target, setTarget] = useState<Target>("new");
  const [name, setName] = useState(source.repo);
  const [projectId, setProjectId] = useState("");
  const [phase, setPhase] = useState<Phase>("idle");
  const [plan, setPlan] = useState<ActionPlan>();
  const [error, setError] = useState<SourceErrorView | { title: string; message: string }>();
  const [done, setDone] = useState<{ slug?: string; summary: string }>();
  const key = useRef(newKey());
  const inFlight = useRef(false);

  const roleGap = viewerRole === "none" ? "Workspace membership is required to apply a plan." : roleShortfall("editor", viewerRole, "Applying a plan");
  const nameOk = name.trim().length > 0 && name.trim().length <= 80;
  const choiceGap = target === "new" ? (nameOk ? undefined : "Enter a project name (up to 80 characters).") : projectId ? undefined : "Choose a project to replace.";
  const input = () => ({ ...(target === "existing" ? { projectId } : { name: name.trim() }), manifest, source });
  const scope = () => (target === "existing" ? { projectId } : undefined);
  const busy = phase === "planning" || phase === "applying";

  const reset = () => { setPhase("idle"); setPlan(undefined); setError(undefined); };
  const review = async () => {
    if (inFlight.current || roleGap || choiceGap) return;
    inFlight.current = true; setPhase("planning"); setError(undefined); setPlan(undefined);
    try {
      setPlan(await planAction("project.applyAnalysis", { input: input(), scope: scope() }));
      key.current = newKey();
      setPhase("review");
    } catch (failure) { setError(classifySourceError(failure, "apply")); setPhase("idle"); }
    finally { inFlight.current = false; }
  };
  const apply = async () => {
    if (inFlight.current || !plan || plan.blocked) return;
    inFlight.current = true; setPhase("applying"); setError(undefined);
    try {
      const result = await executeAction("project.applyAnalysis", { input: input(), scope: scope(), idempotencyKey: key.current });
      if (!result.ok) { setError({ title: "The plan was not applied", message: result.summary }); setPhase("review"); return; }
      const data = (result.data ?? {}) as { slug?: unknown };
      const chosen = projects.find((p) => p.id === projectId);
      setDone({ slug: typeof data.slug === "string" ? data.slug : chosen?.slug, summary: result.summary });
      setPhase("done");
    } catch (failure) { setError(classifySourceError(failure, "apply")); setPhase("review"); }
    finally { inFlight.current = false; }
  };

  if (phase === "done" && done) return <Callout tone="ok" title="Plan applied">
    <p>{done.summary}</p>
    <div className="mt-3 flex flex-wrap gap-2">
      {done.slug && <Link href={`/p/${done.slug}`} className="inline-flex h-9 items-center rounded-ctl bg-signal px-3.5 text-[13px] text-on-signal hover:bg-signal-strong">Open project</Link>}
      <Button variant="ghost" onClick={() => { reset(); setDone(undefined); key.current = newKey(); }}>Apply again</Button>
    </div>
  </Callout>;

  return <div className="space-y-4">
    <SegmentedControl<Target> label="Apply to" value={target} onChange={(v) => { setTarget(v); reset(); }} options={[
      { value: "new", label: "New project" },
      { value: "existing", label: "Existing project", disabled: projects.length === 0, disabledReason: "This workspace has no projects yet." },
    ]} />
    <div className="max-w-[440px]">
      {target === "new"
        ? <Field label="Project name" help="A sandbox environment is created with it."><Input value={name} onChange={(e) => { setName(e.target.value); reset(); }} maxLength={80} disabled={busy} /></Field>
        : <Field label="Project" help="Its working copy is replaced by this plan. Deployed environments are not touched.">
          <Select value={projectId} onChange={(e) => { setProjectId(e.target.value); reset(); }} placeholder="Choose a project" options={projects.map((p) => ({ value: p.id, label: p.name }))} disabled={busy} />
        </Field>}
    </div>

    {roleGap && <p className="text-[13px] text-ink-mute">{roleGap}</p>}

    {phase !== "review" && phase !== "applying" && <Button variant="primary" onClick={() => void review()} busy={phase === "planning"} disabled={Boolean(roleGap || choiceGap)} disabledReason={roleGap ?? choiceGap}>
      Review changes
    </Button>}

    {plan && (phase === "review" || phase === "applying") && <div className="space-y-3 rounded-card border border-line bg-bg1 p-4 text-[13px]">
      <p className="font-medium text-ink">{plan.summary}</p>
      {plan.blocked && <Callout tone="err" title="This plan cannot be applied">{plan.blocked}</Callout>}
      {plan.warnings.length > 0 && <Callout tone="warn" title="Before you apply"><ul className="list-disc space-y-1 pl-4">{plan.warnings.map((w) => <li key={w}>{w}</li>)}</ul></Callout>}
      {plan.details.length > 0 && <ul className="max-h-72 space-y-1 overflow-auto border-l border-line pl-4 text-ink-mute">{plan.details.map((d, i) => <li key={`${i}:${d}`}>{d}</li>)}</ul>}
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" onClick={() => void apply()} busy={phase === "applying"} disabled={Boolean(plan.blocked)} disabledReason={plan.blocked ? "Resolve the problem above first." : undefined}>
          {target === "new" ? "Create project" : "Replace working copy"}
        </Button>
        <Button variant="ghost" onClick={reset} disabled={phase === "applying"} disabledReason="Applying is in progress.">Cancel</Button>
      </div>
    </div>}

    {error && <Callout tone="err" title={error.title}>{error.message}</Callout>}
  </div>;
}
