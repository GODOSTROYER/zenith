"use client";
import Link from "next/link";
import { useState, type FormEvent } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ChevronRight, Download, Search, SlidersHorizontal, X } from "lucide-react";
import { useAuditLookup, type AuditLookup } from "@/components/audit/audit-lookup";
import { AuditIcon } from "@/components/audit/audit-icon";
import { auditCsv } from "@/components/audit/audit-csv";
import { PageLayout } from "@/components/flow/page-layout";
import { PageHeader } from "@/components/screens/page-header";
import { ErrorNote } from "@/components/screens/action-confirm";
import { downloadFile } from "@/components/screens/download-file";
import { useShell } from "@/components/shell/shell-context";
import { Button } from "@/components/ui/button";
import { Drawer } from "@/components/ui/drawer";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { StatusBadge } from "@/components/ui/status-badge";
import { useJson } from "@/lib/client/api";
import { auditApiUrl, auditEventHref, auditListHref, activeAuditFilterCount, hasAuditFilters, parseAuditFilters, EMPTY_AUDIT_FILTERS, type AuditFilters } from "@/lib/client/team-access-audit";
import type { AuditEvent } from "@/lib/domain/types";
import { AUDIT_CATEGORIES, auditTime } from "@/lib/view/team-access-audit";

export interface AuditResponse {events:AuditEvent[];nextCursor?:string;total:number;totalIsExact:boolean}
export function AuditScreen() {
  const {boot,error,refresh}=useShell();const lookup=useAuditLookup();
  const params=useSearchParams(), router=useRouter();
  const filters=parseAuditFilters(params ?? new URLSearchParams());
  const navigate=(f:AuditFilters)=>router.push(auditListHref(f),{scroll:false});
  // `?project=` (also where a project's old Activity page redirects) names the project being read.
  const scoped=filters.project?lookup.projects.find(p=>p.slug===filters.project||p.id===filters.project):undefined;
  return <PageLayout width="document"><PageHeader back={{href:"/workspace",label:"Settings"}} title="Audit log" meta={[lookup.workspaceName,scoped?`${scoped.name} activity`:"Workspace activity","UTC"]}/>
    <AuditFiltersBar key={auditListHref(filters)} filters={filters} lookup={lookup} apply={navigate}/>
    {error&&!boot ? <><ErrorNote error={error}/><Button onClick={refresh}>Try again</Button></> : boot ?
      <AuditPages key={boot.workspace.id+auditListHref(filters)} workspace={boot.workspace.id} filters={filters} lookup={lookup}/>
      : <p role="status" className="py-9 text-sm text-ink-mute">Loading workspace activity…</p>}
  </PageLayout>;
}
function AuditFiltersBar({filters,lookup,apply}:{filters:AuditFilters;lookup:AuditLookup;apply:(f:AuditFilters)=>void}) {
  const [open,setOpen]=useState(false),[q,setQ]=useState(filters.q),[draft,setDraft]=useState(filters);
  const count=activeAuditFilterCount(filters);
  const select=(key:keyof AuditFilters,label:string,rows:{value:string;label:string}[])=> <label className="grid gap-1.5 text-sm text-ink">{label}<Select aria-label={label} value={draft[key]} onChange={e=>setDraft({...draft,[key]:e.target.value,...(key==="project"?{env:""}:{})})} options={[{value:"",label:"All"},...rows]}/></label>;
  const submit=(e:FormEvent)=>{e.preventDefault();apply({...filters,q})};
  const project=lookup.projects.find(p=>p.slug===draft.project||p.id===draft.project);
  return <><div className="mb-6 flex flex-wrap items-center gap-2.5"><form className="flex items-center gap-2" onSubmit={submit}>
      <Input aria-label="Search activity" placeholder="Search activity" value={q} onChange={e=>setQ(e.target.value)} prefix={<Search aria-hidden="true" className="size-4"/>}/>
      {q!==filters.q&&<Button size="sm" type="submit">Search</Button>}</form>
      <Button icon={<SlidersHorizontal className="size-4"/>} onClick={()=>{setDraft({...filters,q});setOpen(true);}}>Filters{count?" ("+count+")":""}</Button>
      {hasAuditFilters(filters)&&<Button variant="ghost" className="sm:ml-auto" icon={<X className="size-4"/>} onClick={()=>apply(EMPTY_AUDIT_FILTERS)}>Clear filters</Button>}
    </div><Drawer open={open} onClose={()=>setOpen(false)} title="Filter activity" footer={<div className="flex gap-2"><Button onClick={()=>setDraft({...EMPTY_AUDIT_FILTERS,q:draft.q})}>Reset</Button><Button variant="primary" disabled={!!draft.from&&!!draft.to&&draft.from>draft.to} disabledReason="The end date must follow the start date." onClick={()=>{apply(draft);setOpen(false);}}>Apply filters</Button></div>}>
      <div className="grid gap-4">
        {select("project","Project",lookup.projects.map(p=>({value:p.slug,label:p.name})))}
        {select("env","Environment",lookup.environments.filter(e=>!project||e.projectId===project.id).map(e=>({value:e.id,label:e.label})))}
        {select("actor","Actor",[{value:"user",label:"Person"},{value:"navigator",label:"Gimbal"},{value:"system",label:"System"}])}
        {select("category","Category",AUDIT_CATEGORIES.map(c=>({value:c.key,label:c.label})))}
        {select("result","Result",[{value:"ok",label:"Succeeded"},{value:"error",label:"Failed"},{value:"denied",label:"Denied"}])}
        <label className="grid gap-1.5 text-sm">From (UTC)<Input type="date" value={draft.from} onChange={e=>setDraft({...draft,from:e.target.value})}/></label>
        <label className="grid gap-1.5 text-sm">Through (UTC)<Input type="date" value={draft.to} min={draft.from} onChange={e=>setDraft({...draft,to:e.target.value})}/></label>
      </div></Drawer></>;
}
function AuditPages({filters,lookup,workspace}:{filters:AuditFilters;lookup:AuditLookup;workspace:string}) {
  const [cursors,setCursors]=useState<string[]>([]);
  const url=auditApiUrl(filters,{cursor:cursors.at(-1)})+"&workspaceId="+encodeURIComponent(workspace);
  return <AuditPageRows key={url} url={url} filters={filters} lookup={lookup} older={cursor=>setCursors(c=>[...c,cursor])} newer={cursors.length?()=>setCursors(c=>c.slice(0,-1)):undefined}/>;
}
function AuditPageRows({url,filters,lookup,older,newer}:{url:string;filters:AuditFilters;lookup:AuditLookup;older:(cursor:string)=>void;newer?:()=>void}) {
  const read=useJson<AuditResponse>(url);const rows=read.data?.events;
  if(read.error&&!rows)return <div className="space-y-2"><ErrorNote error={read.error}/><Button onClick={read.refresh}>Retry</Button></div>;
  if(!rows)return <p role="status" className="py-9 text-sm text-ink-mute">Loading workspace activity…</p>;
  return <><div role="table" aria-label="Workspace activity" className="divide-y divide-line">
    <div role="row" className="hidden grid-cols-[2fr_1fr_1fr_1fr_1fr_20px] gap-4 py-3 text-sm text-ink-mute md:grid">{["Activity","Project","Person","Time","Result",""].map((label,i)=><span key={i} role="columnheader">{label}</span>)}</div>
    {rows.map(event=>{const d=lookup.describe(event), place=lookup.place(event), href=auditEventHref(event.id,filters,event.ts);
      return <div key={event.id} role="row" className="relative grid grid-cols-[1fr_auto] gap-x-4 gap-y-2 py-4 text-sm md:grid-cols-[2fr_1fr_1fr_1fr_1fr_20px] md:items-center">
        <span role="cell" className="min-w-0"><Link className="font-medium text-ink after:absolute after:inset-0 hover:underline focus-visible:underline" href={href}><AuditIcon icon={d.icon} className="mr-1 inline size-4"/>{d.title}</Link><span className="mt-1 block truncate text-ink-mute">{d.subject}</span></span>
        <span role="cell" className="min-w-0 text-ink"><span className="block truncate">{place.project}</span><span className="text-ink-mute">{place.environment}</span></span>
        <span role="cell" className="text-ink-mute">{d.person}</span><span role="cell" className="text-ink-mute">{auditTime(event.ts).label}</span>
        <span role="cell"><StatusBadge variant="pill" tone={d.resultTone==="neutral"?"idle":d.resultTone}>{d.resultLabel}</StatusBadge></span>
        <span role="cell" className="hidden md:block"><ChevronRight aria-hidden="true" className="size-4 text-ink-mute"/></span>
      </div>;})}</div>
    {!rows.length&&<p role="status" className="py-9 text-ink-mute">{hasAuditFilters(filters)?"No events match your filters on this page.":"No workspace activity recorded yet."}</p>}
    <div className="mt-4 flex flex-wrap items-center gap-2">
      {newer&&<Button onClick={newer}>Newer activity</Button>}
      {read.data?.nextCursor&&<Button onClick={()=>read.data?.nextCursor&&older(read.data.nextCursor)}>Older activity</Button>}
      {rows.length>0&&<Button variant="ghost" className="ml-auto" icon={<Download className="size-4"/>} onClick={()=>downloadFile("workspace-audit.csv",auditCsv(rows,lookup),"text/csv;charset=utf-8")}>Export this page</Button>}
    </div></>;
}
