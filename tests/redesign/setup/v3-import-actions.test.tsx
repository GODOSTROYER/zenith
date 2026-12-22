import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ConnectGithub } from "@/app/(product)/p/[slug]/setup/github/connect-github";

const { push, stage } = vi.hoisted(() => ({ push: vi.fn(), stage: vi.fn() }));
const router = { push };
const boot = { role: "admin", auth: { configured: true } };
const project = { workspaceId: "w", id: "p", slug: "portfolio", workingManifest: { version: 1, services: [], resources: [], bindings: [], routes: [] } };
vi.mock("next/navigation", () => ({
  useRouter: () => router, usePathname: () => "/p/portfolio/setup/github",
  useSearchParams: () => new URLSearchParams("step=choose"),
}));
vi.mock("@/components/shell/shell-context", () => ({ useShell: () => ({ boot }), useShellOptional: () => ({ boot }) }));
vi.mock("@/components/shell/project-context", () => { const read = () => ({ project }); return { useProjectData: read, useProjectDataOptional: read }; });
vi.mock("@/components/shell/use-project-href", () => ({ useProjectHref: () => (sub: string) => `/p/portfolio/${sub}` }));
vi.mock("@/components/screens/use-run-action", () => ({ useRunAction: () => ({ run: stage }) }));

const sha = "a".repeat(40);
const plan = { multiApp: false, needsAppChoice: false, apps: [], builds: [], services: [{ name: "web", root: "", kind: "web", port: 8080, confidence: "high" }],
  datastores: [{ kind: "postgres", root: "", supportedInV1: true }], envVars: [], migrations: [], risks: [], unknowns: [] };
const saved = (ref: string, version: number) => ({ projectId: "p", repository: "acme/web", bindingId: "b", ref, root: "", contextDir: "", version });
type Saved = ReturnType<typeof saved>;
function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>(r => { resolve = r; });
  return { promise, resolve };
}
/** Calls are to the real HTTP client/entry components. This fixture never contacts a GitHub or cloud endpoint. */
function fixture(options: { initial?: Saved; emptyBranches?: boolean; health?: string; attachGate?: ReturnType<typeof deferred> } = {}) {
  let source = options.initial ?? null, version = source?.version ?? 0, empty = !!options.emptyBranches;
  const writes: Array<{url: string; body: Record<string, unknown>}> = [], reads: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), "http://localhost"), path = url.pathname;
    const reply = (data: unknown) => new Response(JSON.stringify(data), { status: 200, headers: { "Content-Type": "application/json" } });
    expect(new Headers(init?.headers).get("x-zenith-workspace")).toBe("w");
    if (init?.method === "POST") {
      const body = JSON.parse(String(init.body)) as Record<string, unknown>;
      writes.push({ url: path, body });
      expect(path).toBe("/api/platform/v1/github/project-source");
      expect(body.expectedVersion).toBe(version);
      await options.attachGate?.promise;
      version++; source = saved(String(body.ref), version);
      return reply({ version, source });
    }
    reads.push(path);
    if (path.endsWith("/binding")) return reply({ appConfigured: true, nextCursor: null, bindings: [{ bindingId: "b", owner: "acme", repo: "web", repositoryId: 7, version: 1, state: "connected" }] });
    if (path.endsWith("/branches")) return reply({ defaultBranch: empty ? undefined : "main", nextCursor: null, branches: empty ? [] : ["main", "release"].map(name => ({ name, protected: false, commitSha: sha })) });
    if (path.endsWith("/inspect")) return reply({ viaBinding: true, bindingId: "b", owner: "acme", repo: "web", repositoryId: 7, bindingVersion: 1, commitSha: sha, truncated: false, unknowns: [], plan, runtimePreview: {draftState:"new",detected:{port:8080,hasHealthPath:!!options.health,healthPath:options.health}}, reviewChecks:{reasons:[],draftChecked:true},
      candidates: [{ root: "", strategy: "dockerfile", dockerfile: "Dockerfile", confidence: "high", note: "" }],
      buildSource: { repo: "acme/web", ref: sha, dockerfile: "Dockerfile", contextDir: "", contextDigest: "b".repeat(64) } });
    if (path.endsWith("/project-source")) return reply({ version, source });
    throw Error("Unexpected fixture request: " + path);
  }));
  return { writes, reads, enableBranches() { empty = false; } };
}
let unmount: undefined | (() => void);
async function openScreen() {
  const host = document.createElement("main"); document.body.append(host); const root = createRoot(host);
  await act(async () => { root.render(<ConnectGithub/>); });
  unmount = () => { act(() => root.unmount()); host.remove(); unmount = undefined; };
  return host;
}
function button(host: HTMLElement, name: RegExp) {
  const hit = Array.from(host.querySelectorAll<HTMLButtonElement>("button")).find(b => name.test(b.textContent?.trim() ?? ""));
  if (!hit) throw Error("No button matching " + name + "; controls: " + Array.from(host.querySelectorAll("button")).map(b=>b.textContent).join(", "));
  return hit;
}
async function click(host: HTMLElement, name: RegExp) {
  const b = button(host, name); expect(b.disabled).toBe(false); await act(async () => b.click());
}
afterEach(() => { unmount?.(); vi.unstubAllGlobals(); push.mockReset(); stage.mockReset(); });

