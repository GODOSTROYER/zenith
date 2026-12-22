import type { CloudConnection } from "@/lib/domain/types";

type SavedConnection = Pick<CloudConnection, "id" | "workspaceId" | "provider" | "status" | "revokedAt">;
interface ProviderRecord { id: string; availability: string }
export interface WorkspaceCloudInventory {
  state: "known" | "unknown"; savedAws:number; selectableAws:number; needsAttentionAws:number; revokedAws:number; otherSaved:number;
}
const empty = (state:WorkspaceCloudInventory["state"]):WorkspaceCloudInventory =>
  ({state,savedAws:0,selectableAws:0,needsAttentionAws:0,revokedAws:0,otherSaved:0});

/** Counts workspace connection records, not unique billing accounts, current
 * grants, targets, or deployments. Makes no requests. Missing data is not zero. */
export function workspaceCloudInventory(input:{
  workspaceId?:string|null; connections?:readonly SavedConnection[]; providers?:readonly ProviderRecord[];
}):WorkspaceCloudInventory {
  if(!input.workspaceId?.trim() || !input.connections || !input.providers) return empty("unknown");
  const records=new Map<string,{aws:boolean;revoked:boolean;healthy:boolean}>();
  for(const c of input.connections) {
    if(c.workspaceId!==input.workspaceId) continue;
    if(!c.id) return empty("unknown");
    const prior=records.get(c.id), aws=c.provider==="aws";
    // When duplicate reads disagree about the owning provider, don't guess.
    if(prior && prior.aws!==aws) return empty("unknown");
    records.set(c.id,{aws,revoked:!!c.revokedAt || !!prior?.revoked, healthy:c.status==="healthy" && (prior?.healthy ?? true)});
  }
  const registry=input.providers.filter(p=>p.id==="aws");
  const available=registry.length>0 && registry.every(p=>p.availability==="available");
  const result=empty("known");
  for(const row of records.values()) {
    if(!row.aws){ result.otherSaved++;continue; }
    result.savedAws++;
    if(row.revoked) result.revokedAws++;
    else if(available && row.healthy) result.selectableAws++;
    else result.needsAttentionAws++;
  }
  return result;
}
