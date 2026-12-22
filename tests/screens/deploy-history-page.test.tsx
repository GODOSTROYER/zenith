import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
// The page is a server component now; the history behaviour lives in the client workspace.
import { DeploysWorkspace as DeploysPage } from "@/app/(product)/p/[slug]/deploys/deploys-workspace";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const mocks = vi.hoisted(() => ({ api: vi.fn(), select: vi.fn(), envCallback: vi.fn(), actor:"person-a",workspace:"w1",role:"admin" as string|null }));
// Supply the same positive envelope as the scoped endpoints; individual regressions override it.
vi.mock("@/lib/client/api", () => ({ api: async (url:string,options:unknown) => {
 const r=await mocks.api(url,options), simple=(d:Record<string,unknown>)=>({id:d.id,projectId:"p1",environmentId:"env1",revisionId:"r2",status:"succeeded",steps:[],outputs:[],changeSummary:"Fixture",createdAt:"2026-12-18T10:00:00.000Z",...d});
 if(url.startsWith("/api/deployments/")){
  const deployment=simple(r.deployment);return {deployment,scope:r.scope??{workspaceId:"w1",projectId:deployment.projectId,environmentId:deployment.environmentId,deploymentId:deployment.id}};
 }
 return {...r,deployments:r.deployments.map(simple),scope:r.scope??{workspaceId:"w1",projectId:"p1",environmentId:"env1"}};
} }));
vi.mock("@/components/shell/shell-context",()=>({useShellOptional:()=>({boot:{workspace:{id:mocks.workspace},user:{id:mocks.actor},role:mocks.role,auth:{configured:true},connections:[]},catalog:[]}),requiredRoleOf:()=>"admin"}));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(window.location.search) }));
vi.mock("@/components/screens/project-data", () => ({ useSelectedEnv: () => ({
  data: { project:{id:"p1",workspaceId:"w1"},environments:[{id:"env1",projectId:"p1"}],revisions:[],changesets:{} }, env: { id: "env1",projectId:"p1", name: "Staging", class: "staging" }, projectId: "p1", slug: "one", refresh: () => {}, setSelectedEnv: mocks.envCallback,
}) }));
vi.mock("@/components/shell/project-context", () => ({ useProjectData: () => ({ deployments: [],selectedEnvId:"env1" }) }));
vi.mock("@/components/screens/shared", () => ({ ErrorNote: ({ error }: { error: Error }) => <p role="alert">{error.message}</p> }));
vi.mock("@/components/ui/button", () => ({ Button: ({ children, onClick }: { children: ReactNode; onClick: () => void }) => <button onClick={onClick}>{children}</button> }));
vi.mock("@/app/(product)/p/[slug]/deploys/deployment-detail", () => ({ DeploymentDetail: ({ snapshot }: { snapshot: { id: string } }) => <p data-detail>{snapshot.id}</p> }));
vi.mock("@/app/(product)/p/[slug]/deploys/deployment-list", () => ({ DeploymentList: ({ onSelect }: { onSelect: (id: string) => void }) => <button onClick={() => onSelect("recent")}>Select recent</button> }));

let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  mocks.actor="person-a";mocks.workspace="w1";mocks.role="admin";
  mocks.api.mockReset(); mocks.select.mockReset();
  mocks.envCallback = vi.fn(mocks.select);
  window.history.replaceState(null, "", "/p/one/deploys?deployment=old");
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); });

it("opens the exact scoped deployment even when it is outside the loaded history page", async () => {
  mocks.api.mockImplementation(async (url: string) => url.startsWith("/api/deployments/")
    ? { deployment: { id: "old", projectId: "p1", environmentId: "env1" } }
    : { deployments: [{ id: "recent", revisionId: "r2" }], total: 51, nextCursor: "50" });
  await act(async () => root.render(<DeploysPage />));
  expect(host.querySelector("[data-detail]")?.textContent).toBe("old");
  expect(mocks.select).not.toHaveBeenCalled(); // no gratuitous environment switch on a matching link
  // The management-mode panel renders its own buttons above the history.
  await act(async () => [...host.querySelectorAll("button")].find((b) => b.textContent === "Select recent")!.click());
  mocks.envCallback = vi.fn(mocks.select);
  await act(async () => root.render(<DeploysPage />));
  expect(host.querySelector("[data-detail]")?.textContent).toBe("recent");
  expect(mocks.api.mock.calls.filter(([url]) => url.startsWith("/api/deployments/"))).toHaveLength(1);
});