describe("V3 first import: actions visible to a first-time workspace admin", () => {
  it("only reads before the explicit add; attaches source then stages exactly one service, not a deploy", async () => {
    const f = fixture(); stage.mockResolvedValue({ ok: true }); const page = await openScreen();
    expect(f.writes).toHaveLength(0); expect(stage).not.toHaveBeenCalled();
    expect(page.textContent).toMatch(/nothing deploys|does not deploy|won.t deploy/i);
    await click(page, /^Add to draft$/i);
    expect(f.writes).toHaveLength(1); expect(f.writes[0].body).toMatchObject({ projectId: "p", bindingId: "b", ref: "main", expectedVersion: 0 });
    expect(stage.mock.calls.map(c=>c[0])).toEqual(["system.addService"]);
    expect(stage.mock.calls[0][1].input).toMatchObject({ projectId: "p", kind: "web", ref: sha });
    expect(push.mock.calls).toEqual([["/p/portfolio/setup/review"]]);
  });
  it("does not silently save a detected health probe and stages it only on an explicit checked Add to draft",async()=>{
    const f=fixture({health:"/healthz"});stage.mockResolvedValue({ok:true});const page=await openScreen();
    const box=Array.from(page.querySelectorAll("label")).find(label=>label.textContent?.includes("Use detected health path /healthz"))?.querySelector<HTMLInputElement>('input[type="checkbox"]');
    expect(box).toBeDefined();expect(box?.checked).toBe(false);expect(f.writes).toHaveLength(0);
    await act(async()=>box!.click());expect(box?.checked).toBe(true);expect(stage).not.toHaveBeenCalled();
    await click(page,/^Add to draft$/i);expect(stage).toHaveBeenCalledOnce();expect(stage.mock.calls[0][1].input.healthPath).toBe("/healthz");
  });
  it("resumes a partial save without posting another attach or leaving the failed screen", async () => {
    const f = fixture(); stage.mockResolvedValueOnce(undefined).mockResolvedValueOnce({ ok: true }); const page = await openScreen();
    await click(page, /^Add to draft$/i);
    expect(push).not.toHaveBeenCalled(); expect(page.textContent).toMatch(/source (?:is |was |already )?(?:saved|attached)/i);
    await click(page, /^Continue draft$/i);
    expect(f.writes).toHaveLength(1); expect(stage).toHaveBeenCalledTimes(2);
    expect(stage.mock.calls[0][1]).toEqual(stage.mock.calls[1][1]); expect(push).toHaveBeenCalledTimes(1);
  });
  it("shows the current and proposed branch before replacing and never quietly attaches on selection", async () => {
    const f = fixture({ initial: saved("release", 4) }); stage.mockResolvedValue({ ok: true }); const page = await openScreen();
    const select = [...page.querySelectorAll<HTMLButtonElement>('[role="combobox"]')].find(control =>
      document.getElementById(control.getAttribute("aria-labelledby") ?? "")?.textContent === "Branch");
    expect(select?.textContent).toContain("release");
    await act(async () => { select!.click(); });
    const option = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(item =>
      /^main(?:\s|$)/.test(item.textContent?.trim() ?? ""));
    expect(option).toBeDefined();
    await act(async () => { option!.click(); });
    const replace = button(page, /^Replace source and add to draft$/i);
    // The two revision names must appear in a single visible comparison, not just in the options.
    const comparison = [...page.querySelectorAll("p")].find(p => p.textContent?.startsWith("Replace "));
    expect(comparison?.textContent).toMatch(/release.*main/);
    expect(f.writes).toHaveLength(0); expect(stage).not.toHaveBeenCalled();
    await act(async () => replace.click());
    expect(f.writes.map(w=>[w.body.expectedVersion,w.body.ref])).toEqual([[4,"main"]]);
    expect(stage).toHaveBeenCalledOnce(); expect(push).toHaveBeenCalledOnce();
  });
  it("when an already-dispatched attach settles after leaving, it does not stage a new service or navigate", async () => {
    const gate=deferred();const f=fixture({attachGate:gate});stage.mockResolvedValue({ok:true});const page=await openScreen();
    await click(page,/^Add to draft$/i);expect(f.writes).toHaveLength(1);
    expect(button(page,/^Cancel$/i).disabled).toBe(true);
    expect([...page.querySelectorAll("a")].some(a => /^(?:back|connect another repository)$/i.test(a.textContent?.trim() ?? ""))).toBe(false);
    unmount?.();await act(async()=>gate.resolve());
    expect(stage).not.toHaveBeenCalled();expect(push).not.toHaveBeenCalled();
  });
  it("does not navigate when an already-dispatched service stage settles after leaving", async () => {
    const gate=deferred();const f=fixture();stage.mockImplementation(async()=>{await gate.promise;return {ok:true};});const page=await openScreen();
    await click(page,/^Add to draft$/i);expect(f.writes).toHaveLength(1);expect(stage).toHaveBeenCalledOnce();
    unmount?.();await act(async()=>gate.resolve());expect(push).not.toHaveBeenCalled();
  });
  it("an empty branch list has visible recovery; retrying branches makes no writes", async () => {
    const f=fixture({emptyBranches:true});const page=await openScreen();
    expect(button(page,/^Add to draft$/i).disabled).toBe(true);expect(page.textContent).toMatch(/no branches/i);
    expect(page.textContent).toMatch(/first (?:commit|branch)|push a (?:commit|branch)|choose another repository/i);
    f.enableBranches();await click(page,/^(?:Retry|Refresh) branches$/i);expect(button(page,/^Add to draft$/i).disabled).toBe(false);
    expect(f.writes).toHaveLength(0);expect(stage).not.toHaveBeenCalled();
  });
});
