"use client";
import {useCallback,useEffect,useMemo,useState} from "react";
import {api} from "@/lib/client/api";
import type {EnvVar} from "@/lib/domain/types";
import {isManifestConfigKey,type ServiceConfigComparison,type ServiceConfigChange} from "@/lib/view/service-config-comparison";

type Comparison=ServiceConfigComparison;
export interface ConfigBaseline {
  state:"loading"|"unavailable"|"ready";
  comparison?:Comparison;
  accessUnavailable?:boolean;
  retry?:()=>void;
  retrying?:boolean;
}
interface Scope {workspaceId:string;principalId:string;projectId:string;environmentId:string;serviceId:string;revisionId:string}
const idOK=(id:unknown):id is string=>typeof id==="string" && /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(id);
// Compare by identity/content only inside the already-authorized editor. Do not transmit, hash,
// log or place user-provided literal/reference values in any URL, request body, or cache key.
function sameEntries(a:readonly EnvVar[]|undefined,b:readonly EnvVar[]|undefined){
  return a===b || (Array.isArray(a) && Array.isArray(b) && a.length===b.length && a.every((v,i)=>v===b[i] || (v && b[i] && v.key===b[i].key && v.value===b[i].value && v.secretRef===b[i].secretRef)));
}
function comparisonUrl(scope:Scope){
  const query=new URLSearchParams({environmentId:scope.environmentId,serviceId:scope.serviceId,revisionId:scope.revisionId,workspaceId:scope.workspaceId,principalId:scope.principalId});
  return "/api/projects/"+encodeURIComponent(scope.projectId)+"/service-config-comparison?"+query;
}

// Decode only allowlisted presentation fields rather than forwarding an unknown response object.
function safeComparison(data:unknown):Comparison|undefined {
  if(!data || typeof data!=="object")return;
  const v=data as Record<string,unknown>, count=(n:unknown):n is number=>typeof n==="number" && Number.isSafeInteger(n) && n>=0;
  if(v.kind==="no-revision" || v.kind==="unknown-environment")return {kind:v.kind};
  if(v.kind==="unavailable")return {kind:"unavailable",...(v.reason==="conflicting-entries" || v.reason==="invalid-snapshot" ? {reason:v.reason} : {})};
  if(!count(v.number))return;
  if(v.kind==="new-service")return {kind:v.kind,number:v.number};
  if(v.kind!=="compared" || !count(v.added) || !count(v.changed) || !count(v.removed) || !count(v.omitted) || !Array.isArray(v.changes) || v.changes.length>1000 ||
    v.added+v.changed+v.removed!==v.changes.length+v.omitted)return;
  const changes:ServiceConfigChange[]=[],keys=new Set<string>();
  const seen={added:0,changed:0,removed:0};
  const entryType=(x:unknown)=>x==="variable" || x==="secret-reference";
  for(const c of v.changes) {
    if(!c || typeof c!=="object" || !isManifestConfigKey(c.key) || keys.has(c.key) ||
      !["added","changed","removed"].includes(c.operation) || (c.operation==="added" ? c.before!==undefined : !entryType(c.before)) ||
      (c.operation==="removed" ? c.after!==undefined : !entryType(c.after)))return;
    const op=c.operation as keyof typeof seen;
    if(++seen[op]>(v[op] as number))return;
    keys.add(c.key);changes.push({key:c.key,operation:c.operation,...(c.before ? {before:c.before} : {}),...(c.after ? {after:c.after} : {})});
  }
  return {kind:"compared",number:v.number,added:v.added,changed:v.changed,removed:v.removed,changes,omitted:v.omitted};
}

/** No shared ETag/body cache. A read belongs to one principal, role, exact saved scope, and
 * observation of the working service. Old or late responses cannot be displayed in a new one. */
export function useConfigBaseline(input:Partial<Scope>,role:string|undefined|null, rows:readonly EnvVar[]|undefined,enabled:boolean,draftVersion?:string):ConfigBaseline|undefined {
  const {workspaceId,principalId,projectId,environmentId,revisionId,serviceId}=input;
  const allowed=enabled && !!role && [workspaceId,principalId,projectId,serviceId].every(idOK);
  const comparable=Array.isArray(rows) ? rows : undefined;
  const [watch,setWatch]=useState<{rows:readonly EnvVar[]|undefined;sequence:number}>({rows:comparable,sequence:0});
  if(!sameEntries(comparable,watch.rows)) setWatch({rows:comparable,sequence:watch.sequence+1});
  const scope=useMemo(()=>allowed && idOK(environmentId) && idOK(revisionId)
    ? {workspaceId:workspaceId!,principalId:principalId!,projectId:projectId!,environmentId,serviceId:serviceId!,revisionId}
    : undefined,[allowed,workspaceId,principalId,projectId,environmentId,serviceId,revisionId]);
  const [pass,setPass]=useState(0);
  const lifetime=useMemo(()=>({scope,role,sequence:watch.sequence,pass,draftVersion}),[scope,role,watch.sequence,pass,draftVersion]);
  const [result,setResult]=useState<{lifetime:typeof lifetime;data?:Comparison;access?:boolean}>();
  const retry=useCallback(()=>setPass(n=>n+1),[]);
  useEffect(()=>{
    if(!scope) return;
    let alive=true;
    const ctl=new AbortController();
    void api<Scope & {comparison:Comparison}>(comparisonUrl(scope),{credentials:"same-origin",headers:{"x-zenith-workspace":scope.workspaceId},signal:ctl.signal})
      .then(reply=>{
        if(!alive)return;
        // Do not adopt unexpected cross-project/actor/environment data on an otherwise successful response.
        if(!reply || Object.entries(scope).some(([key,id])=>reply[key as keyof Scope]!==id)) {setResult({lifetime,access:true});return;}
        const data=safeComparison(reply.comparison);
        if(!data) {setResult({lifetime});return;}
        setResult({lifetime,data});
      }).catch((error:unknown)=>{
        if(!alive)return;
        const status=error && typeof error==="object" && "status" in error ? error.status : undefined;
        setResult({lifetime,access:status===401 || status===403 || status===404});
      });
    return ()=>{alive=false;ctl.abort();};
  },[scope,lifetime]);
  return useMemo<ConfigBaseline|undefined>(()=>{
    if(!enabled)return undefined;
    if(!allowed || (environmentId && !idOK(environmentId)) || (revisionId && !idOK(revisionId)))return {state:"unavailable",accessUnavailable:true};
    if(!environmentId) return {state:"ready",comparison:{kind:"unknown-environment"}};
    if(!revisionId)return {state:"ready",comparison:{kind:"no-revision"}};
    if(result?.lifetime!==lifetime)return {state:"loading",retrying:pass>0};
    if(result.data)return {state:"ready",comparison:result.data};
    return result.access ? {state:"unavailable",accessUnavailable:true} : {state:"unavailable",retry};
  },[enabled,allowed,environmentId,revisionId,result,lifetime,pass,retry]);
}
