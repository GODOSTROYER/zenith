/** Genuine Settings → EnvironmentsSection → edit target → review (compatibility route).
 * The beta application already routes to its distinct scoped cloud-account picker.
 * Only local state and reviewed action transports are exercised, never AWS/IAM or deployments. */
import {act} from "react";
import reviewedPlan from "../fixtures/environment-target-change-reviewed-plan-v3.json";
import {afterEach,beforeEach,describe,it,expect,vi} from "vitest";
import type {CloudConnection,Environment} from "@/lib/domain/types";
import {EnvironmentsSection} from "@/app/(product)/p/[slug]/settings/environments";
import {captureReviewFragment} from "../capture-review-fragment";
import {mount,rerender,click,flush,text} from "../../screens/platform/render";

const {state,plan,execute,refresh}=vi.hoisted(()=>({state:{role:"admin" as "admin"|"viewer",ws:"studio-ws",project:"proj-portfolio",current:"account-original",revoked:false,
  removed:false,stale:false,reorder:false,beta:false,landed:false},plan:vi.fn(),execute:vi.fn(),refresh:vi.fn()}));
const provider={id:"aws",displayName:"Amazon Web Services",tagline:"",availability:"available",regions:[{id:"us-east-1",label:"US East"}]} as const;
const receipt="d".repeat(64);
const id="env-staging",oldId="account-original",proposed="account-next";
function saved(key:string,label:string,mod:Partial<CloudConnection>={}):CloudConnection{return {id:key,label,provider:"aws",workspaceId:state.ws,region:"us-east-1",status:"healthy",
  createdAt:"2026-01-01T00:00:00Z",lastCheckedAt:"2026-12-20T08:30:00Z",grantedPermissions:[],...mod};}
function conn(){
  const a=saved(oldId,"Studio AWS"), b=saved(proposed,"Portfolio AWS",{...(state.revoked?{revokedAt:"2026-12-21T08:30:00Z"}:{}),...(state.stale?{status:"degraded"}:{})}),
    c=saved("account-spare","Canary AWS"), foreign=saved("account-foreign","Other workspace row",{workspaceId:"other-workspace"});
  return [...(state.reorder?[c,b,a]:[a,b,c]),foreign].filter(x=>!(state.removed&&x.id===proposed));
}
function env():Environment{return {id,projectId:state.project,class:"staging",name:"Staging",region:"us-east-1",connectionId:state.current,
  baseDomain:"staging.portfolio.example",...(state.landed ? {deployedRevisionId:"rev-five"} : {}),policies:{approvalRequired:false,allowStatefulDeletion:false},createdAt:"2026-01-01T00:00:00Z"};}
const shell=()=>({catalog:[],boot:{role:state.role,workspace:{id:state.ws},user:{id:"operator"},projects:[{workspaceId:state.ws,id:state.project,name:"Portfolio",slug:"portfolio"}],environments:[env()]},refresh});
vi.mock("@/components/shell/shell-context",async original=>({...await original<object>(),useShell:()=>shell(),useShellOptional:()=>shell()}));
vi.mock("@/components/shell/project-context",async original=>({...await original<object>(),useProjectDataOptional:()=>null}));
vi.mock("next/navigation",()=>({usePathname:()=>"/p/portfolio/settings",useRouter:()=>({push:vi.fn()}),useSearchParams:()=>new URLSearchParams("env=env-staging")}));
vi.mock("@/lib/client/api",async original=>({...await original<object>(),planAction:plan,executeAction:execute,
  useJson:(url:string|null)=>{if(url==="/api/health/env-staging?rev=rev-five")return {data:{state:"unavailable",environmentId:id,revisionId:"rev-five",simulated:false},loading:false,refresh};if(url)throw Error("No provider or unrelated source lookup in this fixture.");return {loading:false,refresh};}}));
function route() {const mapped=new Map([[provider.id,{...provider,regions:[...provider.regions]}]]);
  return <EnvironmentsSection projectId={state.project} projectSlug="portfolio" workspaceId={state.ws} awsOnly={state.beta} connectionsLoaded
    environments={[env()]} revisions={state.landed ? [{id:"rev-five",number:5,message:"Reviewed fixture",author:{id:"operator",type:"user",name:"Operator"},createdAt:"2026-01-01T01:00:00Z"}] : []} deployments={[]} connections={conn()} providerById={mapped} role={state.role} refresh={refresh}/>;}
