/** Actual beta route → native account choice → real plan-first dialog. Both the
 * platform read and the plan/execute transports are local test doubles. */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { captureReviewFragment } from "../capture-review-fragment";
import { mount, rerender, click, flush, text } from "../../screens/platform/render";
import WorkspaceCloudPage from "@/app/(product)/workspace/cloud-accounts/page";
import ProjectCloudPage from "@/app/(product)/p/[slug]/cloud-accounts/page";

const {state, plan, execute, reads} = vi.hoisted(()=>({state:{project:false,requested:"env-stage",role:"admin" as string|null,
  populated:false,secondState:"healthy",secondPlatform:"verified",secondProduct:"cb",legacy:false},plan:vi.fn(),execute:vi.fn(),reads:vi.fn()}));
const work={id:"ws-a",name:"Studio",slug:"studio"}, project={id:"p1",name:"Atlas",slug:"atlas",workspaceId:"ws-a"};
const stageEnv=()=>({id:"env-stage",name:"Staging",projectId:"p1",connectionId:state.legacy?"gcp-old":"ca"});
const entry=(id:string,label:string,status:string)=>({id,label,workspaceId:work.id,provider:"aws",platformConnectionId:"platform-"+id,
  region:"us-east-1",status,grantedPermissions:[],declaredPermissions:[],createdAt:"2026-01-01T00:00:00Z",lastCheckedAt:"2026-12-20T12:00:00Z"});
const view=(id:string,suffix:string,status:string)=>({id:"platform-"+id,productId:id==="cb"?state.secondProduct:id,status,region:"us-east-1",accountSuffix:suffix,
  eligible:status==="verified",verifiedAt:"2026-12-20T12:00:00Z"});
const targetReceipt="b".repeat(64);
const providers=["aws","zenith","azure","gcp","oci"].map(id=>({id,displayName:({aws:"Amazon Web Services",zenith:"Zenith",azure:"Microsoft Azure",gcp:"Google Cloud",oci:"Oracle Cloud"} as Record<string,string>)[id],availability:id==="aws"?"available":"planned",regions:[{id:"us-east-1",label:"US East"}]}));
const boot=()=>({workspace:work,projects:[project],environments:[stageEnv()],role:state.role,providers,
  connections:state.populated ? [entry("ca","Personal AWS","healthy"),entry("cb","Product AWS",state.secondState),
    {...entry("cc","Retired AWS","healthy"),revokedAt:"2026-12-19T12:00:00Z"},
    {id:"gcp-old",workspaceId:work.id,provider:"gcp",label:"Earlier target",status:"healthy",region:"us-east1",grantedPermissions:[]}] : []});
vi.mock("@/lib/beta/profile",async old=>({...await old<object>(),awsPrivateBetaEnabled:()=>true}));
vi.mock("next/navigation",()=>({usePathname:()=>state.project?"/p/atlas/cloud-accounts":"/workspace/cloud-accounts",useSearchParams:()=>new URLSearchParams(state.project && state.requested ? {env:state.requested}:{}),useRouter:()=>({push:vi.fn(),replace:vi.fn()})}));
const shell=()=>({boot:boot(),loading:false,refresh:vi.fn(),catalog:[]});
vi.mock("@/components/shell/shell-context",()=>({useShell:()=>shell(),useShellOptional:()=>shell()}));
vi.mock("@/components/shell/project-context",()=>({useProjectDataOptional:()=>state.project ? {project,selectedEnv:stageEnv(),selectedEnvId:stageEnv().id,environments:[stageEnv()],refresh:vi.fn()} : null}));
vi.mock("@/lib/client/api",async old=>({...await old<object>(),planAction:plan,executeAction:execute,useJson:(path:string)=>{
  reads(path);if(path && !path.startsWith("/api/platform/v1/connections?view=aws-picker&workspace=")) throw Error("Unexpected non-picker read: "+path);
  return {data:{workspaceId:work.id,connections:state.populated?[view("ca","1111","verified"),view("cb","2222",state.secondPlatform),view("cc","3333","revoked")]:[]},loading:false,error:undefined,refresh:vi.fn()};}}));
