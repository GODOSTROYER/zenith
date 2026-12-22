"use client";
import { useState } from "react";
import { Link2,Network,Plus } from "lucide-react";
import { useProjectData } from "@/components/shell/project-context";
import { useShellOptional } from "@/components/shell/shell-context";
import { usePanelRoute } from "@/components/canvas/use-panel-route";
import { Button } from "@/components/ui/button";
import { PanelBody,PanelHeader,PanelFooter } from "@/components/ui/panel";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/ui/field";
import { CopyButton } from "@/components/ui/copy-button";
import { api,useJson } from "@/lib/client/api";
import type { ClaimAnswer,DomainView,VerifyAnswer } from "@/lib/managed-serving/domain-service";
import type { EnvironmentNetworkStatus } from "@/lib/managed-serving/network-view";
import { hasFreshPublicProbeProof } from "@/lib/managed-serving/public-proof";
import type { DomainProbeResult } from "@/lib/managed-serving/public-probe";
import type { StagingCnameRecord } from "@/lib/managed-serving/staging-cname";
import { StagingRouting } from "./staging-routing";
import { scopedDomain,validDomainName } from "@/lib/view/service-flows-domains";
import type { PanelProps } from "@/components/panels/registry";
import { Ask,Group,NavRow,Row } from "../service/panel-parts";