const byButton=(e:ParentNode,r:RegExp)=>[...e.querySelectorAll<HTMLButtonElement>("button")].find(b=>r.test(b.getAttribute("aria-label")??text(b)));
const opts=()=>[...document.querySelectorAll<HTMLElement>('[role="option"]')];
const selected=(f:HTMLElement)=>f.querySelector<HTMLButtonElement>('[role=combobox]')!;
const confirm=(d:HTMLElement)=>byButton(d,/^use this account$/i)!;
const preview=(f:HTMLElement)=>byButton(f,/^review target change$/i)!;
const dialog=()=>document.querySelector<HTMLElement>('[role=dialog]');
function form(host:HTMLElement) {const f=[...host.querySelectorAll<HTMLFormElement>('form')].find(x=>x.querySelector('[role=combobox]') && x.getAttribute("aria-label")?.match(/target/));expect(f).toBeTruthy();return f!;}
function opened(){const host=mount(route());const button=byButton(host,/^change (?:next )?deploy(?:ment)? target$/i);expect(button?.disabled).toBe(false);click(button!);return {host,f:form(host)};}
const roll=(host:HTMLElement)=>rerender(host,route());
const key=(el:HTMLElement,k:string)=>act(()=>el.dispatchEvent(new KeyboardEvent("keydown",{key:k,bubbles:true,cancelable:true})));
function choose(f:HTMLElement,name:RegExp) {click(selected(f));const o=opts().find(x=>name.test(text(x)));expect(o).toBeTruthy();click(o!);}
const fresh=()=>({...reviewedPlan,reviewedTargetChange:{token:receipt,current:{label:"Studio AWS",region:"us-east-1"},proposed:{label:"Portfolio AWS",region:"us-east-1"}}});
beforeEach(()=>{Object.assign(state,{role:"admin",ws:"studio-ws",project:"proj-portfolio",current:oldId,revoked:false,removed:false,stale:false,reorder:false,beta:false,landed:false});plan.mockReset().mockResolvedValue(fresh());
  execute.mockReset().mockResolvedValue({ok:true,summary:"Target updated"});refresh.mockClear();vi.stubGlobal("fetch",vi.fn(()=>{throw Error("No live access");}));});
afterEach(()=>vi.unstubAllGlobals());

