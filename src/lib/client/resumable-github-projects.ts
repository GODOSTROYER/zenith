"use client";
import {useEffect,useMemo,useState} from "react";
import {useShellOptional} from "@/components/shell/shell-context";
import {api} from "./api";
import {HOME_WORKSPACE_ID,uniqueGithubCandidates,type ResumeProject} from "@/lib/view/github-resume-projects";
import type {HomeProject} from "@/lib/view/workspace-home-model";
const NONE=new Set<string>();
/** Batched, read-only availability. A resume click is an ordinary link to the project's existing source flow. */
export function useResumableGithubProjects(workspace:string|undefined,allowed:boolean,home:readonly HomeProject[]):ReadonlySet<string>{
 const shell=useShellOptional(),boot=shell?.boot;
 const principal=boot?.user?.id??(boot?.auth?.configured===false&&boot.auth.localDemo===true&&boot.user===null?"local":undefined);
 const present=Boolean(workspace&&principal&&allowed&&!shell?.error&&workspace===boot?.workspace.id&&HOME_WORKSPACE_ID.test(workspace)&&HOME_WORKSPACE_ID.test(principal));
 const matches=present?uniqueGithubCandidates(boot?.projects??[],workspace!).filter(p=>home.some(item=>item.id===p.id&&item.slug===p.slug&&item.status==="empty")):[];
 const candidateKey=JSON.stringify(matches);
 const scope=useMemo(()=>workspace&&principal&&candidateKey!=="[]"?{workspace,principal,candidates:JSON.parse(candidateKey) as ResumeProject[]}:null,[workspace,principal,candidateKey]);
 const [receipt,setReceipt]=useState<{scope:NonNullable<typeof scope>;ids:Set<string>}|null>(null);
 useEffect(()=>{
  if(!scope)return;
  let generation=0,abort:AbortController|undefined,live=true;
  const read=()=>{abort?.abort();const g=++generation;abort=new AbortController();setReceipt(null);
   const {workspace,principal,candidates}=scope;
   void api<{workspaceId?:string;principalId?:string;projects?:ResumeProject[]}>("/api/platform/v1/github/resumable-projects?"+new URLSearchParams({workspace,principal}),{credentials:"same-origin",cache:"no-store",headers:{"x-zenith-workspace":workspace},signal:AbortSignal.any([abort.signal,AbortSignal.timeout(8000)])}).then(value=>{
    if(!live||generation!==g||value?.workspaceId!==workspace||value.principalId!==principal||!Array.isArray(value.projects))return;
    const requested=new Map(candidates.map(p=>[p.id,p.slug])),ids=new Set<string>(),seen=new Set<string>();
    for(const p of value.projects){if(!p||typeof p.id!=="string"||typeof p.slug!=="string"||seen.has(p.id))return;seen.add(p.id);if(requested.get(p.id)===p.slug)ids.add(p.id);}
    setReceipt({scope,ids});
   },()=>{if(live&&generation===g)setReceipt(null);});
  };
  read();window.addEventListener("focus",read);
  return()=>{live=false;generation++;abort?.abort();window.removeEventListener("focus",read);};
 },[scope]);
 return receipt?.scope===scope&&receipt?receipt.ids:NONE;
}
