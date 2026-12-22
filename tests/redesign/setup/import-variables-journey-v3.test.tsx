import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import Page from "@/app/(focused-import)/p/[slug]/setup/github/page";

const { push, stage } = vi.hoisted(() => ({ push: vi.fn(), stage: vi.fn() }));
const router = { push };
const scope = { project: { id: "p", slug: "portfolio", workspaceId: "w", name: "Portfolio" }, environmentIds: ["production","preview"], role: "admin", authConfigured: true };
vi.mock("@/lib/waitlist/enforcement", () => ({ requireProductPageAccess: async () => undefined }));
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/p/portfolio/setup/github", useSearchParams: () => new URLSearchParams("step=choose&env=preview") }));
vi.mock("@/components/screens/use-run-action", () => ({ useRunAction: () => ({ run: stage }) }));

const sha = "a".repeat(40), serviceId = "git-" + "1".repeat(32);
const secret = { name: "DATABASE_URL", classification: "secret", status: "Not staged" };
const unknown = { name: "EDGE_MODE", classification: "config", status: "Not checked" };
const attention = { name: "API_TOKEN", classification: "secret", status: "Conflicting sources" };
const configured = { name: "LOG_LEVEL", classification: "config", status: "Value staged" };
const rows = [configured, secret, unknown, attention];
type Projection = { state: "ready" | "unavailable"; serviceId?: string; rows: typeof rows };
const plan = {
  multiApp: false, needsAppChoice: false, apps: [], builds: [], datastores: [], services: [{ name: "web", kind: "web", root: "", port: 8080, confidence: "high" }],
  envVars: rows.map(({ name, classification }) => ({ name, classification, roots: [""] })), migrations: [], risks: [], unknowns: [],
};
let dispose: (() => void) | undefined;
async function openInspectionSection(projection?: Projection, section: {
  heading: RegExp; result?: Record<string, unknown>; attached?: boolean; allowAttach?: boolean; skipPanel?: boolean;
} = { heading: /environment variables/i }) {
  const writes: string[] = [];
  const stored = {projectId:"p", bindingId:"b", ref:"main", root:"", contextDir:"", repository:"acme/web", version:1};
  let attachment: typeof stored | null = section.attached ? stored : null;
  const read = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), "http://localhost"), path = url.pathname;
    if (path.startsWith("/api/platform/")) expect(new Headers(init?.headers).get("x-zenith-workspace")).toBe("w");
    if (path.endsWith("/inspect")) {
      expect(url.searchParams.get("importProject")).toBe("p");
      expect(url.searchParams.get("importBranch")).toBe("main");
      expect(url.searchParams.get("root")).toBe("");
      expect(url.searchParams.get("accessKind")).toBe("installed");
    }
    const reply = (value: unknown) => new Response(JSON.stringify(value), { headers: { "Content-Type": "application/json" } });
    if (init?.method === "POST") {
      expect(section.allowAttach).toBe(true);
      expect(path).toBe("/api/platform/v1/github/project-source");
      expect(JSON.parse(String(init.body))).toMatchObject({projectId:"p",bindingId:"b",ref:"main",expectedVersion:0});
      expect(attachment).toBeNull();
      attachment = stored; writes.push(path);
      return reply({version:1, source:attachment});
    }
    expect(init?.method ?? "GET").toBe("GET");
    if (path === "/api/projects/portfolio/github-import-scope") return reply(scope);
    if (path.endsWith("/binding")) return reply({ appConfigured: true, nextCursor: null, bindings: [{ bindingId: "b", repositoryId: 7, owner: "acme", repo: "web", version: 1, state: "connected" }] });
    if (path.endsWith("/branches")) return reply({ defaultBranch: "main", nextCursor: null, branches: [{ name: "main", commitSha: sha }] });
    if (path.endsWith("/project-source")) return reply({ source: attachment, version: attachment?.version ?? 0 });
    if (path.endsWith("/inspect")) return reply({ owner: "acme", repo: "web", viaBinding: true, repositoryId: 7, bindingId: "b", bindingVersion: 1,
      commitSha: sha, monorepo: false, truncated: false, unknowns: [], candidates: [{ root: "", strategy: "dockerfile", dockerfile: "Dockerfile", confidence: "high", note: "" }],
      plan, importConfiguration: projection, buildSource: { repo: "acme/web", ref: sha, dockerfile: "Dockerfile", contextDir: "", contextDigest: "b".repeat(64) }, ...section.result });
    throw Error("Unexpected fixture read: " + path);
  });
  vi.stubGlobal("fetch", read);
  const host = document.createElement("main");
  document.body.append(host);
  const root = createRoot(host);
  const page = await Page({params: Promise.resolve({slug:"portfolio"})});
  await act(async () => { root.render(page); });
  await vi.waitFor(() => expect(host.textContent).toMatch(section.heading));
  dispose = () => { act(() => root.unmount()); host.remove(); };
  if (section.skipPanel) {
    expect(writes).toEqual([]); expect(stage).not.toHaveBeenCalled();
    return {panel:host, header:"", host, writes};
  }
  const summary = [...host.querySelectorAll("summary")].find(node => section.heading.test(node.textContent ?? ""));
  expect(summary, String(section.heading) + " disclosure").toBeTruthy();
  const panel = summary!.closest("details")!;
  expect(panel.open).toBe(false);
  const preReads = read.mock.calls.length;
  await act(async () => { summary!.click(); });
  expect(panel.open).toBe(true);
  expect(read.mock.calls.length).toBe(preReads);
  expect(stage).not.toHaveBeenCalled();
  expect(push).not.toHaveBeenCalled();
  expect(panel.querySelector('textarea,input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"])')).toBeNull();
  expect(writes).toEqual([]);
  const header = summary!.textContent ?? "";
  const name = summary!.getAttribute("aria-label") ?? header;
  const words = (text: string) => text.replace(/[^a-z0-9]/gi, "").toLowerCase();
  expect(words(name)).toBe(words(header));
  return { panel, header, host, writes };
}
afterEach(() => { dispose?.(); dispose = undefined; vi.unstubAllGlobals(); push.mockReset(); stage.mockReset(); });

