"use client";
import type { ReactNode } from "react";
import { ChevronRight, Infinity as InfinityIcon } from "lucide-react";
import { usePanelRoute } from "@/components/canvas/use-panel-route";
import { Button } from "@/components/ui/button";
import { PanelFooter } from "@/components/ui/panel";
import { useStagedEdit } from "@/components/canvas/use-staged-edit";
import type { ActionResult } from "@/lib/actions/core";

export function Group({title,action,children}:{title:ReactNode;action?:ReactNode;children:ReactNode}) {
  return <section className="space-y-3 border-t border-line pt-4 first:border-0 first:pt-0"><div className="flex min-w-0 items-center justify-between gap-3"><h3 className="text-[15px] font-semibold text-ink">{title}</h3>{action}</div>{children}</section>;
}
export function Row({name,children}:{name:string;children:ReactNode}) {
  return <div className="flex min-h-10 min-w-0 items-center justify-between gap-4 text-sm"><span className="text-ink-mute">{name}</span><div className="min-w-0 break-words text-right text-ink">{children}</div></div>;
}
export function NavRow({children,onClick}:{children:ReactNode;onClick:()=>void}) {
  return <button type="button" onClick={onClick} className="flex w-full min-w-0 items-center justify-between gap-3 rounded-ctl border-b border-line py-3 text-left text-sm hover:bg-inset focus-visible:outline-signal"><span className="flex min-w-0 items-center gap-2">{children}</span><ChevronRight size={15} className="shrink-0 text-ink-mute" aria-hidden/></button>;
}
export function Ask({service}:{service?:string}) {const route=usePanelRoute();return <Button variant="ghost" size="sm" icon={<InfinityIcon size={16} className="text-signal-text"/>} onClick={()=>route.open("gimbal",{context:"service",service})}>Ask Gimbal</Button>}
export function DoneFooter({service,close,label="Done"}:{service?:string;close:()=>void;label?:string}) {return <PanelFooter start={<Ask service={service}/>} primary={<Button onClick={close}>{label}</Button>}/>}
export function Stage({action,input,disabled,reason,label="Done",onDone}:{action:string;input:Record<string,unknown>;disabled?:boolean;reason?:string;label?:string;onDone?:(result:ActionResult)=>void}) {
  const edit=useStagedEdit(action,input,{onApplied:onDone});
  return <div className="space-y-2 text-sm">
    {edit.error && <p role="alert" className="text-err">{edit.error.message} {edit.error.fix}</p>}
    {edit.preview ? <div className="space-y-2 rounded-card border border-line bg-inset p-3" aria-live="polite"><strong>{edit.preview.summary}</strong><p>Risk: {edit.preview.risk} · Est. monthly change: {edit.preview.costDeltaUsd.toLocaleString("en-US",{style:"currency",currency:"USD"})}</p>{edit.preview.requiresApproval&&<p>Approval required.</p>}{edit.preview.warnings.map(w=><p key={w}>{w}</p>)}{edit.preview.blocked&&<p className="text-err">{edit.preview.blocked}</p>}<div className="flex flex-wrap gap-2"><Button size="sm" onClick={edit.reset}>Cancel</Button><Button size="sm" variant="primary" disabled={disabled||!!edit.preview.blocked} disabledReason={reason||edit.preview.blocked} busy={edit.applying} onClick={()=>void edit.apply()}>Apply to draft</Button></div></div>
      :<Button variant="primary" disabled={disabled} disabledReason={reason} busy={edit.planning} onClick={()=>void edit.plan()}>{label}</Button>}
  </div>;
}
