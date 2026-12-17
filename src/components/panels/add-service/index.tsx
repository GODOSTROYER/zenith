"use client";
import { useEffect,useRef,useState } from "react";
import Link from "next/link";
import { ArrowRight,Plus,Search } from "lucide-react";
import type { PanelProps } from "@/components/panels/registry";
import { usePanelRoute } from "@/components/canvas/use-panel-route";
import { useProjectData } from "@/components/shell/project-context";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PanelBody,PanelHeader } from "@/components/ui/panel";
import { ServiceMark } from "@/components/marks";
import { useCatalogPrices } from "@/lib/client/planning-estimates";
import { money } from "@/lib/view/cost";
import type { CatalogEstimate } from "@/lib/stubs/catalog";
import { categories,filterCatalog,type CatalogItem } from "@/lib/view/service-flows-catalog";
function CatalogCard({item,price,loading,open}:{item:CatalogItem;price?:(CatalogEstimate & {label:string});loading:boolean;open:()=>void}) {
 return <button onClick={open} className="flex min-w-0 flex-col gap-2 rounded-card border border-line bg-bg2 p-4 text-left hover:border-signal hover:shadow-card focus-visible:outline-signal"><strong className="flex items-center gap-2 text-sm"><ServiceMark kind={item.mark}/>{item.title}</strong><span className="grow text-sm text-ink-mute">{item.desc}</span><span className="flex items-center justify-between text-xs"><span title={price?.label}>{price?.billedSeparately?"Billed separately":price?.monthlyUsd != null ? money(price.monthlyUsd,{perMonth:true,sign:true})+ (price.simulated ? " · simulated" : " est.") : loading?"Estimating…":"Estimate unavailable"}</span><ArrowRight size={14}/></span></button>;
}
export default function AddService({params}:PanelProps){
 const route=usePanelRoute();const project=useProjectData();const prices=useCatalogPrices(project.selectedEnvId,project.manifestHash);const ref=useRef<HTMLInputElement>(null);const [q,setQ]=useState(params.q??"");
 useEffect(()=>setQ(params.q??""),[params.q]);
 useEffect(()=>{const listener=(event:KeyboardEvent)=>{if(event.key==="/"&&!(event.target instanceof HTMLElement&&event.target.closest("input,textarea,[contenteditable],select"))){event.preventDefault();ref.current?.focus()}};document.addEventListener("keydown",listener);return()=>document.removeEventListener("keydown",listener)},[]);
 const category=categories.find(c=>c.toLowerCase()===params.category?.toLowerCase())??"All";const items=filterCatalog(category,q);
 return <><div className="mx-auto w-full max-w-[1240px]"><PanelHeader variant="page" title="Add service" breadcrumb={[project.project.name,project.selectedEnv?.name??"Project"]} divider={false} action={<div className="flex flex-wrap gap-2"><Button size="sm" icon={<Plus size={15}/>} onClick={()=>{setQ("");route.set({category:"templates",q:undefined})}}>Build a stack</Button><Link className="rounded-ctl border border-line px-2.5 py-1.5 text-sm hover:bg-inset" href="/workspace/cloud-accounts">Cloud accounts ›</Link></div>}/></div>
 <PanelBody className="mx-auto w-full max-w-[1240px] space-y-4 pt-3"><Input ref={ref} aria-label="Search services" prefix={<Search size={16}/>} value={q} placeholder="Search services" onChange={e=>setQ(e.target.value)} onKeyDown={e=>{if(e.key==="Enter")route.set({q:q.trim()||undefined})}}/>
 <nav aria-label="Catalog categories" className="flex flex-wrap gap-2">{categories.map(c=><Button key={c} variant="ghost" size="sm" aria-pressed={category===c} className={category===c?"!bg-signal-dim !text-signal-text":""} onClick={()=>route.set({category:c==="All"?undefined:c.toLowerCase(),q:q.trim()||undefined})}>{c}</Button>)}</nav><div className="flex items-center gap-2 text-xs text-ink-mute">{prices.error ? "Catalog estimates are unavailable. Browse services or retry the estimate." : "Estimates use default sizes in the selected environment. Changes to your draft do not add charges."} {prices.error && <Button size="sm" variant="link" onClick={prices.refresh}>Retry</Button>}</div>
 {items.length?<div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{items.map(i=><CatalogCard key={i.id} item={i} price={prices.data?.find(p=>p.itemId===i.id)} loading={prices.loading} open={()=>route.open("service-setup",{item:i.id,category:category.toLowerCase(),q:q.trim()||undefined})}/>)}</div>:<div role="status" className="rounded-card border border-line p-6 text-center"><p>No services match this search.</p><Button size="sm" variant="link" onClick={()=>{setQ("");route.set({q:undefined,category:undefined})}}>Clear filters</Button></div>}</PanelBody></>;
}
