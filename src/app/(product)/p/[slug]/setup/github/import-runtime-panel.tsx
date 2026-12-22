import Link from "next/link";
import { ArrowUpRight, Database } from "lucide-react";
import type { ReactNode } from "react";
import type { ImportRuntimeModel } from "@/lib/view/import-runtime";

function Fact({ title, children, announce = false }: { title: string; children: ReactNode; announce?: boolean }) {
  return <div className="min-w-0">
    <dt className="text-xs leading-tight text-ink-mute">{title}</dt>
    <dd className="mt-1 text-[13px] font-medium leading-snug text-ink [overflow-wrap:anywhere]" aria-live={announce ? "polite" : undefined} aria-atomic={announce || undefined}>
      {announce && <span className="sr-only">{title}: </span>}{children}
    </dd>
  </div>;
}

function dependencyState(state: ImportRuntimeModel["dependencies"][number]["state"]) {
  if (state === "Binding staged") return "Binding staged · not verified";
  if (state === "External") return "External · not provisioned";
  return "Not provisioned";
}

/** Compare a single supported import with detected evidence. Never perform a real check in an evidence panel. */
export function ImportRuntimePanel({ model, stageable, portControl, effectiveDraftPort, serviceHref }: {
  model: ImportRuntimeModel; stageable: boolean; portControl?: ReactNode; effectiveDraftPort?: number; serviceHref?: string;
}) {
  const { target, otherServices, dependencies, draftState } = model;
  const selected = target.proof === "selected";
  const staged = selected && draftState === "existing";
  const willStage = selected && stageable && draftState === "new";
  const targetNote = staged ? "Already in draft" : willStage ? "Will be staged" : selected ? "Selected build target" : target.proof === "ambiguous" ? "Choose one web service" : target.proof === "unsupported" ? "Not imported" : "Target not confirmed";
  const detectedPort = model.detectedPort === undefined ? "Not detected" : String(model.detectedPort);
  const knownPort = effectiveDraftPort ?? (staged ? model.draftPort : undefined);
  const draftPort = knownPort === undefined ? staged ? "Not set" : "Not checked" : String(knownPort);
  const detectedHealth = model.detectedHealth ?? (model.detectedHealthSeen ? "Custom path detected" : selected ? "No endpoint detected" : "Not checked");
  const draftHealth = !selected || draftState === "unknown" ? "Not checked" : model.draftHealth ?? (model.draftHealthSet ? "Custom path set" : "Not set");
  const aliases = target.detectedProcess ? "Detected process: " + target.detectedProcess : undefined;
  const mixedRoots = new Set(dependencies.map(d=>d.rootLabel)).size > 1;
  const canEdit = staged && serviceHref?.startsWith("/") && !serviceHref.startsWith("//");
  return <div className="min-w-0 space-y-3 border-l-2 border-line-strong pl-3.5">
    <div>
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1">
        <h4 className="min-w-0 break-words text-sm font-semibold text-ink">{target.label}</h4>
        <span className="text-xs font-medium text-ink-mute">{targetNote}</span>
      </div>
      <p className="mt-0.5 text-xs leading-snug text-ink-mute [overflow-wrap:anywhere]">{[target.scope, aliases, target.confidence ? target.confidence + " (static)" : undefined].filter(Boolean).join(" · ")}</p>
    </div>
    <div>
      <dl aria-label="Detected and draft settings" className="grid grid-cols-2 gap-x-3 gap-y-2.5 rounded-ctl bg-inset px-3 py-2.5 lg:grid-cols-4">
        <Fact title="Detected port">{selected ? detectedPort : "Not checked"}</Fact>
        <Fact title="Draft port" announce>{draftPort}</Fact>
        <Fact title="Detected health">{detectedHealth}</Fact>
        <Fact title="Draft health">{draftHealth}</Fact>
      </dl>
      {portControl}
      {canEdit && <Link href={serviceHref!} className="inline-flex min-h-8 items-center gap-1 rounded-sm text-xs font-medium text-ink underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus">Edit service settings<ArrowUpRight size={12} aria-hidden="true"/></Link>}
    </div>
    {otherServices.length > 0 && <div>
      <h5 className="text-xs font-medium text-ink-mute">Other detected services</h5>
      <ul aria-label="Other detected services" className="mt-1 space-y-1">{otherServices.map(s=><li key={s.key} className="flex min-w-0 flex-wrap items-baseline gap-x-2">
        <span className="min-w-0 break-words font-medium text-ink">{s.label}</span><span className="text-xs text-ink-mute">{s.kind} · {s.rootLabel} · Not imported</span>
      </li>)}</ul>
    </div>}
    {model.otherAppServiceCount > 0 && <p className="text-xs text-ink-mute">{model.otherAppServiceCount} {model.otherAppServiceCount===1 ? "service" : "services"} in other apps · Not imported</p>}
    <div>
      <h5 className="text-xs font-medium text-ink-mute">Detected dependencies</h5>
      {dependencies.length ? <ul aria-label="Detected dependencies" className="mt-1 grid grid-cols-1 gap-x-4 gap-y-1.5 sm:grid-cols-2">
        {dependencies.map(d=><li key={d.key} className="min-w-0">
          <span className="inline-flex items-baseline gap-1.5 font-medium text-ink"><Database size={12} className="shrink-0 self-center text-ink-mute" aria-hidden="true"/>{d.label}</span>
          <span className="block text-xs leading-snug text-ink-mute [overflow-wrap:anywhere]">{dependencyState(d.state)}{mixedRoots ? ` · ${d.rootLabel}` : ""}</span>
        </li>)}
      </ul> : <p className="mt-1 text-[13px] text-ink">None detected in this app.</p>}
    </div>
    <details className="text-xs text-ink-mute">
      <summary className="w-fit cursor-pointer rounded-sm py-1 font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus">Inspection limits{model.migrationTools.length ? " & migrations" : ""}</summary>
      <p className="mt-1 leading-relaxed">Static inspection. No build, port or health probe was run.</p>
      {model.contextLabel && <p className="mt-1 leading-relaxed">Build context: {model.contextLabel}</p>}
      {model.migrationTools.length > 0 && <p className="mt-1 leading-relaxed">{model.migrationTools.join(", ")} detected. Import does not run migrations.</p>}
    </details>
  </div>;
}
