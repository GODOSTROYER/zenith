/** Render stored investigations; no probes or remediation run when this page is opened. */
import { InvestigationView } from "@/components/platform/investigation-view";
import { Callout } from "@/components/ui/callout";
import { loadInvestigations } from "../../../_lib/loaders";
import { PageState } from "../../../_components/page-state";
import { PlatformPage } from "../../../_components/platform-page";
export const dynamic = "force-dynamic";
export default async function InvestigationsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const result = await loadInvestigations(id);
  const envName = "error" in result ? undefined : result.context.environments.find((e) => e.id === id)?.name;
  const header = { back: { href: `/platform/environments/${encodeURIComponent(id)}`, label: envName ?? "Environment" }, title: "Investigations", meta: "Stored investigations for this environment. Opening this page runs no probes or remediation." };
  if ("error" in result) return <PlatformPage {...header}><PageState {...result} /></PlatformPage>;
  const escalations = result.data.escalations;
  return <PlatformPage {...header} evidence className="space-y-5">
    {escalations.map((e) => (
      <Callout key={e.incidentId} tone={e.state === "unacknowledged" ? "err" : "warn"}>
        {e.state === "unacknowledged" ? "Unacknowledged escalation" : "Escalation acknowledged"}: {e.title} ({e.severity}). Zenith could not safely continue on its own ({e.reasons.map((r) => r.replaceAll("_", " ")).join(", ")}); a person needs to take over. Escalated {e.escalatedAt}.
      </Callout>
    ))}
    {result.data.investigations.length === 0 ? <><p className="text-[14px] text-ink-mute">No stored investigations for this environment. This does not establish that it is healthy.</p><InvestigationView /></> : result.data.investigations.map((investigation) => <InvestigationView key={investigation.id} investigation={investigation} />)}
    {result.data.truncated && <Callout tone="info">Showing the latest 20 investigations. Older investigations may exist.</Callout>}
  </PlatformPage>;
}
