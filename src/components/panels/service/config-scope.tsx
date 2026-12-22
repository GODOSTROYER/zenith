import { GitCompareArrows, GitCommitHorizontal } from "lucide-react";
import type { Service } from "@/lib/domain/types";
import { serviceConfigComparison } from "@/lib/view/service-config-comparison";
import { SettingsDisclosure } from "@/components/ui/settings-disclosure";
import type { ServiceNodeContext } from "./use-service-node";

export function ConfigScope({ ctx, service }: { ctx: Pick<ServiceNodeContext, "project" | "env" | "deployedSnapshot">; service: Service }) {
  const view = serviceConfigComparison(ctx.project.project.id, ctx.env, service, ctx.deployedSnapshot);
  const name = ctx.env?.name ?? "Environment";
  const status = view.kind === "new-service" ? "Service not in this revision"
    : view.kind === "no-revision" ? "No recorded revision"
    : view.kind === "unknown-environment" ? "No matching environment"
    : view.kind === "unavailable" ? "Comparison unavailable" : null;
  return <section aria-label="Configuration scope" className="overflow-hidden rounded-panel border border-line bg-bg2">
    <div className="flex items-center justify-between gap-4 px-4 pb-3 pt-4">
      <div className="flex min-w-0 items-center gap-2.5"><GitCompareArrows aria-hidden className="h-4 w-4 text-signal-text"/>
        <h3 className="text-[15px] font-semibold tracking-tight text-ink">Project draft</h3>
      </div>
      <span className="text-[12px] text-ink-mute">Manifest only</span>
    </div>
    <div className="px-4" role="status">
      <p className="flex flex-wrap items-center gap-1.5 text-xs text-ink-mute"><GitCommitHorizontal aria-hidden size={14}/>{name}{(view.kind === "compared" || view.kind === "new-service") && <> · revision {view.number}</>}</p>
      {view.kind === "compared" && (view.added + view.changed + view.removed > 0 ? <dl className="my-3 grid grid-cols-3 divide-x divide-line">
        {([[view.added,"Added"],[view.changed,"Changed"],[view.removed,"Removed"]] as const).map(([count,label])=><div key={label} className="flex flex-col-reverse items-start pl-3 first:pl-0"><dt className="mt-0.5 text-[11px] text-ink-mute">{label}</dt><dd className="tnum text-[22px] font-medium leading-none tracking-tight text-ink">{count}</dd></div>)}
      </dl> : <p className="my-2 text-sm text-ink">Matches this revision.</p>)}
      {status && <p className="my-2 text-sm text-ink">{status}</p>}
    </div>
    <div className="mx-4"><SettingsDisclosure title="What’s compared?"><p className="text-xs leading-relaxed text-ink-mute">This draft is compared with recorded variable entries and secret references, not stored secrets or live runtime health. Deploy separately to apply changes.</p></SettingsDisclosure></div>
  </section>;
}