it("rejects a deployment from another project without relabeling it as the selected project", async () => {
  mocks.api.mockImplementation(async (url: string) => url.startsWith("/api/deployments/")
    ? { deployment: { id: "old", projectId: "p2", environmentId: "env2" } }
    : { deployments: [{ id: "recent", revisionId: "r2" }], total: 1 });
  await act(async () => root.render(<DeploysPage />));
  expect(host.querySelector("[role=alert]")?.textContent).toContain("unavailable in the selected project and environment");
  expect(host.querySelector("[data-detail]")).toBeNull();
  expect(mocks.select).not.toHaveBeenCalled();
});

it("selects a new deployment when navigation changes only the query on the same route", async () => {
  mocks.api.mockImplementation(async (url: string) => url.startsWith("/api/deployments/")
    ? { deployment: { id: url.split("/").at(-1), projectId: "p1", environmentId: "env1" } }
    : { deployments: [{ id: "recent", revisionId: "r2" }], total: 1 });
  await act(async () => root.render(<DeploysPage />));
  expect(host.querySelector("[data-detail]")?.textContent).toBe("old");
  window.history.replaceState(null, "", "/p/one/deploys?deployment=another");
  await act(async () => root.render(<DeploysPage />));
  expect(host.querySelector("[data-detail]")?.textContent).toBe("another");
  expect(mocks.api).toHaveBeenCalledWith("/api/deployments/another",{headers:{"x-zenith-workspace":"w1"}});
});

it("clears a linked deployment and a stale error when the deployment query is removed", async () => {
  mocks.api.mockImplementation(async (url: string) => {
    if (url === "/api/deployments/missing") throw new Error("Deployment not found");
    return url.startsWith("/api/deployments/")
      ? { deployment: { id: "old", projectId: "p1", environmentId: "env1" } }
      : { deployments: [{ id: "recent", revisionId: "r2" }], total: 1 };
  });
  await act(async () => root.render(<DeploysPage />));
  expect(host.querySelector("[data-detail]")?.textContent).toBe("old");
  window.history.replaceState(null, "", "/p/one/deploys");
  await act(async () => root.render(<DeploysPage />));
  expect(host.querySelector("[data-detail]")?.textContent).toBe("recent");
  window.history.replaceState(null, "", "/p/one/deploys?deployment=missing");
  await act(async () => root.render(<DeploysPage />));
  expect(host.querySelector("[role=alert]")?.textContent).toContain("unavailable in the selected project and environment");
  window.history.replaceState(null, "", "/p/one/deploys");
  await act(async () => root.render(<DeploysPage />));
  expect(host.querySelector("[role=alert]")).toBeNull();
  expect(host.querySelector("[data-detail]")?.textContent).toBe("recent");
});

it("ignores a late linked response after its query was removed", async () => {
  let finish!: (value: unknown) => void;
  mocks.api.mockImplementation((url: string) => url.startsWith("/api/deployments/")
    ? new Promise((resolve) => { finish = resolve; })
    : Promise.resolve({ deployments: [{ id: "recent", revisionId: "r2" }], total: 1 }));
  await act(async () => root.render(<DeploysPage />));
  window.history.replaceState(null, "", "/p/one/deploys");
  await act(async () => root.render(<DeploysPage />));
  await act(async () => finish({ deployment: { id: "old", projectId: "p1", environmentId: "env1" } }));
  expect(host.querySelector("[data-detail]")?.textContent).toBe("recent");
  expect(mocks.select).not.toHaveBeenCalled();
});

