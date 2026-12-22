"use client";
import { useEffect, useId, useState, type ReactNode } from "react";
import { ArrowRight, Box, ChevronRight, Database, GitFork, Layers3, SlidersHorizontal, Waypoints, type LucideIcon } from "lucide-react";
import type { GithubInspection } from "@/lib/client/setup-github";
import type { AnyManifest } from "@/lib/domain/types";
import { confidenceLabel, datastoreLabel, serviceKindLabel, toolLabel } from "@/components/sources/analysis-labels";
import { draftImportServiceId, importConfiguration } from "@/lib/view/import-configuration";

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

function Decision({ title, children }: { title: string; children: ReactNode }) {
  return <li className="grid gap-1 py-1.5 sm:grid-cols-[105px_minmax(0,1fr)] sm:gap-2">
    <span className="font-medium text-ink">{title}</span><span className="text-ink-mute">{children}</span>
  </li>;
}

/** The renderer only projects labels from the inspected revision and the service draft. */
export function InfrastructureReview({ result, branch, root, identity, manifest, buildDetail, portControl, draftPortLabel }: {
  result: GithubInspection; branch?: string; root?: string; identity?: string; manifest?: AnyManifest; buildDetail: string;
  portControl?: ReactNode; draftPortLabel?: string;
}) {
  const group = useId();
  const [draft, setDraft] = useState<{ identity: string; id: string }>();
  useEffect(() => {
    if (!identity) return;
    let current = true;
    draftImportServiceId(identity).then(id => { if (current) setDraft({ identity, id }); }).catch(() => { /* No usable draft identity: keep the unknown state. */ });
    return () => { current = false; };
  }, [identity]);
  const plan = result.plan;
  if (!plan) return <p className="py-3 text-sm text-ink-mute">No infrastructure recommendation was returned for this commit. Only the build files were checked.</p>;
  if (plan.needsAppChoice) return null;
  const variables = importConfiguration(plan.envVars, root, identity ? manifest : undefined, identity && draft?.identity === identity ? draft.id : undefined);
  const missing = variables.filter(v => v.status === "Not in service draft");
  const stores = [...new Set(plan.datastores.map(d => datastoreLabel(d.kind)))];
  const tools = [...new Set(plan.migrations.map(m => toolLabel(m.tool)))];
  const unknowns = new Set([...plan.unknowns, ...result.unknowns]).size;
  const summary = [unknowns ? count(unknowns,"unknown") : "", plan.risks.length ? count(plan.risks.length,"risk flag") : "", plan.proposal?.unresolved.length ? count(plan.proposal.unresolved.length,"plan decision") : ""].filter(Boolean).join(" · ");
  const healthUnknown = plan.services.some(s => s.kind === "web" && !s.healthPath);
  const portUnknown = plan.services.some(s => s.kind === "web" && !s.port);
  return <section aria-label="Infrastructure recommendation" className="text-ink">
    <h3 className="sr-only">Infrastructure recommendation</h3>
    <dl aria-label="Import scope and detected dependencies" className="mb-2 grid grid-cols-[minmax(0,1fr)_minmax(0,0.9fr)_minmax(0,1.15fr)] items-start gap-3 rounded-xl bg-inset px-3.5 py-4 sm:gap-5 sm:px-5">
      <Signal connect icon={GitFork} label="Source" value={result.owner + "/" + result.repo} caption={branch ?? "Branch not identified"} />
      <Signal icon={Box} label={identity && root !== undefined ? "Service to stage" : "Supported draft scope"} value="Web service" caption="One service per import" />
      <Signal evidence icon={Database} label="Detected dependencies"
        value={stores.length > 2 ? `${stores.length} dependencies` : stores.join(" · ") || "None detected"}
        caption={stores.length ? "Not provisioned" : "Static inspection only"} />
    </dl>
    <p className="mb-4 text-xs leading-5 text-ink-mute [overflow-wrap:anywhere]">{plan.root === undefined ? "Repository-wide" : plan.root === "" ? "Root app" : `App folder: ${plan.root}`} <span aria-hidden="true">·</span> Commit <code>{result.commitSha.slice(0,12)}</code></p>
    <Disclosure title="Runtime & dependencies" icon={Layers3} note={draftPortLabel ?? (stores.length ? count(stores.length,"data source") : undefined)} group={group}>
      <p className="mb-2 text-ink-mute">{buildDetail}</p>
      {plan.services.map(s => <div key={s.root+":"+s.name} className="mb-2">
        <span className="font-medium">{s.name}</span> <span className="text-ink-mute">· {serviceKindLabel(s.kind)} · {confidenceLabel(s.confidence)}</span>
        {s.kind === "web" && <p className="text-ink-mute">{s.port ? `Detected port ${s.port}` : "Port unconfirmed"} · {s.healthPath ? "Health endpoint detected; verify in draft." : "Health endpoint unconfirmed."}</p>}
      </div>)}
      <p className="text-ink-mute">{plan.datastores.length ? plan.datastores.map(d => datastoreLabel(d.kind)+(d.supportedInV1 ? "" : " (keep external)")).filter((v,i,a)=>a.indexOf(v)===i).join(", ") : "No datastore detected; check whether the app stores data."}</p>
      {portControl && <div className="mt-3 border-t border-line pt-3">{portControl}</div>}
      <p className="mt-3 text-xs text-ink-mute">Deploy is a separate action. No database is provisioned and nothing deploys on import or push.</p>
    </Disclosure>
    <Disclosure title="Configuration" icon={SlidersHorizontal} note={missing.length ? count(missing.length,"missing variable") : count(variables.length,"detected name")} group={group}>
      {variables.length ? <ul className="mb-3 space-y-1.5">{variables.map(v=><li key={v.name} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
        <span className="min-w-0"><code className="[overflow-wrap:anywhere]">{v.name}</code><span className="ml-2 text-xs text-ink-mute">{v.classification === "secret" ? "Secret" : "Config"}</span></span>
        <span className={v.status === "Not in service draft" || v.status === "Use a secret reference" || v.status === "Empty draft value" ? "text-xs text-warn" : "text-xs text-ink-mute"}>{v.status}</span>
      </li>)}</ul> : <p className="mb-2">No variable names detected; check the app configuration.</p>}
      <p className="text-xs text-ink-mute">Source names only, not proven requirements. Live values, secret availability and environment overrides are not checked.</p>
      {tools.length > 0 && <p className="mt-2 text-xs text-ink-mute">Migrations: {tools.join(", ")}. None run on import.</p>}
    </Disclosure>
    <Disclosure title="Open decisions" icon={Waypoints} note={summary || "Review scope"} group={group}>
      <ul className="divide-y divide-line">
        {healthUnknown && <Decision title="Health check">Choose a health endpoint for the web service.</Decision>}
        {portUnknown && <Decision title="Listening port">Confirm the port the web service listens on.</Decision>}
        {stores.length > 0 && <Decision title="Data services">Choose where they run and stage the connections.</Decision>}
        {(unknowns > 0 || plan.risks.length > 0 || (plan.proposal?.unresolved.length ?? 0)>0) && <Decision title="Source review">{summary}. Confirm the app’s runtime requirements.</Decision>}
      </ul>
      <p className="mt-2 text-xs text-ink-mute">{plan.proposal ? "A manifest was proposed." : "No manifest proposed."} Static analysis does not check credentials, AWS capacity or deployment health. Optional Gimbal analysis is separate and does not configure credentials.</p>
    </Disclosure>
  </section>;
}
