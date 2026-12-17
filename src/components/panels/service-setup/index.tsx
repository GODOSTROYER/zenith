"use client";
import { useState } from "react";
import type { PanelProps } from "@/components/panels/registry";
import { usePanelRoute } from "@/components/canvas/use-panel-route";
import { useProjectData } from "@/components/shell/project-context";
import { useShellOptional } from "@/components/shell/shell-context";
import { ServiceMark } from "@/components/marks";
import { ActionConfirm } from "@/components/screens/action-confirm";
import { Button } from "@/components/ui/button";
import { PanelBody,PanelHeader,PanelFooter } from "@/components/ui/panel";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { ExampleDataChip } from "@/components/screens/example-data-chip";
import { useStubRead,useStubAction } from "@/components/screens/use-stub";
import { useCatalogPrices } from "@/lib/client/planning-estimates";
import { money } from "@/lib/view/cost";
import { validCatalogImage, type TemplateId } from "@/lib/planning/catalog-graph";
import { resources } from "@/lib/stubs/resources";
import { catalogItems,githubRepository,validExternalReference,type CatalogItem } from "@/lib/view/service-flows-catalog";
import { Group,Row,Stage } from "../service/panel-parts";
interface TemplateReview {
  projectId:string; environmentId:string; environmentName:string; expectedHash:string; image:string; template:TemplateId;
}
function Setup({item,params,close}:{item:CatalogItem}&PanelProps){
 const route=usePanelRoute();const p=useProjectData();const role=useShellOptional()?.boot?.role;
 const [name,setName]=useState(item.id==="postgresql"?"postgres":item.id);const [source,setSource]=useState("");const [ref,setRef]=useState("main");const [bind,setBind]=useState("");const [size,setSize]=useState("small");const [version,setV]=useState("16");const [storage,setGB]=useState("20");const [sched,setSched]=useState("0 * * * *");const [port,setPort]=useState("3000");
 const external=item.id==="external-database";const repo=item.id==="github-repository";const isRes=item.mode==="resource";const unsupported=item.mode==="preview";const prices=useCatalogPrices(p.selectedEnvId,p.manifestHash);const estimate=prices.data?.find(row=>row.itemId===item.id);
 const test=useStubAction(resources.testAccess);
 const progress=useStubRead(resources.accessTest,p.selectedEnvId,"example",{resourceId:item.id});
 const [templateReview,setTemplateReview]=useState<TemplateReview>();
 const testing=params.view==="test",previewing=params.view==="preview";
 const back=()=>{if(testing||previewing)route.set({view:undefined});else route.open("add-service",{category:params.category,q:params.q})};
 const reason=role==="viewer"?"Viewers cannot change the project draft.":!name.trim()?"Name your service or resource.":(external||repo||item.id==="docker-image")&&!source.trim()?"Enter a source first.":external&&!validExternalReference(source)?"Use a resource identifier, not a connection string or secret.":repo&&!githubRepository(source)?"Use a GitHub repository in owner/name format.":repo&&!ref.trim()?"Enter a branch.":item.kind==="web"&&(!Number.isInteger(Number(port))||+port<1||+port>65535)?"Enter a port from 1 through 65535.":undefined;
 const input:Record<string,unknown>={name:name.trim(),size,kind:item.kind};if(isRes){if(bind)input.bindTo=bind;if(external){input.ownership="referenced";input.externalRef=source.trim();}else if(item.kind==="postgres"){input.config={version,storageGb:Number(storage)};}}else{if(repo){input.repo=githubRepository(source);input.ref=ref.trim();}else if(source.trim())input.image=source.trim();if(item.kind==="web")input.port=Number(port);if(item.kind==="cron")input.schedule=sched.trim();}
 if(item.mode==="template") {
   const web=item.id==="template-web-app-database";
   const gate=role==="viewer"?"Viewers cannot change the project draft.":validCatalogImage(source.trim())?undefined:"Enter a container image with a tag or digest, without credentials.";
   return <><PanelHeader variant="task" title={item.title} subtitle="Add to the project draft" onBack={back}/>
     <PanelBody className="space-y-5 pt-5">
       <Group title="What this adds"><p className="text-sm text-ink-mute">{web?"A web service (port 3000) with a PostgreSQL binding.":"A background worker with a managed queue binding."} No existing service or route is replaced. The template does not open a public route.</p>
       <Field label={web?"Web container image":"Worker container image"}><Input value={source} onChange={e=>setSource(e.target.value)} placeholder="ghcr.io/your-org/app:1" mono /></Field>
       {estimate?.monthlyUsd!=null&&<Row name="Estimated if deployed"><span title={estimate.label}>{money(estimate.monthlyUsd,{sign:true,perMonth:true})}{estimate.simulated?" · simulated, not billed":""}</span></Row>}</Group>
     </PanelBody><PanelFooter secondary={<Button onClick={close}>Cancel</Button>} primary={<Button variant="primary" disabled={!!gate} disabledReason={gate}
       onClick={()=>setTemplateReview({projectId:p.project.id,environmentId:p.selectedEnvId,environmentName:p.selectedEnv?.name??"this environment",
         expectedHash:p.manifestHash,template:item.id as TemplateId,image:source.trim()})}>Review template</Button>}/>
     {templateReview&&<ActionConfirm open actionId="project.editReviewedDraft" onClose={()=>setTemplateReview(undefined)}
       scope={{projectId:templateReview.projectId,environmentId:templateReview.environmentId}}
       input={{operation:"catalog-template",projectId:templateReview.projectId,environmentId:templateReview.environmentId,
         expectedHash:templateReview.expectedHash,template:templateReview.template,image:templateReview.image}}
       title="Add this template to the draft?" description={`Reviewed for ${templateReview.environmentName}. Nothing is deployed.`}
       confirmLabel="Add to draft" onDone={()=>route.open("review")}/>}</>;
 }
 if(testing&&external)return <><PanelHeader variant="task" title="Testing connection" subtitle={item.title} onBack={back}/><PanelBody className="space-y-5 pt-5"><Group title="Connection check" action={<ExampleDataChip stubId={progress.stubId}/>}><p className="text-sm text-ink-mute">Example progress only. No network request was sent to your database, and no access has been verified.</p><ol className="space-y-2">{progress.data?.steps.map((s,i)=><li key={s.key} className="rounded-ctl border border-line p-3 text-sm"><strong>{i+1}. {s.label}</strong><p className="text-xs text-ink-mute">{s.detail} · example {s.status}</p></li>)}</ol></Group></PanelBody><PanelFooter secondary={<Button onClick={back}>Back to setup</Button>} primary={<Button onClick={close}>Close</Button>}/></>;
 if(previewing&&unsupported)return <><PanelHeader variant="task" title="Setup preview" subtitle={item.title} onBack={back}/><PanelBody className="space-y-5 pt-5"><Group title={<span className="flex items-center gap-2"><ServiceMark kind={item.mark}/>{item.title}</span>}><Row name="Draft status">Not added</Row><Row name="Hosting provisioned">None</Row><p className="text-sm text-ink-mute">{item.id==="private-api"?"A route-less web service is not a private networking guarantee. Private visibility is not configured by this backend.":"There is no manifest resource kind for this item yet. No substitute was created."}</p></Group></PanelBody><PanelFooter secondary={<Button onClick={back}>Back</Button>} primary={<Button onClick={()=>route.open("add-service",{category:params.category,q:params.q})}>Browse services</Button>}/></>;
 return <><PanelHeader variant="task" title="Service setup" subtitle={[p.selectedEnv?.name,p.selectedEnv?.region].filter(Boolean).join(" · ")} onBack={back}/>
 <PanelBody className="space-y-5 pt-4"><Group title={<span className="flex items-center gap-2"><ServiceMark kind={item.mark}/>{item.title}</span>} action={<span className="text-xs">{estimate?.billedSeparately?"Billed separately":estimate?.monthlyUsd!=null?money(estimate.monthlyUsd,{perMonth:true,sign:true}):""}</span>}><p className="text-sm text-ink-mute">{external?"Reference an existing PostgreSQL database without provisioning or taking ownership of it. Other database engines are not supported.":item.desc+"."}</p></Group>
 {unsupported?<><Group title="Setup preview"><p className="text-sm text-ink-mute">This capability is not supported by the current manifest. You can explore setup without modifying the project.</p></Group></>:<>
 {item.id==="postgresql"&&<Group title="Database options"><Field label="PostgreSQL version"><SegmentedControl value={version} onChange={setV} label="Version" block appearance="raised" options={["16","17"].map(v=>({value:v,label:"PostgreSQL "+v}))}/></Field><Field label="Storage"><SegmentedControl value={storage} onChange={setGB} label="Storage" block appearance="raised" options={["20","40"].map(v=>({value:v,label:v+" GiB"}))}/></Field></Group>}
 <Group title={isRes?"Connection":"Source"}>{isRes&&<Field label="Connect to"><Select value={bind} onChange={e=>setBind(e.target.value)} options={[{value:"",label:"None"},...p.project.workingManifest.services.map(s=>({value:s.id,label:s.name}))]}/></Field>}
 {(external||!isRes)&&<Field label={external?"Provider resource identifier (not a password)":repo?"GitHub repository":"Container image"}><Input mono value={source} onChange={e=>setSource(e.target.value)} placeholder={external?"Database identifier":repo?"org/repository":"ghcr.io/org/app:tag"}/></Field>}{repo&&<Field label="Branch"><Input mono value={ref} onChange={e=>setRef(e.target.value)}/></Field>}{external&&<Button size="sm" onClick={()=>{void test.run(p.selectedEnvId,item.id);route.set({view:"test"})}}>Preview connection test</Button>}</Group>
 <details><summary className="cursor-pointer py-2 text-sm font-semibold">Advanced settings</summary><div className="space-y-3 py-2"><Field label="Name"><Input value={name} onChange={e=>setName(e.target.value)}/></Field><Field label="Size"><Select value={size} options={["nano","small","standard","performance"].map(v=>({value:v,label:v}))} onChange={e=>setSize(e.target.value)}/></Field>{item.kind==="web"&&<Field label="Port"><Input type="number" value={port} onChange={e=>setPort(e.target.value)}/></Field>}{item.kind==="cron"&&<Field label="Cron schedule"><Input mono value={sched} onChange={e=>setSched(e.target.value)}/></Field>}</div></details></>}
 <Group title="Monthly estimate"><Row name="Catalog estimate"><span title={estimate?.label}>{estimate?.billedSeparately?"Billed separately":estimate?.monthlyUsd!=null?money(estimate.monthlyUsd,{perMonth:true,sign:true})+(estimate.simulated?" · simulated, not billed":" est."):"Not available"}</span></Row><p className="text-xs text-ink-mute">This estimates the default size. Review your configured estimate before staging; adding to the draft does not deploy.</p></Group></PanelBody>
 <PanelFooter secondary={<Button onClick={close}>Cancel</Button>} primary={unsupported?<Button onClick={()=>route.set({view:"preview"})}>Preview setup</Button>:<Stage action={isRes?"system.addResource":"system.addService"} input={input} label="Add to draft" disabled={!!reason} reason={reason} onDone={()=>route.open("review")}/>}/></>;
}
export default function ServiceSetup(props:PanelProps){const item=catalogItems.find(i=>i.id===props.params.item);const route=usePanelRoute();if(!item)return <><PanelHeader variant="task" title="Service setup" onBack={()=>route.open("add-service")}/><PanelBody className="pt-6"><p className="text-sm">Choose a service from the catalog to start a draft.</p><Button onClick={()=>route.open("add-service")}>Browse services</Button></PanelBody></>;return <Setup key={item.id} item={item} {...props}/>;}
