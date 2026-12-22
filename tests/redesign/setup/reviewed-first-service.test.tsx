import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { emptyManifest, type Manifest } from "@/lib/domain/types";
import { diffManifests } from "@/lib/domain/graph";
import { ReviewFirstService } from "@/app/(product)/p/[slug]/setup/review/review-first-service";

import { useRetryDeployment } from "@/app/(product)/p/[slug]/setup/deploy/[deploymentId]/retry-deployment";
import type { ActionConfirmProps } from "@/components/screens/action-confirm";
vi.mock("@/components/screens/action-confirm", () => ({ActionConfirm: (props: ActionConfirmProps) =>
  props.open ? <div data-dialog-role={props.actionId} data-retry-id={(props.input as {deploymentId:string}).deploymentId}
    data-confirm={props.typeToConfirm}>{props.description}</div> : null}));
vi.mock("@/components/deploy/caller-role", () => ({useRequiredRole: () => "editor"}));
const state = vi.hoisted(() => ({ token: "a".repeat(64), role:"admin", principal:"person", workspace:"team", envProject:"p", awsShape:"none",authConfigured:true, empty:false, active:"", runningRev:"", runs:[] as {id:string;projectId:string;environmentId:string;revisionId:string;guidedReviewHeld?:boolean;executionProtocol?:"explicit-v1";executor?:"workflow";operationId?:string}[], plan: vi.fn(), run: vi.fn(), push: vi.fn(), refresh: vi.fn() }));
const manifest: Manifest = { ...emptyManifest(), services: [{
  id: "web", name: "Portfolio", kind: "web", source: { type: "image", image: "example.local/portfolio:1" },
  size: "small", replicas: 1, port: 3000, env: [], ownership: "managed",
}] };
const changeset = diffManifests(emptyManifest(), manifest);
vi.mock("next/link", () => ({default: ({children, ...props}: React.ComponentProps<"a">) => <a {...props}>{children}</a>}));
vi.mock("next/navigation", () => ({ useRouter: () => ({push: state.push}), useSearchParams: () => new URLSearchParams() }));
vi.mock("@/components/screens/project-data", () => ({useSelectedEnv: () => ({
  data: { project: { id: "p", workspaceId:"team", slug:"portfolio", name: "Portfolio", workingManifest:state.empty?emptyManifest():manifest }, manifestHash: "12345678",
    deployReviewTokens: { sandbox: state.token }, changesets: { sandbox:state.empty?diffManifests(emptyManifest(),emptyManifest()):changeset }, revisions: [] },
  env: { id: "sandbox",activeDeploymentId:state.active||undefined,deployedRevisionId:state.runningRev||undefined, projectId: state.envProject, name: "Rehearsal", class: "staging", connectionId: "mock", policies: { approvalRequired: false }, region: state.awsShape==="selected"?"us-east-1":"sim-a", ...(state.awsShape==="selected"?{target:{provider:"aws",region:"us-east-1"},managementMode:"fully_managed",connectionId:undefined}:{}) }, projectId: "p",
})}));
vi.mock("@/components/shell/shell-context", () => ({useShell: () => ({ boot: { role:state.role, auth:{configured:state.authConfigured}, workspace:{id:state.workspace},user:{id:state.principal}, deployments:state.runs, connections: state.awsShape==="pristine"?[{id:"mock",workspaceId:"team",provider:"sandbox",region:"local",label:"Local Sandbox",status:"healthy"}]:[], providers: [] } })}));
vi.mock("@/components/ui/toast", () => ({useToasts: () => ({ push: vi.fn() })}));
vi.mock("@/components/screens/use-run-action", () => ({useRefreshAfterAction: () => state.refresh, errorText: (e: Error) => ({message: e.message})}));
vi.mock("@/components/shell/use-project-href", () => ({useProjectHref: () => (part: string,params?:Record<string,string>) => `/p/portfolio/${part}`+(params?"?"+new URLSearchParams(params):"")}));
vi.mock("@/lib/client/api", () => ({ planAction: state.plan }));
vi.mock("@/lib/client/setup-first-service", () => ({ runInline: state.run }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root, host: HTMLDivElement;
const draw = (localRehearsal=false,privateAws=false,executionEnabled=false) => act(async () => { root.render(<ReviewFirstService localRehearsal={localRehearsal} privateAws={privateAws} executionEnabled={executionEnabled}/>); });
const confirm = () => host.querySelector<HTMLButtonElement>('[data-tour="deploy-service"]')!;
beforeEach(() => {
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  state.token = "a".repeat(64);state.role="admin";state.principal="person";state.workspace="team";state.envProject="p";state.authConfigured=true;state.awsShape="none";state.empty=false;state.active="";state.runningRev="";state.runs=[]; vi.resetAllMocks();
  state.plan.mockImplementation(async () => ({reviewedDeployment: {token: state.token}, requiresApproval: false}));
});
afterEach(() => { act(() => root.unmount()); host.remove(); });
describe("first-service reviewed apply", () => {
  it("only exposes the local rehearsal on the real signed, enabled and exact project/environment page; presence never places a hold",async()=>{
    await draw();expect(host.textContent).not.toContain("Local release rehearsal");
    await draw(true);expect(host.textContent).toContain("Local release rehearsal");expect(host.textContent).toContain("Check managed destination");
    state.role="editor";await draw(true);expect(host.textContent).toContain("Local release rehearsal");expect(host.textContent).not.toContain("Check managed destination");
    state.role="viewer";await draw(true);expect(host.textContent).not.toContain("Local release rehearsal");
    state.role="admin";state.workspace="foreign";await draw(true);expect(host.textContent).not.toContain("Local release rehearsal");
    state.workspace="team";state.envProject="foreign";await draw(true);expect(host.textContent).not.toContain("Local release rehearsal");
    state.envProject="p";state.authConfigured=false;await draw(true);expect(host.textContent).not.toContain("Local release rehearsal");
    expect(state.run).not.toHaveBeenCalled();
  });
  it("separates AWS request from local rehearsal, including a managed environment with no customer connection",async()=>{
    state.awsShape="selected";await draw(false,true,true);expect(host.textContent).toContain("Review AWS deployment");expect(confirm()).toBeNull();expect(state.plan).not.toHaveBeenCalled();expect(state.run).not.toHaveBeenCalled();
    state.role="viewer";await draw(false,true,true);expect(host.textContent).toContain("Workspace deployment access is required");expect(host.textContent).not.toContain("Review AWS deployment");
    state.role="admin";await draw(false,true,false);expect(host.textContent).toContain("AWS execution is not enabled");expect(state.plan).not.toHaveBeenCalled();
  });
  it("offers an explicit operator-backed managed destination to a signed admin from the real new local project, never on read or for an editor",async()=>{
    state.awsShape="pristine";await draw(false,true,true);expect(host.textContent).toContain("Zenith-managed AWS destination");expect(host.textContent).not.toContain("Local release rehearsal");expect(state.run).not.toHaveBeenCalled();
    state.role="editor";await draw(false,true,true);expect(host.textContent).not.toContain("Zenith-managed AWS destination");state.role="admin";state.envProject="foreign";await draw(false,true,true);expect(host.textContent).not.toContain("Zenith-managed AWS destination");
  });
  it("prefers an active exact held record over a previous same-project record in the empty setup draft and never guesses a replacement",async()=>{
    state.empty=true;state.active="held";state.runningRev="previous";
    state.runs=[{id:"before",projectId:"p",environmentId:"sandbox",revisionId:"previous"},{id:"held",projectId:"p",environmentId:"sandbox",revisionId:"next",guidedReviewHeld:true}];
    await draw(true);expect(host.textContent).toContain("Local hold on record");expect(host.textContent).not.toContain("what Rehearsal runs");
    expect([...host.querySelectorAll("a")].find(a=>a.textContent==="View local hold")?.getAttribute("href")).toBe("/p/portfolio/deploys/held?env=sandbox&view=details");
    state.runs[1]={...state.runs[1],projectId:"other"};await draw(true);expect(host.textContent).not.toContain("View local hold");expect(host.querySelector('a[href*="setup/deploy/"]')).toBeNull();
  });
  it("uses canonical AWS evidence for the exact current explicit request without claiming the draft is running",async()=>{
    state.empty=true;state.active="native-request";state.awsShape="selected";
    state.runs=[{id:"native-request",projectId:"p",environmentId:"sandbox",revisionId:"new-revision",executionProtocol:"explicit-v1",executor:"workflow",operationId:"op-1"}];
    await draw(false,true,true);expect(host.textContent).toContain("Deployment request on record");
    expect(host.textContent).not.toMatch(/what Rehearsal runs|Deploying service/);
    expect([...host.querySelectorAll("a")].find(a=>a.textContent==="View deployment record")?.getAttribute("href")).toBe("/p/portfolio/deploys/native-request?env=sandbox&view=details");
    expect(host.querySelector('a[href*="/setup/deploy/"]')).toBeNull();expect(state.plan).not.toHaveBeenCalled();expect(state.run).not.toHaveBeenCalled();
    state.runs[0]={...state.runs[0],operationId:undefined};await draw(false,true,true);
    expect(host.textContent).toContain("Deployment record unavailable");expect(host.querySelector('a[href*="view=details"]')).toBeNull();
    state.runs[0]={...state.runs[0],operationId:"op-1",projectId:"foreign"};await draw(false,true,true);
    expect(host.querySelector('a[href*="native-request"]')).toBeNull();
  });
  it("sends the card snapshot to plan, preserving one request after a dropped response", async () => {
    state.run.mockResolvedValueOnce({ok:false, message:"Response unavailable."}).mockResolvedValueOnce({ok:true, summary:"Existing deployment.", data:{deploymentId:"dep"}});
    await draw();
    expect(state.plan.mock.calls[0]).toMatchObject(["deploy.plan", {input: { expectedDraftHash:"12345678", expectedDeployedRevisionId:null, expectedConnectionId:"mock", expectedReviewToken:state.token }}]);
    expect(confirm().disabled).toBe(false);
    await act(async () => confirm().click());
    expect(host.textContent).toContain("Check deployment history");
    await act(async () => confirm().click());
    expect(state.run.mock.calls[0]).toEqual(["deploy.apply", {scope:{projectId:"p",environmentId:"sandbox"},input:{reviewedToken:state.token},idempotencyKey:`reviewed-deploy-${state.token}`}]);
    expect(state.run.mock.calls[1]).toEqual(state.run.mock.calls[0]);
    expect(state.push).toHaveBeenCalledWith("/p/portfolio/setup/deploy/dep");
  });
  it("never enables a replacement card with the previous card's response", async () => {
    let finish: ((v: object) => void) | undefined;
    const oldToken = state.token;
    state.plan.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    await draw();
    expect(confirm().disabled).toBe(true);
    state.token = "b".repeat(64);
    state.plan.mockResolvedValueOnce({reviewedDeployment:{token:oldToken}});
    await draw();
    await act(async () => { finish!({reviewedDeployment:{token:oldToken}}); });
    expect(confirm().disabled).toBe(true); expect(state.run).not.toHaveBeenCalled();
  });
});

function RetryPanel({ id = "stopped" }: { id?:string }) {
  const {button, reason, dialog} = useRetryDeployment({ deploymentId:id, projectId:"p", environment:{id:"sandbox",name:"Production",class:"production"}, onStarted: state.push });
  return <div>{button}{reason}{dialog}</div>;
}
describe("stopped first-service recovery", () => {
  it("reviews the original recorded revision instead of applying the latest draft, with typed production confirmation", async () => {
    state.plan.mockResolvedValue({requiresApproval:true, requiredRole:"editor"});
    await act(async () => { root.render(<RetryPanel/>); });
    expect(state.plan).toHaveBeenCalledWith("deploy.retry", {input:{deploymentId:"stopped"},scope:{projectId:"p",environmentId:"sandbox"}});
    await act(async () => host.querySelector("button")!.click());
    const dialog = host.querySelector('[data-dialog-role="deploy.retry"]')!;
    expect(dialog.getAttribute("data-retry-id")).toBe("stopped");
    expect(dialog.getAttribute("data-confirm")).toBe("Production");
    expect(state.run).not.toHaveBeenCalled();
  });
  it("does not enable a retry when the immutable snapshot cannot be retried", async () => {
    state.plan.mockResolvedValue({blocked:"No eligible local Sandbox.", requiredRole:"editor"});
    await act(async () => { root.render(<RetryPanel/>); });
    expect(host.querySelector("button")!.disabled).toBe(true);
    expect(host.textContent).toContain("No eligible local Sandbox.");
  });
});
