import {act} from "react";
import {createRoot, type Root} from "react-dom/client";
import {beforeEach, afterEach, describe, expect, it, vi} from "vitest";
import {FirstService} from "@/app/(product)/p/[slug]/setup/first-service";
const state=vi.hoisted(()=>({role:"admin",auth:true,workspace:"w",user:true,beta:true,hasService:true,badServices:false,missingManifest:false,principal:"u",envProject:"p",query:"add=supabase&env=dev",run:vi.fn()}));
vi.mock("next/link",()=>({default:({children,...props}:React.ComponentProps<"a">)=><a {...props}>{children}</a>}));
vi.mock("next/navigation",()=>({useSearchParams:()=>new URLSearchParams(state.query),useRouter:()=>({push:vi.fn()})}));
vi.mock("@/components/screens/project-data",()=>({useSelectedEnv:()=>({data:{project:{id:"p",workspaceId:"w",slug:"sample",workingManifest:state.missingManifest?undefined:{services:state.badServices?[{id:"app",name:"Web"},{id:"app",name:"Duplicate"},{id:"bad id",name:"Invalid"}]:state.hasService?[{id:"app",name:"Web"}]:[]}},changesets:{},environments:[{id:"dev",projectId:state.envProject}]},env:{id:"dev",projectId:state.envProject,name:"Development"},projectId:"p"})}));
vi.mock("@/components/shell/shell-context",()=>({useShell:()=>({boot:{role:state.role,auth:{configured:state.auth},workspace:{id:state.workspace},user:state.user?{id:state.principal}:undefined,awsPrivateBeta:state.beta}})}));
vi.mock("@/components/shell/use-project-href",()=>({useProjectHref:()=> (view:string, params?:Record<string,string>)=>`/p/sample/${view}${params?`?${new URLSearchParams(params)}`:""}`}));
vi.mock("@/components/screens/use-run-action",()=>({useRefreshAfterAction:()=>vi.fn()}));
vi.mock("@/components/ui/toast",()=>({useToasts:()=>({push:vi.fn()})}));
vi.mock("@/lib/client/setup-first-service",()=>({runInline:state.run,shortHash:()=>"x"}));
(globalThis as {IS_REACT_ACT_ENVIRONMENT?:boolean}).IS_REACT_ACT_ENVIRONMENT=true;
let host:HTMLDivElement,root:Root;
beforeEach(()=>{HTMLElement.prototype.scrollIntoView=vi.fn();Object.assign(state,{role:"admin",auth:true,workspace:"w",user:true,beta:true,hasService:true,badServices:false,missingManifest:false,principal:"u",envProject:"p",query:"add=supabase&env=dev"});state.run.mockReset();host=document.createElement("div");document.body.append(host);root=createRoot(host);});
afterEach(()=>{act(()=>root.unmount());host.remove();});
const draw=()=>act(()=>root.render(<FirstService/>));
const plan=()=>host.querySelector('a[href="/p/sample/settings?env=dev#connections"]');
describe("first-service Supabase planning",()=>{
 it("links the authenticated in-scope admin with an app service to actual project planning, not a fake form",()=>{draw();expect(plan()).not.toBeNull();expect(host.textContent).toContain("Planning does not connect a database");expect(host.querySelector('form[aria-label="Connect Supabase"]')).toBeNull();expect(host.querySelector('input')).toBeNull();expect(state.run).not.toHaveBeenCalled();});
 it("guides an empty project to add an app service first",()=>{state.hasService=false;draw();expect(plan()).toBeNull();expect(host.textContent).toContain("Add an app service from GitHub or a Docker image first");expect(host.querySelector('a[href="/samples/railway/connections"]')).not.toBeNull();});
 it.each([{role:"editor"},{badServices:true},{missingManifest:true},{principal:"not valid"},{auth:false},{user:false},{beta:false},{workspace:"other"},{envProject:"other"},{query:"add=supabase&env=stale"},{query:"add=supabase&env=dev&env=other"}])("holds planning links when scope or admission is missing: %j",changes=>{Object.assign(state,changes);draw();expect(plan()).toBeNull();expect(host.querySelector('a[href="/samples/railway/connections"]')).not.toBeNull();expect(state.run).not.toHaveBeenCalled();});
});

describe("first-service PostgreSQL draft", () => {
  it("only adds a draft resource, without promising provisioning or connecting an existing database", async () => {
    state.query = "add=postgres&env=dev";
    state.run.mockResolvedValue({ ok: true, data: { resourceId: "db" }, summary: "Added to draft" });
    draw();
    expect(host.textContent).toContain("Add a database to the draft");
    expect(host.textContent).toContain("This step does not provision a database or connect an existing one.");
    expect(state.run).not.toHaveBeenCalled();
    const form = host.querySelector('form[aria-label="Add PostgreSQL"]');
    expect(form).not.toBeNull();
    await act(async () => { form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    expect(state.run).toHaveBeenCalledTimes(1);
    expect(state.run).toHaveBeenCalledWith("system.addResource", expect.objectContaining({
      input: { name: "postgres", kind: "postgres", ownership: "managed" }, scope: { projectId: "p" },
    }));
  });
});
