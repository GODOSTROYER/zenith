// Actual Settings disclosure: no external addresses, free-form credentials, provider actions or automatic reads.
import {act} from "react";
import {afterEach,describe,expect,it,vi} from "vitest";
import {ExternalConnectionPlanEntry,type ExternalPlanEntryProps} from "@/app/(product)/p/[slug]/settings/external-connection-plan";
import {button,click,flush,mount,rerender,text} from "../screens/platform/render";
const props:ExternalPlanEntryProps={workspaceId:"ws",principalId:"admin",role:"admin",environmentId:"e1",projectId:"p1",environmentName:"Staging",signed:true,services:[{id:"s1",name:"Portfolio"},{id:"s2",name:"Worker"}]};
const scope={workspaceId:"ws",principalId:"admin",projectId:"p1",environmentId:"e1",serviceId:"s1"};
const checked=(p={})=>({profile:"postgres-direct",intent:"attach-existing",status:"binding-records-reviewed",next:"confirm-postgres-mode",evidence:"postgres-tcp-5432-only",recheckBy:new Date(Date.now()+80_000).toISOString(),...p});
const response=(plan:unknown,scopeOverride={})=>Response.json({ok:true,scope:{...scope,...scopeOverride},plan});
function choose(h:HTMLElement,i:number,value:string){const item=h.querySelectorAll("select")[i];act(()=>{item.value=value;item.dispatchEvent(new Event("change",{bubbles:true}));});}
function open(h:HTMLElement){click(button(h,"Open connection plan"));}
function chosen(h:HTMLElement,profile="postgres-direct"){open(h);choose(h,0,"s1");choose(h,1,profile);}
const panel=(p:Partial<ExternalPlanEntryProps>={})=><ExternalConnectionPlanEntry {...props} {...p}/>;
afterEach(()=>{vi.unstubAllGlobals();vi.useRealTimers();});
describe("scoped external dependency planning panel",()=>{
 it("never fetches on render/open/change, only sends exact same-origin identifiers/profile, never user or secrets",async()=>{
  const f=vi.fn().mockResolvedValue(response(checked()));vi.stubGlobal("fetch",f);const h=mount(panel());expect(text(h)).toContain("Nothing is connected or deployed");
  open(h);expect(button(h,"Review saved records").disabled).toBe(true);choose(h,1,"postgres-direct");expect(button(h,"Review saved records").disabled).toBe(true);choose(h,0,"s1");
  expect(h.querySelector("input,textarea,form")).toBeNull();expect(f).not.toHaveBeenCalled();click(button(h,"Review saved records"));await flush();
  expect(f).toHaveBeenCalledTimes(1);const [url,init]=f.mock.calls[0];const parsed=new URL(url,"https://studio.test");
  expect(parsed.pathname).toBe("/api/projects/p1/external-connection-plan");expect(Object.fromEntries(parsed.searchParams)).toEqual({environmentId:"e1",serviceId:"s1",profile:"postgres-direct",intent:"attach-existing"});
  expect(init).toMatchObject({method:"GET",credentials:"same-origin",mode:"same-origin",cache:"no-store",redirect:"error",headers:{"x-zenith-workspace":"ws"}});expect(init.body).toBeUndefined();
  expect(text(h)).toMatch(/Saved binding records reviewed/);expect(text(h)).toContain("do not verify pooling mode or connectivity");expect(h.querySelector("time")?.textContent).toContain("UTC");
  expect(h.querySelector("a[href]")).toBeNull();click(button(h,"Close plan"));expect(text(h)).not.toContain("records reviewed");expect(f).toHaveBeenCalledTimes(1);
 });
 it("describes transaction pooling and creating a resource as held, with no fake save/connect action",async()=>{
  const f=vi.fn().mockResolvedValueOnce(response({profile:"postgres-transaction-pooler",intent:"attach-existing",status:"catalog-only",reason:"profile-not-qualified",next:"inspect-recipe"}))
    .mockResolvedValueOnce(response({profile:"postgres-transaction-pooler",intent:"provision-new",status:"provision-not-offered",reason:"no-provisioner",next:"bring-existing"}));vi.stubGlobal("fetch",f);
  const h=mount(panel());chosen(h,"postgres-transaction-pooler");click(button(h,"Review saved records"));await flush();expect(text(h)).toContain("Not supported for release");
  choose(h,2,"provision-new");expect(text(h)).not.toContain("Not supported for release");expect(f).toHaveBeenCalledTimes(1);
  click(button(h,"Review saved records"));await flush();expect(text(h)).toContain("No resource will be created");expect(text(h)).not.toContain("Saved binding records reviewed");
 });
 it("requires a current known admin and unambiguous safe service choices",()=>{
  const f=vi.fn();vi.stubGlobal("fetch",f);const h=mount(panel({role:"editor"}));expect(text(h)).toBe("");
  for(const p of [{role:"viewer"},{role:undefined},{signed:false},{workspaceId:"bad scope"},{environmentId:""},{principalId:""}]){rerender(h,panel(p));expect(text(h)).toBe("");}
  rerender(h,panel({services:[{id:"s1",name:"CROSS-MIXED"},{id:"s1",name:"DUPLICATE"}]}));open(h);expect(text(h)).toContain("Add a service");expect(h.querySelector("select")).toBeNull();expect(text(h)).not.toContain("CROSS-MIXED");expect(f).not.toHaveBeenCalled();
 });
 it.each(["principal","role","environment","project","service","close"] as const)("aborts and suppresses old records when %s changes while loading",async(kind)=>{
  let resume!:(v:Response)=>void;const f=vi.fn(()=>new Promise<Response>(r=>{resume=r;}));vi.stubGlobal("fetch",f);
  const h=mount(panel());chosen(h);click(button(h,"Review saved records"));expect(f).toHaveBeenCalledOnce();
  const signal=(f.mock.calls as unknown as [string,RequestInit][])[0][1].signal!;
  if(kind==="principal")rerender(h,panel({principalId:"new-admin"}));if(kind==="role")rerender(h,panel({role:"editor"}));
  if(kind==="environment")rerender(h,panel({environmentId:"prod"}));if(kind==="project")rerender(h,panel({projectId:"p2"}));
  if(kind==="service")choose(h,0,"s2");if(kind==="close")click(button(h,"Close plan"));
  expect(signal.aborted).toBe(true);await act(async()=>resume(response(checked())));expect(text(h)).not.toContain("Saved binding records reviewed");expect(f).toHaveBeenCalledOnce();
 });
 it.each(["scope","actor","profile","expired","future","poison"] as const)("never renders a false positive for %s response",async(kind)=>{
  const plan=checked(kind==="profile"?{profile:"postgres-session-pooler"}:kind==="expired"?{recheckBy:new Date(0).toISOString()}:kind==="future"?{recheckBy:new Date(Date.now()+86400000).toISOString()}:kind==="poison"?{unsafe:"DO-NOT-SHOW"}:{});
  vi.stubGlobal("fetch",vi.fn().mockResolvedValue(response(plan,kind==="scope"?{environmentId:"wrong"}:kind==="actor"?{principalId:"other"}:{})));
  const h=mount(panel());chosen(h);click(button(h,"Review saved records"));await flush();expect(text(h)).not.toContain("Saved binding records reviewed");expect(text(h)).not.toContain("DO-NOT-SHOW");
  expect(text(h)).toMatch(kind==="expired"?/review expired/:/Plan unavailable/);
 });
 it("expires a valid receipt when time advances, including a backgrounded window, without probing or issuing a second read",async()=>{
  vi.useFakeTimers({toFake:["Date"]});const t=Date.now();vi.setSystemTime(t);const f=vi.fn().mockResolvedValue(response(checked({recheckBy:new Date(t+45_000).toISOString()})));vi.stubGlobal("fetch",f);
  const h=mount(panel());chosen(h);click(button(h,"Review saved records"));await flush();expect(text(h)).toContain("Saved binding records reviewed");
  vi.setSystemTime(t+46_000);act(()=>{window.dispatchEvent(new Event("focus"));});expect(text(h)).toContain("review expired");expect(text(h)).not.toContain("Saved binding records reviewed");expect(f).toHaveBeenCalledOnce();
 });
});