describe("read-only import to configuration handoff", () => {
  it("explains what to do after staging without a link to a nonexistent service", async () => {
    const { panel, header } = await openInspectionSection({state: "ready", rows: [secret]});
    expect(header).toMatch(/1 not staged/i);
    expect(header).not.toMatch(/missing|required/i);
    expect(panel.textContent).toContain("DATABASE_URL");
    expect(panel.textContent).toMatch(/add.*draft|stag(?:e|ing).*service/i);
    expect(panel.textContent).toMatch(/secret reference|variables.*secrets/i);
    expect(panel.querySelector('a[href*="tab=variables"]')).toBeNull();
  });

  it("shows attention and unchecked states, and preserves both service and environment in the repair link", async () => {
    const {panel, header} = await openInspectionSection({state: "ready", serviceId, rows});
    expect(header).toMatch(/attention|conflict/i);
    expect(header).toMatch(/not checked|unchecked/i);
    expect(panel.textContent).toMatch(/conflict/i);
    expect(panel.textContent).toMatch(/not checked|unchecked/i);
    for (const row of rows) {
      const key = [...panel.querySelectorAll("code")].find(c => c.textContent === row.name);
      const group = key?.closest("li,[role=listitem],tr,dl") ?? key?.parentElement?.parentElement;
      expect(group?.textContent, row.name + " should be paired with its draft state").toContain(row.status);
      // An entire list/disclosure is not an acceptable "group" for one variable.
      expect([...group!.querySelectorAll("code")].filter(c => rows.some(r => r.name === c.textContent))).toHaveLength(1);
    }
    const link = panel.querySelector<HTMLAnchorElement>('a[href*="tab=variables"]');
    expect(link).toBeTruthy();
    const href = new URL(link!.href);
    expect(href.pathname).toBe("/p/portfolio");
    expect(href.searchParams.get("panel")).toBe("service");
    expect(href.searchParams.get("service")).toBe(serviceId);
    expect(href.searchParams.get("env")).toBe("preview");
    expect(href.href).not.toMatch(/DATABASE_URL|API_TOKEN|LOG_LEVEL|EDGE_MODE/i);
  });

  it("an unavailable or older source response cannot be silently treated as missing draft variables", async () => {
    const { panel, header } = await openInspectionSection();
    expect(header).toMatch(/not checked|unavailable|unchecked/i);
    expect(header).not.toMatch(/not staged|missing|required/i);
    expect(panel.querySelector('a[href*="tab=variables"]')).toBeNull();
  });
});