describe("change only the next deployment target from project settings",()=>{
  it("opening or tabbing past the picker never chooses an initial alternative or submits a review",()=>{
    const {host,f}=opened();expect(text(f)).toMatch(/current|saved target/i);expect(text(f)).toContain("Studio AWS");expect(text(f)).not.toContain("Other workspace row");
    const cb=selected(f);expect(preview(f).disabled).toBe(true);click(cb);expect(cb.getAttribute("aria-expanded")).toBe("true");key(cb,"ArrowDown");key(cb,"Tab");
    expect(cb.getAttribute("aria-expanded")).toBe("false");expect(text(cb)).not.toMatch(/Canary AWS|Portfolio AWS/);
    state.reorder=true;roll(host);expect(preview(form(host)).disabled).toBe(true);expect(plan).not.toHaveBeenCalled();expect(execute).not.toHaveBeenCalled();
  });
  it("preserves withdrawn proposed account visibly, links to scoped repair and does not relabel the current target",()=>{
    const {host,f}=opened();choose(f,/Portfolio AWS/);expect(preview(f).disabled).toBe(false);state.revoked=true;roll(host);const held=form(host);
    expect(text(held)).toMatch(/Studio AWS/);expect(text(held)).toMatch(/revoked|unavailable/i);expect(text(held)).toMatch(/future|next deploy/i);
    expect(text(held)).not.toMatch(/Platform.{0,4}Connections/i);expect(preview(held).disabled).toBe(true);expect(text(selected(held))).not.toMatch(/Canary AWS/);
    const heldControl=selected(held), unavailable=text(heldControl);click(heldControl);key(heldControl,"ArrowDown");key(heldControl,"Tab");
    expect(text(heldControl)).toBe(unavailable);expect(preview(held).disabled).toBe(true);
    const repair=[...held.querySelectorAll<HTMLAnchorElement>("a[href]")].find(a=>/account/i.test(text(a)));
    expect(repair).toBeTruthy();const to=new URL(repair!.href);expect(to.pathname).toMatch(/cloud-accounts/);expect([...to.searchParams.values()]).toContain(id);
    const wrapped=document.createElement("div");wrapped.append(held.cloneNode(true));captureReviewFragment("environment-target-change-unavailable",wrapped);
    expect(plan).not.toHaveBeenCalled();expect(execute).not.toHaveBeenCalled();
  });
  it("after a revocation and reinstatement, even a same-ID record needs an explicit new choice",()=>{
    const {host,f}=opened();choose(f,/Portfolio AWS/);expect(preview(f).disabled).toBe(false);
    state.revoked=true;roll(host);expect(preview(form(host)).disabled).toBe(true);
    state.revoked=false;roll(host);const recovered=form(host);expect(preview(recovered).disabled).toBe(true);
    expect(plan).not.toHaveBeenCalled();expect(execute).not.toHaveBeenCalled();
    click(selected(recovered));const replacement=opts().find(o=>o.getAttribute("aria-disabled")!=="true" && text(o).includes("Portfolio AWS"));
    expect(replacement).toBeTruthy();click(replacement!);expect(preview(recovered).disabled).toBe(false);
  });
  it("does not reinterpret an old deployed revision's missing account evidence as the saved or newly proposed account",()=>{
    state.landed=true;const {host,f}=opened();expect(text(host)).toMatch(/Revision 5/);expect(text(host)).toMatch(/Deployment target not recorded here/i);
    choose(f,/Portfolio AWS/);const stillUnknown=[...host.querySelectorAll("p")].find(p=>text(p).includes("Deployment target not recorded here"));
    expect(stillUnknown).toBeTruthy();expect(text(stillUnknown!)).not.toMatch(/Portfolio AWS|Studio AWS/);
    expect(plan).not.toHaveBeenCalled();expect(execute).not.toHaveBeenCalled();
  });
  it("reviews A → B, not an immediate move, and only the subsequent confirmation may submit the exact reviewed choice",async()=>{
    const {f}=opened();choose(f,/Portfolio AWS/);expect(text(f)).toContain("Studio AWS");expect(text(f)).toContain("Portfolio AWS");
    click(preview(f));await flush();expect(plan).toHaveBeenCalledOnce();const p=plan.mock.calls[0];expect(p[0]).toBe("env.setConnection");
    expect(p[1]).toMatchObject({input:{environmentId:id,connectionId:proposed,reviewTargetChange:true},scope:{projectId:state.project,environmentId:id}});
    const d=dialog()!;expect(d).toBeTruthy();expect(text(d)).toContain("Studio AWS");expect(text(d)).toContain("Portfolio AWS");
    expect(text(d)).toMatch(/future|next deploy/i);expect(confirm(d)?.disabled).toBe(false);expect(execute).not.toHaveBeenCalled();
    await act(async()=>{await new Promise<void>(resolve=>requestAnimationFrame(()=>resolve()));});
    const wrapped=document.createElement("div");wrapped.append(d.cloneNode(true));captureReviewFragment("environment-target-change-review",wrapped);
    click(confirm(d));await flush();expect(execute).toHaveBeenCalledOnce();
    expect(execute.mock.calls[0][1]).toMatchObject({input:{environmentId:id,connectionId:proposed,expectedTargetChangeToken:receipt},scope:{projectId:state.project,environmentId:id}});
  });
  it.each(["removed","revoked","degraded","assignment","role"] as const)("withdraws reviewed association on %s; restoring records does not reopen the former confirmation",async which=>{
    const {host,f}=opened();choose(f,/Portfolio AWS/);click(preview(f));await flush();expect(dialog()).toBeTruthy();
    function flip(on:boolean){if(which==="removed")state.removed=on;if(which==="revoked")state.revoked=on;if(which==="degraded")state.stale=on;
      if(which==="assignment")state.current=on?"account-spare":oldId;if(which==="role")state.role=on?"viewer":"admin";}
    flip(true);roll(host);await flush();expect(dialog()).toBeNull();expect(execute).not.toHaveBeenCalled();
    flip(false);roll(host);await flush();expect(dialog()).toBeNull();expect(plan).toHaveBeenCalledOnce();
  });
  it("cancel and rejected confirmation never change the saved target; retry must re-read a fresh plan",async()=>{
    const {host,f}=opened();choose(f,/Portfolio AWS/);click(preview(f));await flush();click(byButton(dialog()!,/^cancel$/i)!);await flush();
    expect(dialog()).toBeNull();expect(text(form(host))).toContain("Studio AWS");expect(execute).not.toHaveBeenCalled();
    execute.mockResolvedValueOnce({ok:false,summary:"The reviewed target changed.",error:"Review the target again."});click(preview(form(host)));await flush();
    const d=dialog()!;click(confirm(d));await flush();expect(d.textContent).toMatch(/reviewed target changed/i);expect(confirm(d)?.disabled).toBe(true);
    expect(execute).toHaveBeenCalledOnce();click(byButton(d,/^cancel$/i)!);await flush();expect(text(form(host))).toContain("Studio AWS");
  });
});