const certificateCopy=(state:EnvironmentNetworkStatus["wildcardCertificate"]|undefined)=>state==="ready"?"Ready (certificate controller)":state==="not_ready"?"Not ready":state==="missing"?"Not issued":"Not observed";
const probeCopy=(result:DomainProbeResult|null)=>{
 if(!result)return "Not checked";
 switch(result.state){
  case "answered":return "HTTP "+result.httpStatus;
  case "not_configured":return "No approved gateway configured";
  case "not_verified":return "Verify DNS again first";
  case "dns_mismatch":return "DNS does not point exclusively to the approved gateway";
  case "dns_unavailable":return "No public IPv4 DNS answer";
  case "unreachable":return "No verified HTTPS response";
  case "busy":return "Please wait before checking again";
 }
};
function Address({value,copy=true}:{value:string;copy?:boolean}){return <div className="flex min-w-0 items-center justify-between gap-2 rounded-ctl border border-line px-3 py-2"><code className="min-w-0 break-all text-sm">{value}</code>{copy&&<CopyButton value={value} what="address"/>}</div>}
function Domains({params,close}:PanelProps){
 const p=useProjectData(),sh=useShellOptional()?.boot,route=usePanelRoute();const m=p.project.workingManifest;const env=p.selectedEnv;const service=m.services.find(s=>s.id===params.service);
 const routeNode=m.routes.find(r=>r.id===params.route)||m.routes.find(r=>m.bindings.some(b=>b.from===r.id&&b.to===service?.id));
 const provider=env?.target?.provider||sh?.connections?.find(c=>c.id===env?.connectionId)?.provider;
 const managed=provider==="zenith",admin=sh?.role==="admin";const base=env?"/api/platform/v1/environments/"+encodeURIComponent(env.id)+"/domains":null;
 const listing=useJson<{environmentId:string;domains:DomainView[];stagingRouting?:StagingCnameRecord}>(managed?base:null);const liveDomains=listing.data?.environmentId===env?.id?listing.data?.domains??[]:[];
 const network=useJson<EnvironmentNetworkStatus>(managed&&base ? base+"/status"+(service?"?service="+encodeURIComponent(service.id):"") : null);
 const observations=network.data?.environmentId===env?.id ? network.data : undefined;
 const privateAddress=observations?.privateAddress?.serviceId===service?.id ? observations?.privateAddress : null;
 const [probe,setProbe]=useState<DomainProbeResult|null>(null);
 const [probing,setProbing]=useState(false);
 const [host,setHost]=useState(""); const [claim,setClaim]=useState<ClaimAnswer|null>(null);const [verified,setVerified]=useState<VerifyAnswer|null>(null);const [demoHost,setDemo]=useState("");const [busy,setBusy]=useState(false);const [error,setError]=useState("");
 const view=params.view==="connect"||params.view==="add"?"connect":params.view==="manage"||params.view==="custom"?"manage":params.view==="status"||params.view==="verify"?"status":"overview";
 const active=liveDomains.find(d=>d.id===params.domain);const domain=scopedDomain(params.domain,verified?.domain,claim?.domain,active);
 const routing=listing.data?.stagingRouting;
 const stagingRouting=routing && domain && managed && env?.class==="staging" && domain.environmentId===env.id &&
  routing.environmentId===env.id && routing.domainId===domain.id && routing.hostname===domain.hostname &&
  domain.status==="verified" && domain.lastOutcome==="verified" && (domain.state==="serving"||domain.state==="renewal_due") ? routing : null;
 const certificate=domain ? observations?.certificates.find(entry=>entry.hostname===domain.hostname)?.state : undefined;
 const probeForDomain=probe && domain && probe.domainId===domain.id && probe.environmentId===env?.id ? probe : null;
 const canProbe=Boolean(domain && hasFreshPublicProbeProof(domain,Date.now()) && observations?.probeConfigured && admin);
 const testPublic=async()=>{if(!canProbe||!base||!domain||probing)return;setProbing(true);setProbe(null);setError("");
  try{const next=await api<DomainProbeResult>(base+"/probe",{method:"POST",body:JSON.stringify({domainId:domain.id})});setProbe(next)}
  catch{setError("The public HTTPS check could not run. No result was recorded.")}
  finally{setProbing(false)}
 };
 const demo=view==="status"&&params.domain==="example"&&!managed;const heading={overview:"Domains & networking",manage:"Custom domains",connect:"Connect a domain",status:"Domain status"}[view];
 const go=(next:string,domain?:string)=>{setError("");route.set({view:next==="overview"?undefined:next,domain})};
 const back=()=>{if(view==="overview"){if(service)route.open("service",{service:service.id});else close()}else if(view==="status")go("manage");else if(view==="connect")go("manage");else go("overview")};
 const save=async()=>{if(!validDomainName(host)||busy)return;if(!managed){setDemo(host.trim().toLowerCase());go("status","example");return;}if(!admin||!base)return;setBusy(true);setError("");try{const next=await api<ClaimAnswer>(base,{method:"POST",body:JSON.stringify({hostname:host.trim().toLowerCase()})});setClaim(next);setVerified(null);listing.refresh();network.refresh();go("status",next.domain.id);}catch(e){setError(e instanceof Error?e.message:"Could not request a challenge.")}finally{setBusy(false)}};
 const verify=async()=>{if(!base||!admin||!managed||!domain||busy)return;setBusy(true);setError("");try{const next=await api<VerifyAnswer>(base+"/verify",{method:"POST",body:JSON.stringify({domainId:domain.id})});setVerified(next);listing.refresh();network.refresh()}catch(e){setError(e instanceof Error?e.message:"Could not verify this domain.")}finally{setBusy(false)}};
 return <><PanelHeader variant={view==="manage"?"icon":"task"} title={heading} mark={<Link2 size={18}/>} subtitle={[service?.name??p.project.name,env?.name].filter(Boolean).join(" / ")} onBack={back}/>
 <PanelBody className="space-y-6 pt-5">
 {view==="overview"&&<><Group title="Configured route">{routeNode?<><Address value={routeNode.host} copy={false}/><p className="text-xs text-ink-mute">Serving not verified. This hostname is part of the working configuration.</p></>:<p className="text-sm text-ink-mute">No public route is bound to this service.</p>}{managed&&<><Row name="Managed wildcard certificate">{certificateCopy(observations?.wildcardCertificate)}</Row><Row name="Managed gateway">{observations?.gateway==="ready"?"Controller programmed":observations?.gateway==="not_ready"?"Not ready":"Not observed"}</Row></>}</Group><Group title="Custom domain"><p className="text-sm text-ink-mute">Use an address you own. Custom-domain claims belong to the entire environment, not an individual service.</p><NavRow onClick={()=>go("manage")}>Manage domains</NavRow></Group>{service&&<Group title={<span className="flex items-center gap-2"><Network size={16}/>Private network</span>}>
 {privateAddress?<><Address value={privateAddress.host+":"+privateAddress.port}/><p className="text-xs text-ink-mute">Deployed configuration for callers in the same managed Kubernetes namespace. Reachability has not been tested.</p></>:<p className="text-sm text-ink-mute">{network.loading&&managed?"Loading deployed network details…":"No private address is reported for this service and provider."}</p>}
 </Group>}</>}
 {view==="manage"&&<Group title="Choose an address"><p className="text-sm text-ink-mute">{managed?"Select a claim below or connect an additional hostname. The route in your project draft is unchanged. Choosing a primary address and automatic redirects are not supported.":"Custom domains require Zenith-managed hosting. The setup preview makes no DNS or hosting changes."}</p>{managed?(listing.error?<p role="alert">{listing.error.message}</p>:listing.loading&&!listing.data?<p role="status">Loading domains…</p>:liveDomains.length?liveDomains.map(d=><NavRow key={d.id} onClick={()=>go("status",d.id)}>{d.hostname} · {d.state}</NavRow>):<p className="text-sm">No custom domains for this environment.</p>):<span className="rounded-ctl bg-inset px-2 py-1 text-xs">Demo only</span>}<Button size="sm" variant="link" onClick={()=>go("connect")}>Use another hostname ›</Button><Row name="Configured route">{routeNode?.host??"No configured route"}</Row></Group>}
 {view==="connect"&&<><Group title="Domain name"><Field label="Hostname" help="Use a hostname that you control. Wildcards are not supported."><Input mono value={host} placeholder="app.example.com" onChange={e=>setHost(e.target.value)}/></Field><Row name="Destination">{env?.name??"No environment"}</Row></Group><Group title="DNS ownership"><p className="text-sm text-ink-mute">{managed?"Request a TXT challenge, publish it with your DNS provider, then return to verify ownership. The challenge value is shown once.":"Preview only. This environment cannot claim a real domain, issue a certificate, or supply a DNS routing target."}</p>{managed&&!admin&&<p className="text-sm text-warn">Only workspace admins can request or verify a claim.</p>}</Group></>}
 {view==="status"&&(demo?<><Group title={demoHost||"Example domain"}><p className="text-sm text-ink-mute">Demo only: no DNS lookup, certificate, or public access check has run.</p><Row name="Ownership">Not verified</Row><Row name="Certificate">Unknown</Row><Row name="Public access">Not tested</Row></Group></>:domain?<><Group title={domain.hostname}><Row name="Ownership">{domain.state.replaceAll("_"," ")}</Row><Row name="Last checked">{domain.lastCheckedAt?new Date(domain.lastCheckedAt).toLocaleString():"Not yet checked"}</Row><Row name="Certificate">{certificateCopy(certificate)}</Row><Row name="Public HTTPS">{probing?"Checking…":probeCopy(probeForDomain)}</Row>
 {probeForDomain?.state==="answered"&&<p className="text-xs text-ink-mute">Observed from Zenith at {new Date(probeForDomain.checkedAt).toLocaleString()}. This does not confirm application health or which revision answered.</p>}
 {canProbe?<Button size="sm" variant="quiet" busy={probing} onClick={()=>void testPublic()}>Check public HTTPS</Button>:<p className="text-xs text-ink-mute">{observations?.probeConfigured?"An admin can check public HTTPS within 15 minutes of a successful Verify DNS.":"Public HTTPS checks are unavailable: no approved public gateway is configured."}</p>}</Group>
 <StagingRouting record={stagingRouting} />
 <Group title="DNS ownership record"><Row name="Type">TXT</Row><Address value={domain.challengeRecord}/>{claim?.domain.id===domain.id&&claim.challenge?<><p className="text-xs text-ink-mute">Value (shown only now):</p><Address value={claim.challenge.recordValue}/><p className="text-xs text-ink-mute">{claim.challenge.note}</p></>:<p className="text-sm text-ink-mute">For privacy the saved challenge value cannot be read back.</p>}{verified?.domain.id===domain.id&&<p role="status" className="text-sm">{verified.verification.detail}</p>}</Group></>:<p role="status" className="text-sm">{listing.loading?"Loading claim…":"No matching claim in this environment."}</p>)}
 {error&&<p role="alert" className="text-sm text-err">{error}</p>}</PanelBody>
 <PanelFooter start={view==="overview"?<Ask service={service?.id}/>:<Button variant="ghost" onClick={back}>Back</Button>} primary={view==="overview"||view==="manage"?<Button variant="primary" icon={<Plus size={15}/>} onClick={()=>go("connect")}>{view==="overview"?"Add domain":"Set up DNS"}</Button>:view==="connect"?<Button variant="primary" busy={busy} disabled={!validDomainName(host)||(managed&&!admin)} disabledReason={!validDomainName(host)?"Enter a valid non-wildcard hostname.":"Workspace admin required."} onClick={()=>void save()}>{managed?"Request DNS challenge":"Preview setup"}</Button>:domain&&domain.status!=="revoked"?<Button variant="primary" busy={busy} disabled={!managed||!admin} disabledReason="Only a workspace admin can verify DNS." onClick={()=>void verify()}>Verify DNS</Button>:<Button onClick={close}>Done</Button>}/></>;
}
export default function DomainsPanel(props:PanelProps){const p=useProjectData();return <Domains key={p.project.id+":"+p.selectedEnvId+":"+(props.params.service??props.params.route??"")} {...props}/>;}