describe("read-only import to pre-deployment checks", () => {
  const stores = [
    { kind: "postgres", root: "", supportedInV1: true },
    { kind: "mongodb", root: "", supportedInV1: false },
  ];
  const checkedResult = {
    plan: {...plan, datastores: stores, unknowns: ["signal-1","signal-2"]},
    unknowns: ["signal-2"], reviewChecks: {reasons:["database-owner"], draftChecked: true},
  };
  it("shows three concrete outstanding checks, distinguishes external MongoDB, and offers no dead draft-settings link", async () => {
    const {panel, header} = await openInspectionSection({state:"ready",rows:[]}, {
      heading:/before deployment/i, result: checkedResult,
    });
    expect(header).toMatch(/3 checks/i);
    expect(header).not.toMatch(/unknown|blocker/i);
    const checks = [...panel.querySelectorAll("li")];
    expect(checks).toHaveLength(3);
    expect(checks.filter(c => /PostgreSQL/i.test(c.textContent ?? ""))).toHaveLength(1);
    const external = checks.find(c => /MongoDB/i.test(c.textContent ?? ""));
    expect(external?.textContent).toMatch(/external/i);
    expect(panel.textContent).toMatch(/(?:add|stag(?:e|ing)).*(?:draft|service)/i);
    expect(panel.textContent).not.toMatch(/signal-[12]/i);
    expect(panel.querySelector('a[href*="tab=configuration"]')).toBeNull();
  });

  it("scopes existing service settings to the verified draft and preserves the selected environment", async () => {
    const {panel} = await openInspectionSection({state:"ready",serviceId,rows:[]}, {
      heading:/before deployment/i, result:{...checkedResult,reviewChecks:{reasons:["database-owner"],draftChecked:true,service:{hasHealthPath:false,hasPort:true,boundKinds:[]}}},
    });
    const link = [...panel.querySelectorAll<HTMLAnchorElement>("a")].find(a=>/open service settings/i.test(a.textContent ?? ""));
    expect(link).toBeTruthy();
    const url = new URL(link!.href);
    expect(url.pathname).toBe("/p/portfolio");
    expect(Object.fromEntries(url.searchParams)).toEqual({env:"preview", panel:"service", service:serviceId, tab:"configuration"});
  });
});


const sourcePlan = {...plan, root:"", services:[{name:"site",kind:"web",root:"",port:8080,healthPath:true,confidence:"high"},
  {name:"jobs",kind:"worker",root:"",confidence:"high"}]};
