/** A runtime reading is not implied by a saved revision, resource, desired replica or global status badge.
 * The only producer available today is an explicitly scoped Local Sandbox simulator. */
export const OVERVIEW_SIMULATION_WINDOW_MS = 60_000;
export interface OverviewHealthScope {
  workspaceId:string;projectId:string;environmentId:string;revisionId:string;connectionId?:string;localSandbox:boolean;
}
export interface OverviewHealthSample { state:"ok"|"degraded";ready:number;desired:number }
export type OverviewHealthRead =
  | {state:"loading"|"unavailable"|"not-reported"}
  | {state:"simulated";generatedAt:string;samples:Readonly<Record<string,OverviewHealthSample>>};
type Obj=Record<string,unknown>;
const object=(v:unknown):v is Obj=>!!v&&typeof v==="object"&&!Array.isArray(v);
const count=(v:unknown):v is number=>typeof v==="number"&&Number.isSafeInteger(v)&&v>=0&&v<=1_000_000;
export function overviewHealthRead(scope:OverviewHealthScope|undefined,payload:unknown,loading:boolean,failed:boolean,serviceIds:readonly string[],now:number):OverviewHealthRead{
  if(!scope||failed)return {state:"unavailable"};
  if(!payload)return {state:loading?"loading":"unavailable"};
  if(!object(payload)||payload.environmentId!==scope.environmentId||payload.revisionId!==scope.revisionId)return {state:"unavailable"};
  if(payload.state==="unavailable"||payload.state==="not_deployed")return {state:"not-reported"};
  if(!scope.localSandbox||!scope.connectionId||payload.state!=="simulated"||payload.source!=="local_sandbox"||payload.simulated!==true||
     !object(payload.provider)||payload.provider.id!=="sandbox"||payload.generatedBy!=="Local Sandbox simulator"||
     !object(payload.sampleScope)||payload.sampleScope.workspaceId!==scope.workspaceId||payload.sampleScope.projectId!==scope.projectId||
     payload.sampleScope.connectionId!==scope.connectionId||typeof payload.generatedAt!=="string"||!object(payload.services))return {state:"unavailable"};
  const generated=Date.parse(payload.generatedAt);
  if(!Number.isFinite(generated)||!Number.isFinite(now)||new Date(generated).toISOString()!==payload.generatedAt||generated>now||now-generated>=OVERVIEW_SIMULATION_WINDOW_MS)return {state:"unavailable"};
  const samples:Record<string,OverviewHealthSample>=Object.create(null);
  for(const id of serviceIds){
    if(!Object.hasOwn(payload.services,id))continue;
    const h=payload.services[id];
    if(!object(h)||(h.status!=="ok"&&h.status!=="degraded")||!count(h.replicasReady)||!count(h.replicasDesired)||h.replicasReady>h.replicasDesired)continue;
    samples[id]={state:h.status,ready:h.replicasReady,desired:h.replicasDesired};
  }
  return Object.keys(samples).length?{state:"simulated",generatedAt:payload.generatedAt,samples}:{state:"not-reported"};
}
