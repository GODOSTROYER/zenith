/** Actual Settings environment section → target form → confirmation. No
 * credentials, AWS, SQL or provider calls: only synthetic GET/plan/exec seams. */
import {act} from "react";
import approvedAwsPlan from "../fixtures/environment-create-reviewed-plan-v3.json";
import {beforeEach,afterEach,describe,expect,it,vi} from "vitest";
import type {Environment,CloudConnection} from "@/lib/domain/types";
import {EnvironmentsSection} from "@/app/(product)/p/[slug]/settings/environments";
import {captureReviewFragment,type ReviewFixture} from "../capture-review-fragment";
import {mount,rerender,click,type,flush} from "../../screens/platform/render";

const {plan,execute,reads,refresh,state}=vi.hoisted(()=>({plan:vi.fn(),execute:vi.fn(),reads:vi.fn(),refresh:vi.fn(),
  state:{ids:["a","b"] as string[],revoked:"",role:"admin" as "admin"|"editor"|"viewer",grant:"",failPicker:false,project:"proj-demo",ws:"ws-demo",actor:"person"}}));
const realRole=()=>state.role;
const provider={id:"aws",displayName:"AWS",tagline:"",availability:"available",regions:[{id:"us-east-1",label:"US East"}]} as const;
const sandbox={id:"sandbox",displayName:"Local sandbox",tagline:"",availability:"available",regions:[{id:"local",label:"Local"}]} as const;
const projectId="proj-demo",workspaceId="ws-demo", reviewToken="e".repeat(64);
const names:Record<string,string>={a:"Portfolio AWS",b:"Second AWS",c:"Third AWS"};
function connection(id:string):CloudConnection{return {id,workspaceId:state.ws,provider:"aws",platformConnectionId:"platform-"+id,label:names[id],region:"us-east-1",status:"healthy",
  createdAt:"2026-01-01T00:00:00Z",lastCheckedAt:"2026-12-20T01:20:00Z",grantedPermissions:[],...(state.revoked===id?{revokedAt:"2026-12-21T01:00:00Z"}:{})};}
function safeView(id:string){return {id:"platform-"+id,productId:id,status:state.grant===id?"failed":"verified",region:"us-east-1",accountSuffix:id==="a"?"1111":"2222",eligible:state.grant!==id,
  verifiedAt:"2026-12-20T01:20:00Z"};}
const env:Environment={id:"env1",projectId,name:"launch-demo",class:"staging",region:"us-east-1",connectionId:"a",baseDomain:"stage.example",createdAt:"2026-01-01T00:00:00Z",
  policies:{approvalRequired:false,allowStatefulDeletion:false}};
const shell=()=>({boot:{workspace:{id:state.ws},role:realRole(),user:{id:state.actor},awsPrivateBeta:true,providers:[provider,sandbox],connections:state.ids.map(connection),
  projects:[{id:state.project,workspaceId:state.ws,name:"Studio",slug:"portfolio"}],environments:[env]},catalog:[],refresh});
vi.mock("@/components/shell/shell-context",async original=>({...await original<object>(),useShell:()=>shell(),useShellOptional:()=>shell()}));
vi.mock("@/components/shell/project-context",async original=>({...await original<object>(),useProjectDataOptional:()=>null}));
vi.mock("next/navigation",()=>({useRouter:()=>({push:vi.fn()}),usePathname:()=>"/p/portfolio/settings",useSearchParams:()=>new URLSearchParams("env=env1")}));
vi.mock("@/lib/client/api",async orig=>({...await orig<object>(),planAction:plan,executeAction:execute,useJson:(path:string|null)=>{
  if(!path)return {loading:false,refresh};
  reads(path);
  if(path!=="/api/platform/v1/connections?view=aws-picker&workspace="+state.ws)throw new Error("Unrelated request");
  return {data:state.failPicker?undefined:{workspaceId:state.ws,connections:state.ids.map(safeView)},loading:false,error:state.failPicker?{status:503}:undefined,refresh};
}}));
const btn=(root:ParentNode,re:RegExp)=>[...root.querySelectorAll<HTMLButtonElement>("button")].find(e=>re.test(e.getAttribute("aria-label")??e.textContent?.trim()??""));
const getForm=(host:HTMLElement)=>{const h=[...host.querySelectorAll<HTMLElement>("h2,h3")].find(h=>/^new environment$/i.test(h.textContent?.trim()??""));expect(h).toBeTruthy();return h!.closest<HTMLElement>("section")??h!.parentElement!;};
const byLabel=(form:HTMLElement,re:RegExp)=>{const label=[...form.querySelectorAll("label")].find(e=>re.test(e.textContent?.trim()??""));expect(label).toBeTruthy();
  return document.getElementById(label!.htmlFor)!;};
