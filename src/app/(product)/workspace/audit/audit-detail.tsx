"use client";
import { useSearchParams } from "next/navigation";
import { ArrowRight } from "lucide-react";
import { useAuditLookup } from "@/components/audit/audit-lookup";
import { AuditIcon } from "@/components/audit/audit-icon";
import { PageLayout } from "@/components/flow/page-layout";
import { PageHeader } from "@/components/screens/page-header";
import { ErrorNote } from "@/components/screens/action-confirm";
import { useShell } from "@/components/shell/shell-context";
import { StatusBadge } from "@/components/ui/status-badge";
import { Button } from "@/components/ui/button";
import { useJson } from "@/lib/client/api";
import { parseAuditFilters,auditListHref,auditEventApiUrl,EMPTY_AUDIT_FILTERS } from "@/lib/client/team-access-audit";
import { auditDeploymentId,auditFullTime,auditShortId } from "@/lib/view/team-access-audit";
import { LinkButton } from "../approvals/parts";
import type { AuditResponse } from "./audit-screen";

export function AuditDetail({eventId}:{eventId:string}) {
  const sp=useSearchParams();const {boot,error,refresh}=useShell();const lookup=useAuditLookup();
  const back=auditListHref(parseAuditFilters(sp??new URLSearchParams()));
  const read=useJson<AuditResponse>(boot?auditEventApiUrl(eventId,sp?.get("at")??undefined)+"&workspaceId="+encodeURIComponent(boot.workspace.id):null);
  const event=read.data?.events.find(e=>e.id===eventId && e.workspaceId===boot?.workspace.id); const d=event?lookup.describe(event):undefined, place=event?lookup.place(event):undefined;
  const deployment=event&&auditDeploymentId(event);const slug=place?.projectSlug;
  // A deploy event opens its deployment; anything else, this log filtered to the event's project.
  const related=slug?(deployment?"/p/"+encodeURIComponent(slug)+"/deploys/"+encodeURIComponent(deployment):auditListHref({...EMPTY_AUDIT_FILTERS,project:slug})):undefined;
  return <PageLayout width="narrow">
    <PageHeader back={{href:back,label:"Audit log"}} title={d?.title??"Event details"} meta={event?auditFullTime(event.ts):undefined}
      secondaryActions={event&&<span className="font-mono text-xs text-ink-mute">{auditShortId(event)}</span>}/>
    {read.error||error ? <div className="space-y-3"><ErrorNote error={read.error??error}/><Button onClick={()=>{refresh();read.refresh();}}>Try again</Button></div>
      : !event||!d||!place ? <p role="status" className="text-sm text-ink-mute">{read.data?"Event unavailable.":"Loading event…"}</p> :
        <><section className="rounded-card border border-line bg-bg1 p-5 sm:p-6">
          <div className="flex items-center justify-between gap-4 border-b border-line pb-4"><strong className="flex gap-2"><AuditIcon icon={d.icon}/>{place.project}</strong><StatusBadge variant="pill" tone={d.resultTone==="neutral"?"idle":d.resultTone}>{d.resultLabel}</StatusBadge></div>
          <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-4 border-b border-line py-5 text-sm">{[["Performed by",d.person],["Environment",place.environment],["Category",d.categoryLabel]].map(([k,v])=><div key={k} className="contents"><dt className="text-ink-mute">{k}</dt><dd className="text-right">{v}</dd></div>)}</dl>
          <div className="mt-4 text-sm"><span className="text-ink-mute">What changed</span><p className="mt-1.5 font-medium">{d.subject}</p><p className="mt-2 break-words text-ink-mute">{event.summary}</p></div>
          <details className="mt-6 border-t border-line pt-4 text-sm"><summary className="cursor-pointer font-medium">Event details</summary><dl className="mt-3 grid gap-2 text-ink-mute"><div><dt>Action</dt><dd className="font-mono">{event.actionId}</dd></div><div><dt>Event ID</dt><dd className="break-all font-mono">{event.id}</dd></div>{event.error&&<div><dt>Error</dt><dd>{event.error}</dd></div>}</dl></details>
        </section><div className="mt-5 flex flex-wrap justify-end gap-2"><LinkButton href={back}>Close</LinkButton>{related&&<LinkButton href={related} variant="primary" icon={<ArrowRight className="size-4"/>}>{deployment?"View deployment":"View project activity"}</LinkButton>}</div></>}
  </PageLayout>;
}
