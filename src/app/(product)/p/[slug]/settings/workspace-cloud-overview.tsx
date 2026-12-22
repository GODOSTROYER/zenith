import Link from "next/link";
import { ChevronRight, Cloud } from "lucide-react";
import type { Role } from "@/lib/actions/core";
import type { CloudConnection } from "@/lib/domain/types";
import type { Ref } from "react";
import { workspaceCloudInventory, type WorkspaceCloudInventory } from "@/lib/view/cloud-account-inventory";
import { hostingGate } from "@/lib/view/setup-connections";
import type { ProviderInfo } from "./shared";

const plural = (n: number, unit: string) => n + " " + unit + (n === 1 ? "" : "s");

/** Read-only workspace inventory inside project settings. No assignment or cloud action here. */
export function WorkspaceCloudOverview({ connections, providerById, href, role, workspaceId, inventory: observed, headingRef }: {
  connections: CloudConnection[]; providerById: Map<string, ProviderInfo>; href: string;
  role: Role | null | undefined; workspaceId?: string | null; inventory?: WorkspaceCloudInventory; headingRef?: Ref<HTMLHeadingElement>;
}) {
  const inventory = observed ?? workspaceCloudInventory({ workspaceId, connections, providers: [...providerById.values()] });
  const known = inventory.state === "known";
  const canManage = known && role != null && !hostingGate(role) && providerById.get("aws")?.availability === "available";
  const state = !known ? "Inventory not confirmed" : inventory.savedAws
    ? plural(inventory.savedAws, "AWS connection") + " saved" : "No AWS connections saved";
  const groups: string[] = [];
  if (known) {
    if (inventory.selectableAws) groups.push(inventory.selectableAws + " last marked healthy");
    if (inventory.needsAttentionAws) groups.push(inventory.needsAttentionAws + " need" + (inventory.needsAttentionAws === 1 ? "s" : "") + " attention");
    if (inventory.revokedAws) groups.push(inventory.revokedAws + " revoked");
    if (inventory.otherSaved) groups.push(plural(inventory.otherSaved, "other record") + " saved");
  }
  return <section aria-label="Workspace cloud accounts" className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-4 gap-y-3 rounded-panel border border-line bg-bg2 px-5 py-5 sm:grid-cols-[auto_minmax(0,1fr)_auto] sm:items-center sm:px-6">
    <span aria-hidden="true" className="grid h-11 w-11 shrink-0 place-items-center rounded-card border border-line bg-bg1 text-ink"><Cloud size={21} strokeWidth={1.6}/></span>
    <div className="min-w-0">
      <h2 tabIndex={headingRef ? -1 : undefined} ref={headingRef} className="text-[17px] font-semibold leading-snug tracking-tight text-ink">Workspace cloud accounts</h2>
      <p className="mt-1 flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1 text-[13px] leading-snug">
        <span className="font-medium text-ink">{state}</span>
        {groups.length > 0 && <span className="text-ink-mute">{groups.join(" · ")}</span>}
      </p>
      <p className="mt-2 text-xs leading-relaxed text-ink-mute">This beta uses your AWS account. Connecting doesn’t deploy or assign it to an environment.</p>
    </div>
    <Link href={href} className="col-start-2 inline-flex min-h-10 w-fit items-center gap-1.5 rounded-ctl border border-line-strong bg-bg1 px-3 text-[13px] font-medium text-ink transition-colors hover:bg-inset focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus sm:col-start-3">
      {canManage ? "Manage workspace accounts" : "View workspace accounts"}<ChevronRight size={15} aria-hidden="true"/>
    </Link>
  </section>;
}