function formProps() {
  const providers=new Map([provider,sandbox].map(p=>[p.id,{...p,regions:[...p.regions]}]));
  return <EnvironmentsSection workspaceId={state.ws} projectId={state.project} projectSlug="portfolio" awsOnly environments={[env]} revisions={[]} deployments={[]}
    connections={state.ids.map(connection)} providerById={providers} connectionsLoaded role={state.role} refresh={refresh}/>;
}
function start() {const host=mount(formProps());const startButton=btn(host,/^new environment$/i)!;expect(startButton.disabled).toBe(false);click(startButton);return {host,form:getForm(host)}; }
function repaint(host:HTMLElement){rerender(host,formProps());}
const nameField=(f:HTMLElement)=>byLabel(f,/^name\b/i) as HTMLInputElement;
const target=(f:HTMLElement)=>byLabel(f,/^(?:connection|deploy target|target|account)/i);
const review=(f:HTMLElement)=>btn(f,/^review environment$/i)!;
function choose(form:HTMLElement,name:RegExp,label=target) {
  const control=label(form);click(control);
  const item=[...document.querySelectorAll<HTMLElement>('[role="option"]')].find(n=>name.test(n.textContent??""));
  expect(item).toBeTruthy();click(item!);
}
function capture(id:ReviewFixture, live:HTMLElement) {
  // Retain the actual element's CSS/ARIA wrapper without neighbouring
  // environments. No app markup is recreated or changed for the capture.
  const wrapper=document.createElement("div");wrapper.append(live.cloneNode(true));captureReviewFragment(id,wrapper);
}
function buttonText(f:HTMLElement) {return target(f).textContent?.trim()??"";}
const dialog=()=>document.querySelector<HTMLElement>('[role="dialog"]');
beforeEach(()=>{
  Object.assign(state,{ids:["a","b"],revoked:"",role:"admin",grant:"",failPicker:false,project:projectId,ws:workspaceId,actor:"person"});
  plan.mockReset().mockImplementation(async (_action,{input})=>{
    const aws=input.connectionId!=null, targetLabel=aws ? names[input.connectionId] : "Local sandbox", region=aws ? "us-east-1" : "local";
    const display=aws && input.connectionId==="b" && input.class==="staging" ? approvedAwsPlan : {summary:"Review the environment record.",details:[`Target: ${targetLabel} · ${region}.`,`Class: ${input.class}. No deployment.`],warnings:[],costDeltaUsd:0,risk:"low",requiresApproval:false};
    return {...display,reviewedEnvironmentCreate:{name:"launch-demo-2",token:reviewToken,targetLabel,region}};
  });
  execute.mockReset().mockResolvedValue({ok:true,summary:"Environment record created.",data:{environmentId:"new-env",name:"launch-demo-2"}});
  reads.mockClear();refresh.mockClear();vi.stubGlobal("fetch",vi.fn(()=>{throw new Error("No live reads allowed");}));
});
afterEach(()=>vi.unstubAllGlobals());
describe("actual Settings create form, target recovery and separate confirmation",()=>{
  it.each([{ids:[]},{ids:["a"]},{ids:["a","b"]}])("never silently selects a saved AWS connection when list length changes: $ids",({ids})=>{
    state.ids=[...ids];const {host,form}=start();type(nameField(form),"Launch demo");
    expect(buttonText(form)).not.toMatch(/Portfolio AWS|Second AWS/);expect(review(form).disabled).toBe(true);
    state.ids=state.ids.length ? [...state.ids].reverse() : ["a"];repaint(host);
    expect(buttonText(getForm(host))).not.toMatch(/Portfolio AWS|Second AWS/);expect(plan).not.toHaveBeenCalled();expect(execute).not.toHaveBeenCalled();
  });
  it("loads native AWS identity only after opening, and never changes an explicit pick when records reorder",()=>{
    const host=mount(formProps());expect(reads).not.toHaveBeenCalled();click(btn(host,/^new environment$/i)!);
    const f=getForm(host);expect(reads).toHaveBeenCalledWith("/api/platform/v1/connections?view=aws-picker&workspace="+workspaceId);
    type(nameField(f),"Launch demo");choose(f,/second aws/i);
    state.ids=["c","b","a"];repaint(host);expect(buttonText(getForm(host))).toMatch(/second aws/i);
    expect(review(getForm(host)).disabled).toBe(false);expect(plan).not.toHaveBeenCalled();expect(execute).not.toHaveBeenCalled();
  });
  it("keeps a missing choice, name, and class while giving an administrator a read-only repair path",()=>{
    const {host,form}=start();type(nameField(form),"Launch demo");choose(form,/second aws/i);choose(form,/production/i,f=>byLabel(f,/^environment type/i));expect(review(form).disabled).toBe(false);
    state.ids=["a"];repaint(host);const held=getForm(host);
    expect(buttonText(held)).toMatch(/unavailable/i);expect(buttonText(held)).not.toMatch(/portfolio|sandbox/i);
    expect(nameField(held).value).toBe("Launch demo");expect(byLabel(held,/^environment type/i).textContent).toMatch(/production/i);expect(review(held).disabled).toBe(true);
    const repair=[...held.querySelectorAll<HTMLAnchorElement>("a")].find(a=>/workspace accounts|manage.*accounts/i.test(a.textContent??""));
    expect(repair).toBeTruthy();expect(repair!.pathname).toBe("/workspace/cloud-accounts");expect(repair!.target).toBe("_blank");expect(repair!.rel).toMatch(/noopener/);
    capture("environment-create-unavailable",held);expect(plan).not.toHaveBeenCalled();expect(execute).not.toHaveBeenCalled();
  });
  it("requires intentional selection and real review before explicit Create, then discards the successful draft",async()=>{
    const {host,form}=start();type(nameField(form),"Launch demo");choose(form,/second aws/i);
    click(review(form));await flush();const d=dialog()!;expect(d).toBeTruthy();expect(plan).toHaveBeenCalledOnce();
    expect(plan).toHaveBeenCalledWith("env.create",expect.objectContaining({input:expect.objectContaining({projectId,connectionId:"b",reviewCreate:true}),scope:{projectId}}));
    expect(d.textContent).toContain("launch-demo-2");expect(d.textContent).toMatch(/Second AWS/);expect(d.textContent).toMatch(/us-east-1/i);
    await act(async()=>{await new Promise<void>(resolve=>requestAnimationFrame(()=>resolve()));});
    capture("environment-create-review",d);expect(execute).not.toHaveBeenCalled();
    const create=btn(d,/^create environment$/i)!;expect(create.disabled).toBe(false);click(create);await flush();
    expect(execute).toHaveBeenCalledOnce();expect(execute).toHaveBeenCalledWith("env.create",expect.objectContaining({input:expect.objectContaining({expectedCreateToken:reviewToken,connectionId:"b",class:"staging"})}));expect(dialog()).toBeNull();expect(btn(host,/^new environment$/i)).toBeTruthy();
    click(btn(host,/^new environment$/i)!);expect(nameField(getForm(host)).value).toBe("");expect(buttonText(getForm(host))).not.toMatch(/second aws/i);
  });
  it.each(["removed","revoked","native","role"] as const)("cannot confirm or auto-reopen a stale plan on %s",async(which)=>{
    const {host,form}=start();type(nameField(form),"Launch demo");choose(form,/second aws/i);click(review(form));await flush();expect(dialog()).toBeTruthy();
    const change=(on:boolean)=>{if(which==="removed")state.ids=on?["a"]:["a","b"];if(which==="revoked")state.revoked=on?"b":"";
      if(which==="native")state.grant=on?"b":"";if(which==="role")state.role=on?"viewer":"admin";};
    change(true);repaint(host);await flush();expect(dialog()).toBeNull();expect(execute).not.toHaveBeenCalled();
    change(false);repaint(host);await flush();expect(dialog()).toBeNull();expect(plan).toHaveBeenCalledOnce();
    if(which!=="role")expect(nameField(getForm(host)).value).toBe("Launch demo");
  });
  it("does not unfreeze confirmation if a server preview omits its reviewed target",async()=>{
    plan.mockResolvedValueOnce({summary:"Incomplete preview",details:[],warnings:[],costDeltaUsd:0,risk:"low",requiresApproval:false});
    const {form}=start();type(nameField(form),"Launch demo");choose(form,/second aws/i);click(review(form));await flush();
    const d=dialog()!;expect(d.textContent).toMatch(/review again|preview is missing/i);
    expect(btn(d,/^create environment$/i)?.disabled).toBe(true);expect(execute).not.toHaveBeenCalled();
  });
  it("keeping a failed creation never loses the chosen target, typed name or class; retry needs a fresh plan",async()=>{
    execute.mockResolvedValueOnce({ok:false,summary:"The reviewed target changed.",error:"Review again."});
    const {host,form}=start();type(nameField(form),"Launch demo");choose(form,/second aws/i);
    choose(form,/production/i,f=>byLabel(f,/^environment type/i));click(review(form));await flush();const d=dialog()!;
    click(btn(d,/^create environment$/i)!);await flush();expect(d.textContent).toMatch(/reviewed target changed/i);
    expect(execute).toHaveBeenCalledOnce();expect(btn(d,/^create environment$/i)?.disabled).toBe(true);
    click(btn(d,/^cancel$/i)!);const reopened=getForm(host);expect(nameField(reopened).value).toBe("Launch demo");
    expect(byLabel(reopened,/^environment type/i).textContent).toMatch(/production/i);expect(buttonText(reopened)).toMatch(/second aws/i);
    click(review(reopened));await flush();expect(plan).toHaveBeenCalledTimes(2);expect(execute).toHaveBeenCalledOnce();
  });
  it("an editor can choose local rehearsal explicitly, without serializing it as an AWS connection",async()=>{
    state.role="editor";const {form}=start();type(nameField(form),"Launch demo");
    expect(review(form).disabled).toBe(true);choose(form,/local sandbox|local rehearsal/i);click(review(form));await flush();
    const call=plan.mock.calls.at(-1)![1];expect(call.input.reviewCreate).toBe(true);expect(call.input.connectionId).toBeUndefined();
    expect(dialog()!.textContent).toMatch(/local sandbox/i);expect(execute).not.toHaveBeenCalled();
  });
  it("dismissing a review does not deploy, and cancelling the form discards the unsubmitted draft",async()=>{
    const {host,form}=start();type(nameField(form),"Launch demo");choose(form,/second aws/i);click(review(form));await flush();const d=dialog()!;
    const cancel=btn(d,/^cancel$|^close dialog$/i)!;click(cancel);await flush();expect(execute).not.toHaveBeenCalled();expect(nameField(getForm(host)).value).toBe("Launch demo");
    click(btn(getForm(host),/^cancel$/i)!);click(btn(host,/^new environment$/i)!);expect(nameField(getForm(host)).value).toBe("");
  });
});