const action=(root:ParentNode,name:RegExp)=>[...root.querySelectorAll<HTMLButtonElement>("button")].find(e=>name.test(e.getAttribute("aria-label")||text(e)));
const link=(root:ParentNode,name:RegExp)=>[...root.querySelectorAll<HTMLAnchorElement>("a")].find(e=>name.test(e.getAttribute("aria-label")||text(e)));
afterEach(()=>vi.unstubAllGlobals());
beforeEach(()=>{vi.stubGlobal("fetch",vi.fn(()=>{throw Error("No real provider reads or writes are allowed in this fixture.");}));Object.assign(state,{project:false,requested:"env-stage",role:"admin",populated:false,secondState:"healthy",secondPlatform:"verified",secondProduct:"cb",legacy:false});
  reads.mockClear();execute.mockReset().mockResolvedValue({ok:true,summary:"Test assignment reviewed."});
  plan.mockReset().mockResolvedValue({summary:"Change the next deployment target.",warnings:[],details:[],requiredRole:"admin",costDeltaUsd:0,requiresApproval:false,risk:"low",reviewedTargetChange:{token:targetReceipt,current:{label:"Personal AWS",region:"us-east-1"},proposed:{label:"Product AWS",region:"us-east-1"}}});
});

it("fresh workspace separates AWS ownership from upcoming cloud providers and offers one explicit setup route",()=>{
  const host=mount(<WorkspaceCloudPage/>);
  expect(text(host)).toMatch(/AWS hosting|Your AWS account/);expect(text(host)).toMatch(/does not deploy|doesn.t deploy|separate from deploy/i);
  const setup=link(host,/connect your AWS account/i);
  expect(setup?.getAttribute("href")).toMatch(/^\/platform\/connections\/aws(?:\?|$)/);
  const held=action(host,/Zenith.managed AWS/i);expect(held?.disabled).toBe(true);
  expect(held?.closest("ul")?.getAttribute("aria-label") ?? "").not.toMatch(/other providers/i);
  const vendors=host.querySelector('[aria-label="Unavailable providers"]');
  if(vendors) expect(vendors.textContent).not.toMatch(/Zenith.managed/i);
  expect(text(host).match(/Coming soon/gi)?.length).toBe(1);
  expect(action(host,/^Use /)).toBeUndefined();expect(plan).not.toHaveBeenCalled();expect(execute).not.toHaveBeenCalled();
  captureReviewFragment("workspace-aws-ownership",host);
});
it("workspace shows named owned accounts with individually scoped details and Add another; never chooses a project for the user",()=>{
  state.populated=true;const host=mount(<WorkspaceCloudPage/>);
  const product=link(host,/View Product AWS details/i), personal=link(host,/View Personal AWS details/i);
  expect(product?.getAttribute("href")).toContain("/health/cb");expect(personal?.getAttribute("href")).toContain("/health/ca");
  expect(link(host,/Add another AWS account/i)?.pathname).toBe("/platform/connections/aws");
  expect(text(host)).toContain("2222");expect(text(host)).not.toContain("112233442222");
  expect(action(host,/^Use (?:account:? )?Product AWS$/i)).toBeUndefined();expect(plan).not.toHaveBeenCalled();expect(execute).not.toHaveBeenCalled();
});
it("selecting the second named AWS record opens its real review dialog; only a second deliberate confirmation may execute",async()=>{
  Object.assign(state,{project:true,populated:true});const host=mount(<ProjectCloudPage/>);
  expect(plan).not.toHaveBeenCalled();expect(execute).not.toHaveBeenCalled();
  const use=action(host,/^Use (?:account:? )?Product AWS$/i);expect(use?.disabled).toBe(false);captureReviewFragment("project-aws-ownership",host);click(use!);await flush();
  expect(plan).toHaveBeenCalledOnce();
  const expected={input:{environmentId:"env-stage",connectionId:"cb",reviewTargetChange:true},scope:{projectId:"p1",environmentId:"env-stage"}};
  expect(plan).toHaveBeenCalledWith("env.setConnection",expect.objectContaining(expected));
  expect(execute).not.toHaveBeenCalled();
  const dialog=document.querySelector("[role=dialog]") ?? document.querySelector("dialog") ?? document.body;
  expect(text(dialog)).toMatch(/Product AWS/i);const confirm=action(dialog,/^Use this account$/i);expect(confirm?.disabled).toBe(false);
  click(confirm!);await flush();expect(execute).toHaveBeenCalledOnce();
  expect(execute).toHaveBeenCalledWith("env.setConnection",expect.objectContaining({...expected,input:{...expected.input,expectedTargetChangeToken:targetReceipt}}));
});
it.each([{role:"viewer",secondState:"healthy",secondPlatform:"verified",requested:"env-stage"},
  {role:"admin",secondState:"degraded",secondPlatform:"verified",requested:"env-stage"},
  {role:"admin",secondState:"healthy",secondPlatform:"revoked",requested:"env-stage"},
  {role:"admin",secondState:"healthy",secondPlatform:"failed",requested:"env-stage"},
  {role:"admin",secondState:"healthy",secondPlatform:"verified",requested:"stale-env"},
  {role:"admin",secondState:"healthy",secondPlatform:"verified",requested:""},
  {role:"admin",secondState:"healthy",secondPlatform:"verified",secondProduct:"wrong-product",requested:"env-stage"}])("unselectable records or target retain read access but cannot stage an assignment: %o",async scenario=>{
    Object.assign(state,{project:true,populated:true},scenario);const host=mount(<ProjectCloudPage/>);
    const use=action(host,/^Use (?:account:? )?Product AWS$/i);expect(!use||use.disabled).toBe(true);
    const revoked=action(host,/^Use (?:account:? )?Retired AWS$/i);expect(!revoked||revoked.disabled).toBe(true);
    if(use?.disabled)click(use);await flush();expect(plan).not.toHaveBeenCalled();expect(execute).not.toHaveBeenCalled();
});
it("withdraws an open review if its scoped AWS record is revoked before final confirmation",async()=>{
  Object.assign(state,{project:true,populated:true});const host=mount(<ProjectCloudPage/>);
  const use=action(host,/^Use (?:account:? )?Product AWS$/i);expect(use?.disabled).toBe(false);click(use!);await flush();
  expect(plan).toHaveBeenCalledOnce();expect(execute).not.toHaveBeenCalled();
  state.secondPlatform="revoked";rerender(host,<ProjectCloudPage/>);await flush();
  const confirm=action(document.body,/^Use this account$/i);expect(!confirm||confirm.disabled).toBe(true);expect(execute).not.toHaveBeenCalled();
  state.secondPlatform="verified";rerender(host,<ProjectCloudPage/>);await flush();
  expect(action(host,/^Use (?:account:? )?Product AWS$/i)?.disabled).toBe(false);
  const oldReview=action(document.body,/^Use this account$/i);expect(!oldReview||oldReview.disabled).toBe(true);
  expect(plan).toHaveBeenCalledOnce();expect(execute).not.toHaveBeenCalled();
});
it("legacy saved placement is read-only history, not proof of a live workload or another vendor choice",()=>{
  Object.assign(state,{project:true,populated:true,legacy:true});
  const host=mount(<ProjectCloudPage/>), legacy=host.querySelector('[aria-label="Existing target"]');
  expect(legacy?.textContent).toMatch(/existing target.*no new deployments/i);
  expect(legacy?.textContent).toContain("Earlier target");
  expect(legacy?.textContent).not.toMatch(/running|in use|healthy workload/i);
  expect(legacy?.querySelector("button")).toBeNull();expect(plan).not.toHaveBeenCalled();expect(execute).not.toHaveBeenCalled();
});
