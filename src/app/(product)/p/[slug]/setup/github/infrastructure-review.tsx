"use client";
import { useId, type ReactNode } from "react";
import { ArrowRight, Box, ChevronRight, Database, GitFork, Layers3, SlidersHorizontal, Waypoints, type LucideIcon } from "lucide-react";
import type { GithubInspection } from "@/lib/client/setup-github";
import { importRuntimeModel } from "@/lib/view/import-runtime";
import { ImportRuntimePanel } from "./import-runtime-panel";
import { configurationSummary, unknownImportConfiguration } from "@/lib/view/import-configuration";
import { ImportEnvironmentPanel } from "./import-environment-panel";
import { importChecks, importChecksSummary } from "@/lib/view/import-checks";
import { ImportChecksPanel } from "./import-checks-panel";

const count = (n: number, noun: string) => n + " " + noun + (n === 1 ? "" : "s");

function Disclosure({ title, icon: Icon, note, group, children }: {
  title: string; icon: LucideIcon; note?: string; group: string; children: ReactNode;
}) {
  return <details name={group} className="group border-t border-line">
    <summary aria-label={note ? title + ", " + note : title} className="grid min-h-12 cursor-pointer list-none grid-cols-[18px_minmax(0,1fr)_auto_12px] items-center gap-2.5 rounded-sm py-2 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus [&::-webkit-details-marker]:hidden">
      <Icon aria-hidden="true" size={16} strokeWidth={1.6} className="text-ink-mute" />
      <span className="font-medium text-ink">{title}</span>
      <span className="text-right text-xs text-ink-mute">{note}</span>
      <ChevronRight aria-hidden="true" size={13} className="text-ink-mute motion-safe:transition-transform group-open:rotate-90" />
    </summary>
    <div className="pb-4 pl-[28px] text-[13px] leading-5">{children}</div>
  </details>;
}

function Signal({ icon: Icon, label, value, caption, connect = false, evidence = false }: {
  icon: LucideIcon; label: string; value: string; caption: string; connect?: boolean; evidence?: boolean;
}) {
  return <div className={evidence ? "relative min-w-0 border-l border-dashed border-line pl-3 sm:pl-4" : "relative min-w-0"}>
    <dt className="flex items-start gap-1.5 text-xs font-medium leading-tight text-ink-mute">
      <Icon size={14} strokeWidth={1.7} aria-hidden="true" className="shrink-0" />{label}
      {connect && <ArrowRight size={12} aria-hidden="true" className="absolute -right-3 top-7 text-ink-mute" />}
    </dt>
    <dd className="mt-2 text-sm font-semibold leading-snug text-ink [overflow-wrap:anywhere]">{value}</dd>
    <dd className="mt-1 text-xs leading-snug text-ink-mute [overflow-wrap:anywhere]">{caption}</dd>
  </div>;
}

/** The renderer only projects labels from the inspected revision and the service draft. */
export function InfrastructureReview({ result, branch, root, identity, onRetry, variablesHref, serviceHref, stageable = false, portControl, draftPortLabel, effectiveDraftPort }: {
  result: GithubInspection; branch?: string; root?: string; identity?: string; onRetry?: () => void; variablesHref?: string; serviceHref?: string; stageable?: boolean; buildDetail: string;
  portControl?: ReactNode; draftPortLabel?: string; effectiveDraftPort?: number;
}) {
  const group = useId();
  const plan = result.plan;
  if (!plan) return <p className="py-3 text-sm text-ink-mute">No infrastructure recommendation was returned for this commit. Only the build files were checked.</p>;
  if (plan.needsAppChoice) return null;
  // Only the scoped server response can prove something is staged. Older or
  // unavailable responses degrade to not-checked, never "missing".
  const projection = result.importConfiguration ?? unknownImportConfiguration(plan.envVars, root);
  const runtime = importRuntimeModel(result, root);
  const stores = [...new Set(runtime.dependencies.map(d => d.label))];
  const selected = runtime.target.proof === "selected";
  const runtimeSummary = [selected ? "1 web service" : undefined, count(stores.length,"data type"), draftPortLabel].filter(Boolean).join(" · ");
  const checks = importChecks(result, root);
  return <section aria-label="Infrastructure recommendation" className="text-ink">
    <h3 className="sr-only">Infrastructure recommendation</h3>
    <dl aria-label="Import scope and detected dependencies" className="mb-2 grid grid-cols-[minmax(0,1fr)_minmax(0,0.9fr)_minmax(0,1.15fr)] items-start gap-3 rounded-xl bg-inset px-3.5 py-4 sm:gap-5 sm:px-5">
      <Signal connect icon={GitFork} label="Source" value={result.owner + "/" + result.repo} caption={branch ?? "Branch not identified"} />
      <Signal icon={Box} label={selected && identity && runtime.draftState === "existing" ? "Draft service" : selected && identity && stageable && runtime.draftState === "new" ? "Service to stage" : "Draft scope"} value={selected ? "Web service" : "Web service only"} caption={selected ? runtime.target.label : "Target not confirmed"} />
      <Signal evidence icon={Database} label="Detected dependencies"
        value={stores.length > 2 ? count(stores.length,"dependency type") : stores.join(" · ") || "None detected"}
        caption={stores.length ? "Not provisioned by import" : "Static inspection only"} />
    </dl>
    <p aria-label="Build evidence" className="mb-4 flex flex-wrap items-baseline gap-x-1 text-xs leading-5 text-ink-mute [overflow-wrap:anywhere]">
      <span>Evidence:</span> <code>{runtime.dockerfile ?? "Build file unconfirmed"}</code>
      <span aria-hidden="true">·</span> <span>{runtime.revision ? <>Commit <code>{runtime.revision.slice(0,12)}</code></> : "Revision not pinned"}</span>
    </p>
    <Disclosure title="Runtime & dependencies" icon={Layers3} note={runtimeSummary} group={group}>
      <ImportRuntimePanel model={runtime} stageable={stageable} effectiveDraftPort={effectiveDraftPort} portControl={portControl} serviceHref={serviceHref}/>
    </Disclosure>
    <Disclosure title="Environment variables" icon={SlidersHorizontal} note={configurationSummary(projection)} group={group}>
      <ImportEnvironmentPanel projection={projection} variablesHref={variablesHref} onRetry={onRetry} />
    </Disclosure>
    <Disclosure title="Before deployment" icon={Waypoints} note={importChecksSummary(checks.rows,checks.draftState)} group={group}>
      <ImportChecksPanel rows={checks.rows} draftState={checks.draftState} scope={checks.scope} stageable={stageable}
        hasFullPlan={!!plan.proposal} serviceHref={checks.draftState === "existing" ? serviceHref : undefined} retry={onRetry} />
    </Disclosure>
  </section>;
}
