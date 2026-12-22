"use client";
import { useCallback, useEffect, useLayoutEffect, useState, type ComponentProps } from "react";
import type { CloudAccountOverview as Overview } from "@/lib/view/cloud-account-overview";
import type { Role } from "@/lib/actions/core";
import { api, ApiError } from "@/lib/client/api";
import { authPageUrl } from "@/lib/auth/oauth";
import { classifyAccountReadFailure } from "@/lib/view/account-read-failure";
import { workspaceAccountsHref } from "@/lib/view/cloud-return";
import { workspaceCloudInventory, type WorkspaceCloudInventory } from "@/lib/view/cloud-account-inventory";
import { ConnectionsSection } from "./connections";
import { WorkspaceAccountRecovery } from "./workspace-account-recovery";
import { useAccountReload } from "./use-account-reload";

type Props = Pick<ComponentProps<typeof ConnectionsSection>,"connections"|"providers"|"providerById"|"refresh"|"role"> &
  {projectId:string;projectWorkspaceId:string;workspaceId:string;principalId?:string;environmentId?:string;slug:string;onScopeLost:()=>void};
const counts = ["savedAws","selectableAws","needsAttentionAws","revokedAws","otherSaved"] as const;
const MAX_LAST_SEEN_AGE = 5 * 60_000;
const invalid = () => new ApiError("Account inventory is unavailable.",502);
const lostScope = () => new ApiError("This account scope is no longer active.",403);

/** Read models from a different browser principal, project or workspace must
 * not appear even briefly. A route transition also unmounts its pending reads. */
export function ScopedWorkspaceConnections(props:Props) {
  const {principalId,workspaceId,projectWorkspaceId,projectId,slug}=props;
  const loginHref=authPageUrl("/login","/p/"+encodeURIComponent(slug)+"/settings#connections");
  if(!principalId) return <WorkspaceAccountRecovery kind="sign-in" pending={false} failedAgain={false} loginHref={loginHref}/>;
  if(!workspaceId||!projectId||workspaceId!==projectWorkspaceId) return <WorkspaceAccountRecovery kind="forbidden" pending={false} failedAgain={false}/>;
  const scopeKey=JSON.stringify([workspaceId,projectId,principalId,props.role]);
  return <AccountRead key={scopeKey} {...props} principalId={principalId} scopeKey={scopeKey} loginHref={loginHref}/>;
}

function checkedOverview(data:unknown,expected:{projectId:string;workspaceId:string;principalId:string}):Overview {
  if(!data||typeof data!=="object") throw invalid();
  const record=data as Record<string,unknown>;
  if(record.workspaceId!==expected.workspaceId||record.projectId!==expected.projectId||record.principalId!==expected.principalId) throw lostScope();
  if(record.role!==null && record.role!=="admin" && record.role!=="editor" && record.role!=="viewer") throw invalid();
  if(typeof record.observedAt!=="string" || !Number.isFinite(Date.parse(record.observedAt))) throw invalid();
  const i=record.inventory as WorkspaceCloudInventory|undefined;
  if(!i||i.state!=="known"||counts.some(k=>!Number.isSafeInteger(i[k])||i[k]<0)||
    i.selectableAws+i.needsAttentionAws+i.revokedAws!==i.savedAws) throw invalid();
  return {...expected,role:record.role as Role|null,observedAt:record.observedAt,inventory:{
    state:"known",savedAws:i.savedAws,selectableAws:i.selectableAws,needsAttentionAws:i.needsAttentionAws,revokedAws:i.revokedAws,otherSaved:i.otherSaved}};
}

function useLastSeen(data:Overview|undefined) {
  const [expired,setExpired]=useState<string>();
  useEffect(()=>{
    if(!data) return;
    const at=Date.parse(data.observedAt), delay=at+MAX_LAST_SEEN_AGE-Date.now();
    if(delay<=0||delay>MAX_LAST_SEEN_AGE) return;
    const timer=window.setTimeout(()=>setExpired(data.observedAt),delay+1);
    return ()=>window.clearTimeout(timer);
  },[data]);
  if(!data||expired===data.observedAt) return undefined;
  const age=Date.now()-Date.parse(data.observedAt);
  return age>=0&&age<MAX_LAST_SEEN_AGE ? {at:data.observedAt,savedAws:data.inventory.savedAws} : undefined;
}

function AccountRead({scopeKey,principalId,projectId,workspaceId,environmentId,role,connections,providerById,providers,refresh,loginHref,onScopeLost}:Props&{scopeKey:string;principalId:string;loginHref:string}) {
  const read=useCallback(async(signal?:AbortSignal)=>{
    const query=new URLSearchParams({workspace:workspaceId,project:projectId,principal:principalId});
    const value=await api<unknown>("/api/projects/"+encodeURIComponent(projectId)+"/cloud-account-overview?"+query,{method:"GET",signal});
    return checkedOverview(value,{projectId,workspaceId,principalId});
  },[projectId,workspaceId,principalId]);
  const state=useAccountReload(scopeKey,read);
  const lastSeen=useLastSeen(state.phase==="error" && classifyAccountReadFailure(state.error)==="transient" ? state.lastGood : undefined);
  const href=workspaceAccountsHref({workspaceId,projectId,environmentId});
  // This route requires no more than workspace viewer access. A denial here is
  // authoritative for the same settings scope, not merely denial of an edit.
  const denied=(state.phase==="error" && classifyAccountReadFailure(state.error)!=="transient") ||
    (state.phase==="ready" && Boolean(state.data) && state.data!.role!==role);
  useLayoutEffect(()=>{if(denied)onScopeLost();},[denied,onScopeLost]);
  const fresh=state.data;
  const valid=fresh && state.phase==="ready";
  // Detail records are a separate bootstrap snapshot. They are shown only
  // while both reads agree about authority AND all persisted count groups.
  const baseline=workspaceCloudInventory({workspaceId,connections,providers});
  const showDetails=valid && role===fresh.role && fresh.role!==null && !state.restored && baseline.state==="known" && counts.every(k=>baseline[k]===fresh.inventory[k]);
  const kind=classifyAccountReadFailure(state.error);
  const status=state.pending && state.phase==="error" ? "Reloading workspace cloud accounts." :
    state.phase==="error" ? (kind==="sign-in"?"Sign in to view workspace cloud accounts.":kind==="forbidden"?"Workspace account access is unavailable.":state.failedAgain?"Workspace accounts still couldn’t be loaded.":"Workspace cloud accounts couldn’t be loaded.") :
    state.restored && valid ? "Workspace cloud accounts reloaded." : "";
  return <>
    <span role="status" className="sr-only">{status}</span>
    {state.phase==="error" ? <WorkspaceAccountRecovery kind={kind} pending={state.pending} failedAgain={state.failedAgain} onReload={state.reload}
      reloadRef={state.reloadRef} headingRef={state.restoredRef} lastSeen={lastSeen} loginHref={loginHref}/> :
      <ConnectionsSection awsOnly workspaceId={workspaceId} projectId={projectId} accountsHref={href} observedInventory={valid ? fresh.inventory : undefined}
        headingRef={state.restoredRef} readOnlyDetails connections={showDetails ? connections:[]} providers={providers} providerById={providerById}
        role={valid&&role===fresh.role?role:"viewer"} loaded={!!valid} error={undefined} refresh={refresh}/>}
  </>;
}
