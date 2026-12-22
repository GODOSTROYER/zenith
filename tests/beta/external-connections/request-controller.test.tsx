/** Actual service-scoped Settings adapter + real separate request/confirm controls. Only the GET/POST transport is modeled. */
import {act} from "react";
import {afterEach,describe,expect,it,vi} from "vitest";
import {ScopedExternalRequest} from "@/app/(product)/p/[slug]/settings/external-request-control";
import {ExternalConnectionPlanEntry} from "@/app/(product)/p/[slug]/settings/external-connection-plan";
import {button,click,flush,mount,rerender,text} from "../../screens/platform/render";
import type {OrderRecord,RequestProfile} from "@/lib/view/external-request-wire";
const bound={workspaceId:"w1",principalId:"person1",projectId:"p1",serviceId:"web",environmentId:"e1"},profile:RequestProfile="postgres-direct",a="DATABASE_URL",b="POSTGRES_URL";
const stamp=()=>new Date(Date.now()-1000).toISOString(),token="a".repeat(64);
function model(state:OrderRecord["state"]="requested",selectedKeys=[a],id="11111111-1111-4111-8111-111111111111"):OrderRecord{
  return {requestId:id,profile,selectedKeys,state,version:state==="requested"?1:2,requestedAt:stamp(),updatedAt:stamp(),canWithdraw:state==="requested",effect:"none",setup:"metadata-missing",keyStates:selectedKeys.map(key=>({key,state:"metadata-present"}))};
}
function network(initial:OrderRecord|null=null){
 const records=new Map<string,OrderRecord>();if(initial)records.set(initial.requestId,initial);
 const writes:{operation:string;requestId:string;selectedKeys?:string[];proposalToken?:string;expectedVersion?:number}[]=[],state={drop:"" as ""|"before"|"after",request:true,keys:true,spoof:false,keySets:[[a],[b]],stale:false};
 let last=initial;
 const f=vi.fn(async (url:string,opt:RequestInit)=>{
  expect(opt.credentials).toBe("same-origin");expect(opt.redirect).toBe("error");expect(opt.cache).toBe("no-store");expect(opt.mode).toBe("same-origin");
  expect(new Headers(opt.headers).get("x-zenith-workspace")).toBe(bound.workspaceId);const u=new URL(url,"https://fixture.test");
  expect(u.origin).toBe("https://fixture.test");expect(u.pathname).toBe("/api/projects/p1/external-connection-requests");
  const reply=(extra:Record<string,unknown>)=>Response.json({ok:true,scope:state.spoof?{...bound,principalId:"another"}:bound,profile,requestEnabled:state.request,...extra});
  if(opt.method==="GET"){
   expect(opt.body).toBeUndefined();const v=u.searchParams.get("view");
   if(v==="keys")return state.keys?reply({view:v,eligibleKeySets:state.keySets}):Response.json({ok:false,code:"source_unconfirmed"},{status:409});
   if(v==="status"){const id=u.searchParams.get("requestId");return reply({view:v,request:id?records.get(id)??null:last});}
   const keys=u.searchParams.getAll("key");return reply({view:v,proposal:{selectedKeys:keys,profile,expiresAt:new Date(Date.now()+55_000).toISOString(),proposalToken:token,effect:"none",setup:"metadata-missing",keyStates:keys.map(key=>({key,state:"metadata-present"}))}});
  }
  expect(opt.method).toBe("POST");const p=JSON.parse(String(opt.body));writes.push(p);
  if(state.drop==="before"){state.drop="";throw Error("untrusted detail");}
  if(state.stale)return Response.json({ok:false,code:"stale_proposal"},{status:409});
  if(p.operation==="submit")last=records.get(p.requestId)??model("requested",p.selectedKeys,p.requestId);
  else last={...records.get(p.requestId)!,state:"withdrawn",version:2,canWithdraw:false,updatedAt:stamp()};
  records.set(last.requestId,last);
  if(state.drop==="after"){state.drop="";throw Error("untrusted detail");}
  return reply({view:"status",request:last});
 });vi.stubGlobal("fetch",f);return {f,state,writes,records,addOpen(r:OrderRecord){records.set(r.requestId,r);last=r;},setTerminal(id:string){last=model("operator-reviewed",records.get(id)!.selectedKeys,id);records.set(id,last);}};
}
const view=(scope=bound)=><ScopedExternalRequest scope={scope} slug="portfolio" profile={profile} serviceLabel="Portfolio" environmentLabel="Staging"/>;
const press=async(h:HTMLElement,label:string)=>{click(button(h,label));await flush();};
const select=(el:HTMLSelectElement,val:string)=>{act(()=>{el.value=val;el.dispatchEvent(new Event("change",{bubbles:true}));});};
async function prepare(h:HTMLElement,key=a){
 await press(h,"View request options");select(h.querySelector("select")!,key);await press(h,"Prepare review request");
}
async function submit(h:HTMLElement,another=false){await press(h,another?"Request another review":"Request operator review");await press(h,"Save review request");}
afterEach(()=>{vi.unstubAllGlobals();});
describe("external request ledger controls",()=>{
 it("opens the real Settings planner without effects; explicit read and second confirmation required for a durable request or withdrawal",async()=>{
  const {f,writes}=network();const h=mount(<ExternalConnectionPlanEntry workspaceId="w1" principalId="person1" projectId="p1" projectSlug="portfolio" environmentId="e1" environmentName="Staging" role="admin" signed services={[{id:"web",name:"Portfolio"}]}/>);
  await press(h,"Open connection plan");select(h.querySelectorAll("select")[1],profile);expect(f).not.toHaveBeenCalled();
  await press(h,"View request options");const zone=h.querySelector<HTMLElement>('[aria-label="External operator review"]')!;
  select(zone.querySelector("select")!,a);await press(zone,"Prepare review request");expect(writes).toEqual([]);expect(text(zone)).toContain("No provider connection is tested");
  expect(zone.querySelector("input,textarea,form")).toBeNull();expect(zone.innerHTML).not.toContain(token);expect(text(zone)).not.toContain("connected successfully");
  await press(zone,"Request operator review");expect(writes).toEqual([]);await press(zone,"Cancel");expect(writes).toEqual([]);
  await submit(zone);expect(writes).toHaveLength(1);expect(writes[0]).toMatchObject({operation:"submit",environmentId:"e1",serviceId:"web",profile,selectedKeys:[a],proposalToken:token});
  expect(Object.keys(writes[0]).sort()).toEqual(["environmentId","operation","profile","proposalToken","requestId","selectedKeys","serviceId"].sort());expect(text(zone)).toMatch(/request recorded/i);
  await press(zone,"Withdraw review request");expect(writes).toHaveLength(1);await press(zone,"Confirm withdrawal");expect(writes[1]).toMatchObject({operation:"withdraw",requestId:writes[0].requestId,expectedVersion:1});expect(text(zone)).toContain("Request withdrawn");
 });
 it.each(["before","after"] as const)("reconciles a lost acknowledgment %s writing without allocating a new UUID or repeating a POST on its own",async(drop)=>{
  const {state,writes}=network();state.drop=drop;const h=mount(view());await prepare(h);await submit(h);
  expect(text(h)).toMatch(/response was not confirmed/i);expect(text(h)).not.toContain("untrusted detail");expect(writes).toHaveLength(1);const original={...writes[0]};
  await press(h,"Check saved request");expect(writes).toHaveLength(1);
  if(drop==="before"){expect(text(h)).not.toContain("Request recorded");await press(h,"Retry the same submission");expect(writes).toHaveLength(2);expect(writes[1]).toEqual(original);}
  expect(text(h)).toContain("Request recorded");expect(JSON.stringify(h.innerHTML)).not.toContain(token);
 });
 it.each(["withdrawn","operator-reviewed"] as const)("keeps %s A as history and lets the admin record a genuinely new B with new UUID",async(status)=>{
  const prior=model(status);const {writes}=network(prior);const h=mount(view());await prepare(h,b);
  expect(text(h)).toMatch(/withdrawn|reviewed by an operator/i);expect(text(h)).toContain(a);expect(text(h)).toContain(b);expect(writes).toHaveLength(0);
  await submit(h,true);expect(writes).toHaveLength(1);expect(writes[0].selectedKeys).toEqual([b]);expect(writes[0].requestId).not.toBe(prior.requestId);
 });
 it.each(["withdrawn","operator-reviewed"] as const)("defaults to the sole current source key and preserves the %s order after its old key disappeared",async(status)=>{
  const prior=model(status,[a]);const harness=network(prior);harness.state.keySets=[[b]];const h=mount(view());
  await press(h,"View request options");const picker=h.querySelector("select")!;
  expect([...picker.options].map(x=>x.value)).toEqual(["",b]);expect(picker.value).toBe(b);
  expect(text(h)).toContain("Keys on the previous request: "+a);expect(harness.writes).toHaveLength(0);
  await press(h,"Prepare review request");expect(harness.writes).toHaveLength(0);
  await submit(h,true);expect(harness.writes).toHaveLength(1);expect(harness.writes[0].selectedKeys).toEqual([b]);expect(harness.writes[0].requestId).not.toBe(prior.requestId);
 });
 it("discards a new B proposal and shows the real concurrent open A order with its own keys",async()=>{
  const hns=network();const h=mount(view());await press(h,"View request options");select(h.querySelector("select")!,b);
  hns.addOpen(model("requested",[a]));await press(h,"Prepare review request");
  expect(text(h)).toContain("open request already exists");expect(text(h)).toContain("Request recorded");expect(text(h)).toContain(a);expect(text(h)).not.toContain("Save review request");expect(hns.writes).toHaveLength(0);
 });
 it("allocates a distinct request ID after a separately reviewed prior same-key request",async()=>{
  const harness=network();const h=mount(view());await prepare(h);await submit(h);const old=harness.writes[0].requestId;
  harness.setTerminal(old);await press(h,"Reload request status");await press(h,"Prepare review request");await submit(h,true);
  expect(harness.writes).toHaveLength(2);expect(harness.writes[1].requestId).not.toBe(old);
 });
 it("uses a known existing record even when new source has become unavailable or filings paused; never offers new writes without a correctly scoped reply",async()=>{
  const current=model();const {state,writes}=network(current);state.keys=false;state.request=false;const h=mount(view());await press(h,"View request options");
  expect(text(h)).toContain("Request recorded");expect(text(h)).not.toContain("Prepare review request");await press(h,"Withdraw review request");expect(writes).toEqual([]);await press(h,"Confirm withdrawal");expect(text(h)).toContain("Request withdrawn");
  state.spoof=true;await press(h,"Reload request status");expect(text(h)).not.toMatch(/Request withdrawn|Request recorded/);expect(text(h)).toMatch(/record could not be checked/);
  rerender(h,view({...bound,principalId:"other"}));expect(text(h)).not.toContain("Request withdrawn");expect(text(h)).toContain("View request options");expect(writes).toHaveLength(1);
 });
 it("withholds stale proposals and never claims success, calls a provider or automatically repeats after any rejection",async()=>{
  const {state,writes}=network();state.stale=true;const h=mount(view());await prepare(h);await submit(h);
  expect(writes).toHaveLength(1);expect(text(h)).toContain("proposal changed or expired");expect(text(h)).not.toContain("Request recorded");await press(h,"Reload request status");expect(writes).toHaveLength(1);
 });
});
