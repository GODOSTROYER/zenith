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
const state = vi.hoisted(() => ({ token: "a".repeat(64), plan: vi.fn(), run: vi.fn(), push: vi.fn(), refresh: vi.fn() }));
const manifest: Manifest = { ...emptyManifest(), services: [{
  id: "web", name: "Portfolio", kind: "web", source: { type: "image", image: "example.local/portfolio:1" },
  size: "small", replicas: 1, port: 3000, env: [], ownership: "managed",
}] };
const changeset = diffManifests(emptyManifest(), manifest);
vi.mock("next/link", () => ({default: ({children, ...props}: React.ComponentProps<"a">) => <a {...props}>{children}</a>}));
vi.mock("next/navigation", () => ({ useRouter: () => ({push: state.push}), useSearchParams: () => new URLSearchParams() }));
vi.mock("@/components/screens/project-data", () => ({useSelectedEnv: () => ({
  data: { project: { id: "p", name: "Portfolio", workingManifest: manifest }, manifestHash: "12345678",
    deployReviewTokens: { sandbox: state.token }, changesets: { sandbox: changeset }, revisions: [] },
  env: { id: "sandbox", projectId: "p", name: "Rehearsal", class: "staging", connectionId: "mock", policies: { approvalRequired: false }, region: "sim-a" }, projectId: "p",
})}));
vi.mock("@/components/shell/shell-context", () => ({useShell: () => ({ boot: { role: "admin", deployments: [], connections: [], providers: [] } })}));
vi.mock("@/components/ui/toast", () => ({useToasts: () => ({ push: vi.fn() })}));
vi.mock("@/components/screens/use-run-action", () => ({useRefreshAfterAction: () => state.refresh, errorText: (e: Error) => ({message: e.message})}));
vi.mock("@/components/shell/use-project-href", () => ({useProjectHref: () => (part: string) => `/p/portfolio/${part}`}));
vi.mock("@/lib/client/api", async original => ({ ...await original<typeof import("@/lib/client/api")>(), planAction: state.plan }));
vi.mock("@/lib/client/setup-first-service", () => ({ runInline: state.run }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root, host: HTMLDivElement;
const draw = () => act(async () => { root.render(<ReviewFirstService/>); });
const confirm = () => host.querySelector<HTMLButtonElement>('[data-tour="deploy-service"]')!;
beforeEach(() => {
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  state.token = "a".repeat(64); vi.resetAllMocks();
  state.plan.mockImplementation(async () => ({reviewedDeployment: {token: state.token}, requiresApproval: false}));
});
afterEach(() => { act(() => root.unmount()); host.remove(); });
describe("first-service reviewed apply", () => {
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

describe("what an imported service builds", () => {
  const commit = "c".repeat(40), image = manifest.services[0];
  const question = { id: "port", kind: "assumption", text: "Port 3000 is a default.", evidence: [] };
  const service = (over: object = {}) => ({ serviceId: "web", name: "Portfolio", repository: "acme/shop", ref: commit, commitSha: commit, branch: "main", dockerfile: "apps/web/Dockerfile", contextDir: "apps/web", port: 3000, status: "inspected",
    findings: { format: "zenith.github-import.v1", envVars: [{ name: "API_KEY", classification: "secret", evidence: [{ path: "apps/web/server.js", line: 4 }] }], datastores: [], migrations: [], context: { basis: "convention", evidence: [] }, risks: ["Runs as root."], unknowns: [], truncated: false },
    suppliedEnv: [], questions: [question], acknowledgementDigest: "d".repeat(64), access: { state: "connected" }, ...over });
  let answers: { get: () => Response | Promise<Response>; post: (path: string, body: object) => Response };
  const ok = (services: object[]) => new Response(JSON.stringify({ services }), { status: 200, headers: { "content-type": "application/json" } });
  const labelled = (text: string) => [...host.querySelectorAll("button")].find(b => b.textContent?.includes(text))!;
  beforeEach(() => {
    manifest.services[0] = { ...image, source: { type: "git", repo: "https://github.com/acme/shop", ref: commit, dockerfile: "apps/web/Dockerfile", contextDir: "apps/web" } };
    vi.stubGlobal("fetch", vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => init?.method === "POST" ? answers.post(String(url), JSON.parse(String(init.body))) : answers.get()));
  });
  afterEach(() => { manifest.services[0] = image; vi.unstubAllGlobals(); });

  it("shows the exact source and every open point, and deploys only after an explicit confirmation", async () => {
    const accepted = service({ acknowledged: { actorId: "me", at: new Date().toISOString() } });
    let saved = false;
    answers = { get: () => ok([saved ? accepted : service()]), post: (path, body) => { expect(path).toContain("step=acknowledge"); expect(body).toEqual({ projectId: "p", serviceId: "web", digest: "d".repeat(64) }); saved = true; return ok([accepted]); } };
    state.run.mockResolvedValue({ ok: true, summary: "Started.", data: { deploymentId: "dep" } });
    await draw();
    for (const text of [commit.slice(0, 12), "from main", "apps/web/Dockerfile", "Port 3000 is a default.", "API_KEY", "apps/web/server.js:4", "Runs as root.", "Assumed"]) expect(host.textContent).toContain(text);
    expect(confirm().disabled).toBe(true); expect(host.textContent).toContain("Review what Zenith is unsure about in Portfolio");
    await act(async () => labelled("I've read").click());
    expect(confirm().disabled).toBe(false);
    await act(async () => confirm().click());
    expect(state.run).toHaveBeenCalledTimes(1);
  });
  it("asks for the plan again after the confirmation, because the server refuses the one from before it", async () => {
    let saved = false;
    const accepted = service({ acknowledged: { actorId: "me", at: new Date().toISOString() } });
    answers = { get: () => ok([saved ? accepted : service()]), post: () => { saved = true; return ok([accepted]); } };
    const allowed = await state.plan();
    state.plan.mockImplementation(async () => saved ? allowed : { ...allowed, reviewedDeployment: undefined, blocked: "Review what Zenith is unsure about in Portfolio and confirm it." });
    await draw();
    expect(confirm().disabled).toBe(true);
    await act(async () => labelled("I've read").click());
    expect(confirm().disabled).toBe(false);
  });
  it("stops when access is withdrawn while the page is open, and says what revoking leaves behind", async () => {
    const accepted = service({ acknowledged: { actorId: "me", at: new Date().toISOString() } });
    let reads = 0;
    answers = { get: () => ok([reads++ === 0 ? accepted : { ...accepted, access: { state: "revoked", revokedReason: "repositories_removed" } }]), post: () => { throw new Error("unexpected"); } };
    await draw();
    expect(confirm().disabled).toBe(false);
    await act(async () => confirm().click());
    expect(state.run).not.toHaveBeenCalled(); expect(confirm().disabled).toBe(true);
    expect(host.textContent).toContain("can no longer read acme/shop");
    expect(host.textContent).toContain("already running keep running"); expect(host.textContent).toContain("Source already uploaded");
  });
  it("keeps Deploy off when the review can't be read, and inspects an unchecked commit by itself for an admin", async () => {
    answers = { get: () => new Response("{}", { status: 503 }), post: () => { throw new Error("unexpected"); } };
    await draw();
    expect(confirm().disabled).toBe(true); expect(labelled("Retry")).toBeTruthy();
    const inspected: string[] = [];
    answers = { get: () => ok([service({ status: "missing", findings: undefined, questions: [{ ...question, id: "not-inspected" }] })]), post: path => { inspected.push(path); return ok([service()]); } };
    await act(async () => labelled("Retry").click());
    expect(inspected).toEqual([expect.stringContaining("step=inspect")]);
    expect(host.textContent).toContain("Port 3000 is a default."); expect(confirm().disabled).toBe(true);
  });
});