const runtimeNew = {draftState:"new",detected:{port:8080,healthPath:"/healthz",hasHealthPath:true}};
const selectedResult = {plan:sourcePlan,runtimePreview:runtimeNew,reviewChecks:{draftChecked:true,reasons:[]}};
const actionButton = (host:HTMLElement, name:RegExp) => [...host.querySelectorAll<HTMLButtonElement>("button")].find(b=>name.test(b.textContent?.trim() ?? ""))!;
describe("runtime preview versus real user stage intent",()=>{
  it.each([false,true])("new service, detected port opt-in %s, stages exactly one selected web target with the displayed port",async adopt=>{
    const {panel,host,writes}=await openInspectionSection({state:"ready",rows:[]}, {heading:/runtime.*dependencies/i,result:selectedResult,allowAttach:true});
    expect(panel.textContent).toMatch(/Detected port.{0,24}8080/i);
    expect(panel.textContent).toMatch(/Draft port.{0,24}3000/i);
    expect(panel.textContent).toMatch(/jobs.{0,100}not imported|not imported.{0,100}jobs/i);
    expect(panel.textContent).toMatch(/Detected health.{0,70}\/healthz/i);
    const toggle=panel.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    expect(toggle.checked).toBe(false);
    if(adopt) {await act(async()=>{toggle.click();});expect(panel.textContent).toMatch(/Draft port.{0,24}8080/i);}
    expect(writes).toEqual([]);expect(stage).not.toHaveBeenCalled();
    const add=actionButton(host,/^Add to draft$/i); expect(add.disabled).toBe(false);
    stage.mockResolvedValue({ok:true});await act(async()=>{add.click();});
    expect(writes).toHaveLength(1);expect(stage).toHaveBeenCalledTimes(1);
    expect(stage.mock.calls[0][0]).toBe("system.addService");
    const input=stage.mock.calls[0][1].input;expect(input.kind).toBe("web");expect(input.ref).toBe(sha);
    if(adopt)expect(input.port).toBe(8080);else expect(input).not.toHaveProperty("port");
    expect(input).not.toHaveProperty("healthPath");
    expect(push.mock.calls).toEqual([["/p/portfolio/setup/review?env=preview"]]);
  });
  it("preserves the exact existing draft port and does not silently overwrite it on continue",async()=>{
    const {panel,host,writes}=await openInspectionSection({state:"ready",serviceId,rows:[]},{heading:/runtime.*dependencies/i,attached:true,result:{
      ...selectedResult,runtimePreview:{...runtimeNew,draftState:"existing",draft:{port:9400,healthPath:"/readyz",hasHealthPath:true}},
      reviewChecks:{draftChecked:true,reasons:[],service:{hasPort:true,hasHealthPath:true,portMatchesDetected:false,boundKinds:[]}},
    }});
    expect(panel.textContent).toMatch(/Draft port.{0,24}9400/i);
    expect(panel.textContent).toMatch(/Draft health.{0,70}\/readyz/i);
    expect([...panel.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')].some(c=>!c.disabled)).toBe(false);
    const link=panel.querySelector<HTMLAnchorElement>('a[href*="tab=configuration"]');
    expect(link).toBeTruthy();expect(new URL(link!.href).searchParams.get("service")).toBe(serviceId);
    const cont=actionButton(host,/^Continue draft$/i);expect(cont.disabled).toBe(false);
    stage.mockResolvedValue({ok:true});await act(async()=>{cont.click();});
    expect(writes).toEqual([]);expect(stage).toHaveBeenCalledOnce();
    expect(stage.mock.calls[0][1].input).not.toHaveProperty("port");
    expect(stage.mock.calls[0][1].input).not.toHaveProperty("healthPath");
  });
  it("does not invent a saved port or offer an override when existing draft proof is unavailable", async()=>{
    const {header,panel}=await openInspectionSection({state:"unavailable",rows:[]},{heading:/runtime.*dependencies/i,
      result:{...selectedResult, runtimePreview:{draftState:"unknown"},reviewChecks:{draftChecked:false,reasons:[]}}});
    expect(header).not.toMatch(/draft port: 3000/i);
    expect(panel.textContent).toMatch(/Draft port.{0,36}Not checked/i);
    expect(panel.querySelector('input[type="checkbox"]')).toBeNull();
    expect(panel.querySelector('a[href*="tab=configuration"]')).toBeNull();
  });
  it("tells the reviewer why a changed source cannot replace the existing runtime silently", async()=>{
    const {host,writes}=await openInspectionSection({state:"ready",serviceId,rows:[]},{heading:/runtime.*dependencies/i,attached:true,
      result:{...selectedResult, runtimePreview:{draftState:"unknown",reason:"staged-source-changed"},reviewChecks:{draftChecked:false,reasons:[]}}});
    const next=actionButton(host,/^Continue draft$/i);
    expect(next.disabled).toBe(true);expect(host.textContent).toMatch(/different source or build context|source has changed/i);
    await act(async()=>{next.click();});expect(writes).toEqual([]);expect(stage).not.toHaveBeenCalled();expect(push).not.toHaveBeenCalled();
  });
  it.each([
    {name:"worker only",services:[{name:"jobs",root:"",kind:"worker"}]},
    {name:"two competing web processes",services:[{name:"one",root:"",kind:"web"},{name:"two",root:"",kind:"web"}]},
    {name:"web in a sibling app only",services:[{name:"site",root:"other",kind:"web"}]},
  ])("blocks before attachment: $name",async({services})=>{
    const {host,writes}=await openInspectionSection({state:"ready",rows:[]},{heading:/Dockerfile/i,skipPanel:true,
      result:{...selectedResult,plan:{...plan,root:"",services}, runtimePreview:{draftState:"unknown"}}});
    const add=actionButton(host,/^Add to draft$/i);expect(add.disabled).toBe(true);
    expect(host.textContent).toMatch(/web (?:service|process|target)|selected (?:app|folder)/i);
    await act(async()=>{add.click();});expect(writes).toEqual([]);expect(stage).not.toHaveBeenCalled();
  });
});
