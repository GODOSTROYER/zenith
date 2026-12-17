import { describe, it, afterEach, expect, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ApprovalScreen } from "@/app/(product)/p/[slug]/draft/approval/approval-screen";
import { RestoreScreen } from "@/app/(product)/p/[slug]/plan/drift/restore/restore-screen";

const state=vi.hoisted(()=>({
  policy:true,role:"editor",node:"a",field:"env:LOG_LEVEL", run:vi.fn(async()=>undefined),push:vi.fn(),
  request:vi.fn(async()=>({ok:true,data:{status:"awaiting_approval",deploymentId:"pending-1"}})),
}));
vi.mock("next/link",()=>({default:({children,...p}:React.ComponentProps<"a">)=><a {...p}>{children}</a>}));
vi.mock("next/navigation",()=>({useRouter:()=>({push:state.push}),useSearchParams:()=>new URLSearchParams({node:state.node,field:state.field})}));
vi.mock("@/components/screens/use-stub",()=>({
  useStubAction:()=>({run:state.run,pending:false,last:undefined}),
  useStubRead:()=>({data:{costDeltaUsd:0},loading:false}),
}));
vi.mock("@/components/screens/use-run-action",()=>({useRefreshAfterAction:()=>()=>{}}));
vi.mock("@/lib/client/team-access-approvals",()=>({requestDeploymentApproval:state.request}));
vi.mock("@/components/shell/shell-context",()=>({useShell:()=>({catalog:[],boot:{role:state.role}}),requiredRoleOf:(_a:never,_b:string,c:string)=>c}));
vi.mock("@/components/shell/project-context",()=>({useProjectData:()=>({deployments:[]})}));
vi.mock("@/components/shell/use-project-href",()=>({useProjectHref:()=>(p:string)=>`/p/test/${p}?env=prod`}));
vi.mock("@/components/screens/project-data",()=>({useSelectedEnv:()=>({env:{id:"prod",name:"production",deployedRevisionId:"r1"}})}));
vi.mock("@/lib/client/plan-release-drift",()=>({useEnvironmentDrift:()=>({loading:false,refresh:vi.fn(),data:{
  items:[{kind:"changed",nodeId:"a",nodeName:"Service A",nodeKind:"web",detail:"Live configuration differs.",fields:[{field:"env:LOG_LEVEL",observed:"warn",expected:"info"}]}],
  revision:{id:"r1",number:3},provider:{id:"sandbox",displayName:"Sandbox"},simulated:true,
}})}));
vi.mock("@/app/(product)/p/[slug]/draft/readiness/_shared/use-release",()=>({useRelease:()=>({
  role:state.role,envName:"Production",env:{id:"prod",connectionId:"sandbox",deployedRevisionId:"r2",policies:{approvalRequired:state.policy}},projectId:"p",changeCount:1,
  href:(part:string)=>`/p/test/${part}?env=prod`,data:{manifestHash:"aaaaaaaa",project:{name:"Test project",origin:{type:"blank"}}},
  boot:{user:{name:"Alex"},auth:{configured:true},workspace:{id:"w"},connections:[{id:"sandbox",workspaceId:"w",provider:"sandbox",status:"healthy"}]},
  estimate:{current:"$10/mo",after:"$12/mo",simulated:false},step:{current:2},
  rows:[{key:"svc",name:"My API",target:"Node.js",what:"Updated service",price:"$12/mo"}],
})}));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT=true;
let root:Root|undefined;let host:HTMLElement|undefined;
function render(el:React.ReactElement){host=document.createElement("div");document.body.append(host);root=createRoot(host);act(()=>root!.render(el));return host;}
afterEach(()=>{act(()=>root?.unmount());host?.remove();root=undefined;host=undefined;state.policy=true;state.role="editor";state.node="a";state.field="env:LOG_LEVEL";vi.clearAllMocks();});
describe("dedicated release review and restore routes",()=>{
  it("renders actual requester and costs, pins the draft, and follows a saved approval-only request",async()=>{
    const el=render(<ApprovalScreen/>);
    expect(el.textContent).toContain("Alex");expect(el.textContent).toContain("Not recorded");expect(el.textContent).toContain("$12/mo");
    const btn=Array.from(el.querySelectorAll("button")).find(x=>x.textContent?.includes("Request approval"))!;
    await act(async()=>btn.click());
    expect(state.request).toHaveBeenCalledExactlyOnceWith("p","prod",{reviewedManifestHash:"aaaaaaaa",reviewedRevisionId:"r2",reviewedConnectionId:"sandbox"});
    expect(state.run).not.toHaveBeenCalled();
    expect(state.push).toHaveBeenCalledWith("/p/test/deploys/pending-1?env=prod");
  });
  it("never substitutes a deployment on environments without an approval policy",()=>{
    state.policy=false;const el=render(<ApprovalScreen/>);
    expect(el.querySelector("button:disabled")).toBeTruthy();
    expect(el.textContent).toContain("doesn't require approval");expect(state.request).not.toHaveBeenCalled();expect(state.run).not.toHaveBeenCalled();
  });
  it("renders the selected real drift fields without inventing a price or a mutating action",()=>{
    const el=render(<RestoreScreen/>);
    expect(el.textContent).toContain("Service A");expect(el.textContent).toContain("warn");expect(el.textContent).toContain("info");
    expect(el.textContent).toContain("Not estimated");
    expect(el.textContent).toContain("This comparison does not change your draft or running resources");
    expect(el.querySelector('[data-stub-id="drift.previewRestore"]')).toBeNull();
    expect(el.textContent).not.toContain("Restore setting");
    expect(state.run).not.toHaveBeenCalled();
  });
  it("offers no restore write when a bookmarked field no longer differs",()=>{
    state.field="nonexistent";const el=render(<RestoreScreen/>);expect(el.textContent).toContain("No matching difference");
    expect(el.textContent).not.toContain("Restore setting");expect(state.run).not.toHaveBeenCalled();
  });
  it("offers the same read-only comparison to a viewer",()=>{
    state.role="viewer";const el=render(<RestoreScreen/>);
    expect(el.textContent).toContain("Back to drift");
    expect(el.textContent).not.toContain("Restore setting");
    expect(state.run).not.toHaveBeenCalled();
  });
});
