import type { Service } from "@/lib/domain/types";
import { serviceConfigComparison } from "@/lib/view/service-config-comparison";
import type { ServiceNodeContext } from "./use-service-node";

export function ConfigScope({ ctx, service }: { ctx: Pick<ServiceNodeContext, "project" | "env" | "deployedSnapshot">; service: Service }) {
  const view = serviceConfigComparison(ctx.project.project.id, ctx.env, service, ctx.deployedSnapshot);
  const name = ctx.env?.name ?? "selected environment";
  let comparison: string;
  switch (view.kind) {
    case "compared": {
      const counts = [[view.added, "added"], [view.changed, "changed"], [view.removed, "removed"]] as const;
      const changes = counts.filter(([n]) => n > 0).map(([n, verb]) => `${n} ${verb}`).join(" · ");
      comparison = changes
        ? `${name} · revision ${view.number}: ${changes}.`
        : `${name} · matches revision ${view.number}.`;
      break;
    }
    case "new-service": comparison = `${name} · this service is not in recorded revision ${view.number}.`; break;
    case "no-revision": comparison = `${name} · no deployed revision recorded.`; break;
    case "unknown-environment": comparison = "No matching environment is selected."; break;
    case "unavailable": comparison = `${name} · recorded configuration is unavailable for comparison.`; break;
  }
  return <section aria-label="Configuration scope" className="space-y-2 rounded-card border border-line bg-bg2 px-4 py-3">
    <h3 className="text-sm font-semibold text-ink">Project draft</h3>
    <p className="text-xs text-ink-mute">Editing this manifest does not deploy it. Review changes before deploying to an environment.</p>
    <p className="border-t border-line pt-2 text-xs text-ink" role="status">{comparison}</p>
    <p className="text-xs text-ink-mute">Compares variable entries and secret references, not stored secret values or runtime health.</p>
  </section>;
}