it("rejects an exact-link response for another attempt of the same revision and never falls back without a choice",async()=>{
  mocks.api.mockImplementation(async(url:string)=>url.startsWith("/api/deployments/")?{deployment:{id:"different",revisionId:"same"}}:{deployments:[{id:"recent",revisionId:"same"}],total:1});
  await act(async()=>root.render(<DeploysPage/>));
  expect(host.querySelector("[data-detail]")).toBeNull();expect(host.textContent).toMatch(/unavailable in the selected project/);
  await act(async()=>host.querySelector<HTMLButtonElement>("button:not([disabled])")&&[...host.querySelectorAll("button")].find(b=>b.textContent==="Select recent")!.click());
  expect(host.querySelector("[data-detail]")?.textContent).toBe("recent");
});
it("a pending deep link cannot override a deliberate history choice",async()=>{
  let done!:(v:unknown)=>void;
  mocks.api.mockImplementation((url:string)=>url.startsWith("/api/deployments/")?new Promise(resolve=>{done=resolve;}):Promise.resolve({deployments:[{id:"recent"}],total:1}));
  await act(async()=>root.render(<DeploysPage/>));
  await act(async()=>[...host.querySelectorAll("button")].find(b=>b.textContent==="Select recent")!.click());
  await act(async()=>done({deployment:{id:"old"}}));expect(host.querySelector("[data-detail]")?.textContent).toBe("recent");
});
it("clears the prior attempt on access/scope change and rejects the delayed former actor’s response",async()=>{
  let finish!:(v:unknown)=>void,waiting=false;
  mocks.api.mockImplementation((url:string)=>url.startsWith("/api/deployments/")&&waiting?new Promise(resolve=>{finish=resolve;}):Promise.resolve(url.startsWith("/api/deployments/")?{deployment:{id:"old"}}:{deployments:[{id:"recent"}],total:1}));
  await act(async()=>root.render(<DeploysPage/>));expect(host.querySelector("[data-detail]")?.textContent).toBe("old");
  waiting=true;mocks.actor="person-b";await act(async()=>root.render(<DeploysPage/>));expect(host.querySelector("[data-detail]")).toBeNull();
  mocks.role=null;await act(async()=>root.render(<DeploysPage/>));await act(async()=>finish({deployment:{id:"old"}}));
  expect(host.querySelector("[data-detail]")).toBeNull();expect(host.textContent).toMatch(/unavailable for the selected environment/);
});
it("a mixed history page does not reveal another environment's record or represent its totals as known",async()=>{
  window.history.replaceState(null,"","/p/one/deploys");mocks.api.mockResolvedValue({deployments:[{id:"other",environmentId:"elsewhere"}],total:5});
  await act(async()=>root.render(<DeploysPage/>));expect(host.querySelector("[data-detail]")).toBeNull();
  expect(host.textContent).toMatch(/unavailable in the selected project/);expect(host.textContent).not.toContain("elsewhere");
});
it("contradictory immutable revision data for the same link and same row ID is not shown as if the records agree",async()=>{
 mocks.api.mockImplementation(async(url:string)=>url.startsWith("/api/deployments/")
  ?{deployment:{id:"old",revisionId:"receipt-a"}}:{deployments:[{id:"old",revisionId:"receipt-b"}],total:1});
 await act(async()=>root.render(<DeploysPage/>));expect(host.querySelector("[data-detail]")).toBeNull();expect(host.textContent).toMatch(/unavailable in the selected project/);
});

it("unknown role or an ambiguous explicit selection makes no record reads",async()=>{
 mocks.role="unknown";mocks.api.mockRejectedValue(new Error("unexpected read"));await act(async()=>root.render(<DeploysPage/>));expect(mocks.api).not.toHaveBeenCalled();
 mocks.role="viewer";window.history.replaceState(null,"","/p/one/deploys?deployment=old&deployment=recent");await act(async()=>root.render(<DeploysPage/>));expect(mocks.api).not.toHaveBeenCalled();expect(host.querySelector("[data-detail]")).toBeNull();
});
