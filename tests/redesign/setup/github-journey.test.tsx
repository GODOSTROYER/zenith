import { captureReviewFragment } from "../capture-review-fragment";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { ConnectGithub } from "@/app/(product)/p/[slug]/setup/github/connect-github";
import type { SourcePlan } from "@/lib/analysis/summary";
import { FirstProject } from "@/app/(product)/overview/first-project";
import { ProjectsHome } from "@/app/(product)/overview/projects-home";

const { push, run } = vi.hoisted(() => ({ push: vi.fn(), run: vi.fn() }));
const router = { push, back: vi.fn() };
const shell = { boot: { role: "admin", workspace:{id:"workspace",name:"Workspace"}, user:{id:"reviewer"}, auth: { configured: true } } };
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/overview", useSearchParams: () => new URLSearchParams() }));
vi.mock("@/components/shell/shell-context", () => ({ useShell: () => shell, useShellOptional: () => shell }));
vi.mock("@/components/shell/project-context", () => { const read = () => ({ project: { workspaceId: "workspace", id: "project", slug: "portfolio", workingManifest: { version: 1, services: [], resources: [], bindings: [], routes: [] } } }); return { useProjectData: read, useProjectDataOptional: read }; });
vi.mock("@/components/shell/use-project-href", () => ({ useProjectHref: () => (sub: string) => `/p/portfolio/${sub}` }));
vi.mock("@/components/screens/use-run-action", () => ({ useRunAction: () => ({ run }) }));

const json = (body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } }));
const infraPlan = {
  multiApp: false, needsAppChoice: false, apps: [], builds: [],
  services: [{ name: "web", root: "", kind: "web", port: 8080, startCommand: "SECRET-COMMAND-CANARY", confidence: "medium" }],
  datastores: [{ kind: "postgres", root: "", supportedInV1: true }, { kind: "mongodb", root: "", supportedInV1: false }],
  envVars: [{ name: "DATABASE_URL", classification: "secret", roots: [""] }],
  migrations: [{ root: "", tool: "prisma", command: "SECRET-MIGRATION-CANARY" }], risks: [], unknowns: ["Confirm the database owner."],
} satisfies SourcePlan;
function connectedFixture(url: URL) {
  const commit = "a".repeat(40), df = { root: "", strategy: "dockerfile", dockerfile: "Dockerfile", confidence: "high", note: "" };
  if (url.pathname.endsWith("/binding")) return json({ appConfigured: true, nextCursor: "next", bindings:
    [{ bindingId: "binding", owner: "acme", repo: "web", repositoryId: 7, version: 1, state: "connected" }] });
  if (url.pathname.endsWith("/branches")) return json({ branches: [{ name: "main", commitSha: commit }], defaultBranch: "main", nextCursor: "2" });
  if (url.pathname.endsWith("/project-source")) return json({ source: null, version: 0 });
  if (url.pathname.endsWith("/inspect")) return json({ owner: "acme", repo: "web", viaBinding: true,
    repositoryId: 7, bindingId: "binding", bindingVersion: 1, commitSha: commit, candidates: [df], selected: df,
    truncated: false, unknowns: [], plan: infraPlan, runtimePreview: { draftState: "new", detected: { port: 8080 } },
    buildSource: { repo: "acme/web", ref: commit, dockerfile: "Dockerfile", contextDir: "", contextDigest: "b".repeat(64) } });
  throw Error("Unexpected request");
}
let cleanup: (() => void) | undefined;
function resetMount() { cleanup?.(); cleanup = undefined; }
function render(el: React.ReactNode) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host); act(() => root.render(el));
  cleanup = () => { act(() => root.unmount()); host.remove(); };
  return host;
}
const button = (el: HTMLElement, label: string) => [...el.querySelectorAll("button")].find(b => b.textContent === label)!;
const click = async (button: HTMLButtonElement) => {
  expect(button.disabled).toBe(false);
  await act(async () => { button.click(); });
};
afterEach(() => { shell.boot.role = "admin"; cleanup?.(); vi.unstubAllGlobals(); push.mockReset(); run.mockReset(); });

describe("GitHub import from the user's entry point", () => {
  it("links both fresh and returning users directly into the project import flow", () => {
    for (const el of [<FirstProject key="empty" expectedWorkspaceId="workspace"/>, <ProjectsHome key="home" expectedWorkspaceId="workspace" expectedPrincipalId="reviewer" projects={[]} recent={[]} fallbackLabels={[]}/>]) {
      const host = render(el);
      const link = [...host.querySelectorAll("a")].find(a => ["Start GitHub import","Import from GitHub"].includes(a.textContent || ""));
      expect(link?.getAttribute("href")).toBe("/projects/new?source=github");
      resetMount();
    }
  });
  it("offers one first action the actual role can use; never makes a viewer an import link", () => {
    const admin = render(<FirstProject expectedWorkspaceId="workspace" />);
    expect(admin.querySelector("a")?.textContent).toBe("Start GitHub import");
    expect(admin.querySelector('[data-tour="first-github-import"]')?.getAttribute("href")).toBe("/projects/new?source=github");
    expect(admin.querySelector('[data-tour="new-project"]')).toBeNull();
    resetMount();
    shell.boot.role = "editor";
    const editor = render(<FirstProject expectedWorkspaceId="workspace" />);
    expect(editor.querySelector("a")?.textContent).toBe("Create a project");
    expect(editor.textContent).toContain("A workspace admin can connect a GitHub repository");
    expect(editor.querySelector('[data-tour="new-project"]')?.getAttribute("href")).toBe("/projects/new");
    expect(editor.querySelector('[data-tour="first-github-import"]')).toBeNull();
    expect(editor.querySelector('a[href*="source=github"]')).toBeNull();
    resetMount();
    shell.boot.role = "viewer";
    const viewer = render(<FirstProject expectedWorkspaceId="workspace" />);
    expect(viewer.textContent).toContain("How to get access");
    expect(viewer.querySelector('[data-tour="get-access"]')).not.toBeNull();
    expect(viewer.querySelector('[data-tour="first-github-import"], [data-tour="new-project"]')).toBeNull();
    expect(viewer.querySelector('a[href^="/projects/new"]')).toBeNull();
  });
  it.each([
    ["binding", 401], ["binding", 403], ["binding", 404], ["binding", 503],
    ["branches", 401], ["branches", 403], ["branches", 404], ["branches", 503],
  ] as const)("uses only the still-authorized GitHub draft after paging %s returns %i", async (endpoint, status) => {
    const read = vi.fn(async (raw: RequestInfo | URL, init?: RequestInit) => {
      expect(init?.method ?? "GET").toBe("GET");
      const u = new URL(String(raw), "http://localhost");
      if (u.pathname.endsWith("/" + endpoint) && u.searchParams.has("cursor"))
        return new Response(JSON.stringify({ error: { message: "Unavailable" } }), { status });
      return connectedFixture(u);
    });
    vi.stubGlobal("fetch", read);
    const el = render(<ConnectGithub/>); await act(async () => {});
    expect(button(el, "Add to draft").disabled).toBe(false);
    const more = endpoint === "binding" ? "Load more repositories" : "Load more branches";
    await click(button(el, more));
    expect(button(el, "Add to draft")?.disabled === false).toBe(status === 503);
    expect(el.textContent?.includes("Dockerfile detected")).toBe(status === 503);
    if (status !== 503) {
      expect(button(el, more)).toBeUndefined();
      await click(button(el, "Retry"));
      expect(button(el, "Add to draft").disabled).toBe(false);
    }
    expect(run).not.toHaveBeenCalled();
  });

  it("does not attach a stale source if the repository read is denied during a pending draft recheck", async () => {
    let deny!: () => void, release!: () => void, sourceReads = 0;
    const writes: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (raw: RequestInfo | URL, init?: RequestInit) => {
      const u = new URL(String(raw), "http://localhost");
      if (init?.method === "POST") writes.push(u.pathname);
      if (u.pathname.endsWith("/branches") && u.searchParams.has("cursor")) {
        await new Promise<void>(resolve => { deny = resolve; });
        return new Response("{}", { status: 403 });
      }
      if (u.pathname.endsWith("/project-source") && ++sourceReads === 2) await new Promise<void>(resolve => { release = resolve; });
      return connectedFixture(u);
    }));
    const el = render(<ConnectGithub/>); await act(async () => {});
    await click(button(el, "Load more branches"));
    await click(button(el, "Add to draft"));
    expect(release).toBeTypeOf("function");
    await act(async () => { deny(); });
    await act(async () => { release(); });
    expect(writes).toEqual([]);
    expect(button(el, "Add to draft").disabled).toBe(true);
    expect(run).not.toHaveBeenCalled();
    expect(push).not.toHaveBeenCalled();
  });

  it("offers a read-only retry, not an empty repository claim, when the inventory payload is malformed", async () => {
    vi.stubGlobal("fetch", vi.fn(async (raw: RequestInfo | URL) => connectedFixture(new URL(String(raw), "http://localhost")))
      .mockImplementationOnce(async () => json({ appConfigured: true })));
    const el = render(<ConnectGithub/>); await act(async () => {});
    expect(el.textContent).toContain("GitHub access couldn't be read");
    expect(button(el, "Authorize GitHub").disabled).toBe(true);
    await click(button(el, "Retry"));
    expect(button(el, "Add to draft").disabled).toBe(false);
    expect(run).not.toHaveBeenCalled();
  });

  it("finds a connected repository beyond page one, respects a non-main default, preserves selection when paging and resumes a partial write", async () => {
    const observed: string[] = [];
    let attached: Record<string, unknown> | null = null;
    const commit = "a".repeat(40), digest = "b".repeat(64);
    const mocked = vi.fn(async (raw: RequestInfo | URL, init?: RequestInit) => {
      const u = new URL(String(raw), "http://localhost");
      observed.push(`${init?.method ?? "GET"} ${u.pathname}${u.search}`);
      expect(new Headers(init?.headers).get("x-zenith-workspace")).toBe("workspace");
      if (u.pathname.endsWith("/binding")) {
        const second = u.searchParams.has("cursor");
        return json({ appConfigured: true, nextCursor: second ? null : "next", bindings: [second ?
          { bindingId: "binding", owner: "acme", repo: "web", repositoryId: 7, version: 1, state: "connected" } :
          { bindingId: "old", owner: "acme", repo: "old", repositoryId: 2, version: 1, state: "revoked" }] });
      }
      if (u.pathname.endsWith("/branches")) return json(u.searchParams.has("cursor")
        ? { branches: [{ name: "feature", protected: false, commitSha: commit }], nextCursor: null }
        : { branches: [{ name: "main", protected: false, commitSha: commit }], defaultBranch: "production", nextCursor: "2" });
      if (u.pathname.endsWith("/inspect")) {
        expect(u.searchParams.get("ref")).toBe("production");
        return json({ owner: "acme", repo: "web", viaBinding: true, repositoryId: 7, bindingId: "binding", bindingVersion: 1, commitSha: commit,
          candidates: [{ root: "", strategy: "dockerfile", dockerfile: "Dockerfile", confidence: "high", note: "" }], monorepo: false, truncated: false, unknowns: [],
          plan: infraPlan, runtimePreview:{draftState:"new",detected:{port:8080,hasHealthPath:false}}, reviewChecks: { reasons: ["database-owner"], draftChecked: true }, importConfiguration: { state: "ready", rows: [{ name: "DATABASE_URL", classification: "secret", status: "Not staged" }] },
          buildSource: { repo: "acme/web", ref: commit, dockerfile: "Dockerfile", contextDir: "", contextDigest: digest } });
      }
      if (u.pathname.endsWith("/project-source")) {
        if (init?.method === "POST") {
          expect(attached).toBeNull();
          const body = JSON.parse(String(init.body));
          expect(body.expectedVersion).toBe(0);
          attached = { ...body, repository: "acme/web", version: 1 };
        }
        return json({ source: attached, version: attached ? 1 : 0 });
      }
      throw Error("Unexpected request");
    });
    vi.stubGlobal("fetch", mocked);
    run.mockResolvedValueOnce(undefined).mockResolvedValueOnce({ ok: true });
    const el = render(<ConnectGithub/>);
    await act(async () => {});
    await click(button(el, "Load more repositories"));
    expect(el.querySelector("h1")?.textContent).toBe("Choose a repository");
    expect(el.textContent).toContain("production · default");
    const rec = el.querySelector<HTMLElement>('[aria-label="Infrastructure recommendation"]')!;
    expect(rec).not.toBeNull();
    expect(rec.querySelector("dl")?.textContent).toContain("Web service");
    expect(rec.querySelector("dl")?.textContent).toContain("PostgreSQL");
    expect(rec.querySelector("dl")?.textContent).toContain("acme/web");
    expect(rec.textContent).toContain("Dockerfile");
    expect(el.textContent).toMatch(/nothing deploys|does not deploy/i);
    expect(el.textContent).toContain("Dockerfile detected");
    expect(el.textContent).not.toContain("Ready to build");
    const panels = [...rec.querySelectorAll<HTMLDetailsElement>("details[name]")];
    expect(panels).toHaveLength(3);
    expect(new Set(panels.map(p => p.name)).size).toBe(1);
    expect(panels.every(p => !p.open)).toBe(true);
    captureReviewFragment("github-import", el);
    expect(panels[0].querySelector("summary")?.textContent).toMatch(/runtime.*3000/i);
    expect(panels.slice(1).map(p => p.querySelector("summary")!.textContent)).toEqual([
      "Environment variables1 not staged","Before deployment3 checks",
    ]);
    const baselineReads = [...observed];
    for (const panel of panels) {
      await act(async () => { panel.querySelector("summary")!.click(); });
      expect(panel.open).toBe(true);
    }
    expect(panels[0].textContent).toMatch(/Detected port.{0,20}8080/i);
    expect(panels[0].textContent).toMatch(/draft port.{0,20}3000/i);
    expect(panels[0].textContent).toMatch(/PostgreSQL/i);
    expect(panels[0].textContent).toMatch(/MongoDB.{0,90}external|external.{0,90}MongoDB/i);
    expect(panels[1].textContent).toContain("DATABASE_URL");
    expect(panels[1].textContent).toMatch(/not staged/i);
    expect(panels[2].textContent).toMatch(/health (?:check|endpoint)/i);
    const checkRows = [...panels[2].querySelectorAll("li")];
    expect(checkRows).toHaveLength(3);
    expect(checkRows.some(r => /postgresql/i.test(r.textContent ?? "") && /owns|owner|hosting|managed/i.test(r.textContent ?? ""))).toBe(true);
    expect(checkRows.some(r => /mongodb/i.test(r.textContent ?? "") && /external/i.test(r.textContent ?? ""))).toBe(true);
    expect(rec.textContent).not.toContain("SECRET-COMMAND-CANARY");
    expect(rec.textContent).not.toContain("SECRET-MIGRATION-CANARY");
    expect(observed).toEqual(baselineReads);
    expect(run).not.toHaveBeenCalled();
    await click(button(el, "Load more branches"));
    expect(el.querySelectorAll("select")[1].value).toBe("production");
    expect(el.textContent).toContain("feature");
    const portChoice = el.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    expect(portChoice.checked).toBe(false);
    expect(portChoice.parentElement?.textContent).toContain("Use detected port 8080");
    await act(async () => { portChoice.click(); });
    expect(portChoice.checked).toBe(true);
    expect(panels[0].querySelector("summary")?.textContent).toContain("8080");
    expect(panels[0].contains(portChoice)).toBe(true);
    await click(button(el, "Add to draft"));
    expect(el.textContent).toContain("Source saved.");
    await click(button(el, "Continue draft"));
    expect(run).toHaveBeenCalledTimes(2);
    expect(run.mock.calls[0][1]).toEqual(run.mock.calls[1][1]);
    expect(run.mock.calls[1][1].input).toMatchObject({ ref: commit, dockerfile: "Dockerfile", githubImport: { bindingId: "binding", branch: "production", proof: { contextDigest: digest } } });
    expect(run.mock.calls[1][1].input.port).toBe(8080);
    expect(observed.filter(p => p.startsWith("POST "))).toEqual(["POST /api/platform/v1/github/project-source"]);
    expect(push).toHaveBeenCalledWith("/p/portfolio/setup/review");
  });
  it("does not present cross-app infrastructure for an unchosen folder and discards the old plan after switching branches", async () => {
    const commit = "a".repeat(40);
    const candidates = [{ root: "", strategy: "dockerfile", dockerfile: "Dockerfile", confidence: "high", note: "" }];
    const inspected: URL[] = [];
    let releaseSlow: (() => void) | undefined;
    const apps = ["", "examples/web", "examples/api"].map(root => ({ root, name: root || "root", serviceCount: 1, datastores: [] }));
    const mocked = vi.fn(async (raw: RequestInfo | URL, init?: RequestInit) => {
      expect(init?.method ?? "GET").toBe("GET");
      const u = new URL(String(raw), "http://localhost");
      if (u.pathname.endsWith("/binding")) return json({ appConfigured: true, nextCursor: null, bindings:
        [{ bindingId: "binding", owner: "acme", repo: "web", repositoryId: 7, version: 1, state: "connected" }] });
      if (u.pathname.endsWith("/branches")) return json({ branches: ["main", "slow", "older"].map(name => ({ name, protected: false, commitSha: commit })), defaultBranch: "main", nextCursor: null });
      if (u.pathname.endsWith("/project-source")) return json({ source: null, version: 0 });
      if (u.pathname.endsWith("/inspect")) {
        inspected.push(u);
        if (u.searchParams.get("ref") === "slow")
          await new Promise<void>(resolve => { releaseSlow = resolve; }); // ignores abort deliberately
        const selectedRoot = u.searchParams.get("root");
        return json({ owner: "acme", repo: "web", viaBinding: true, bindingId: "binding", bindingVersion: 1, repositoryId: 7,
          commitSha: commit, candidates: selectedRoot ? [{ ...candidates[0], root: selectedRoot }] : candidates, selected: selectedRoot ? { ...candidates[0], root: selectedRoot } : candidates[0], truncated: false, unknowns: [],
          ...(selectedRoot ? {buildSource:{repo:"acme/web",ref:commit,dockerfile:"Dockerfile",contextDir:"",contextDigest:"b".repeat(64)},
            runtimePreview: {draftState:selectedRoot === "examples/api" ? "unknown":"new",detected:{port:8080,hasHealthPath:false}},
            reviewChecks: { reasons:[], draftChecked:true } } : {}),
          ...(u.searchParams.get("ref") === "older" ? {} : { plan: selectedRoot ? { ...infraPlan, multiApp: true, apps, root: selectedRoot,
            datastores: infraPlan.datastores.map(store => ({...store,root:selectedRoot})),
            services: selectedRoot === "examples/api" ? [{ ...infraPlan.services[0], root: selectedRoot }, { ...infraPlan.services[0], name: "other", root: selectedRoot, port: 8081 }] :
              [{ ...infraPlan.services[0], root: selectedRoot }] } :
            { ...infraPlan, multiApp: true, needsAppChoice: true, apps } }) });
      }
      throw Error("Unexpected request");
    });
    vi.stubGlobal("fetch", mocked);
    const el = render(<ConnectGithub/>);
    await act(async () => {});
    expect(el.textContent).toContain("Choose an app folder");
    expect(el.textContent).not.toContain("MongoDB");
    expect(button(el, "Add to draft").disabled).toBe(true);
    const change = async (select: HTMLSelectElement, value: string) => act(async () => {
      select.value = value;
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await change(el.querySelectorAll("select")[2], "examples/web");
    expect(inspected.at(-1)?.searchParams.get("ref")).toBe(commit);
    expect(inspected.at(-1)?.searchParams.get("root")).toBe("examples/web");
    expect(el.textContent).toMatch(/MongoDB.{0,90}external|external.{0,90}MongoDB/i);
    const optIn = el.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    await act(async () => { optIn.click(); });
    expect(optIn.checked).toBe(true);
    await change(el.querySelectorAll("select")[2], "examples/api");
    expect(el.querySelector('input[type="checkbox"]')).toBeNull();
    await change(el.querySelectorAll("select")[2], "examples/web");
    expect(el.querySelector<HTMLInputElement>('input[type="checkbox"]')?.checked).toBe(false);
    await change(el.querySelectorAll("select")[2], "examples/api");
    expect(inspected.at(-1)?.searchParams.get("ref")).toBe(commit);
    expect(inspected.at(-1)?.searchParams.get("root")).toBe("examples/api");
    expect(el.textContent).toContain("App folder: examples/api");
    await change(el.querySelectorAll("select")[1], "slow");
    expect(typeof releaseSlow).toBe("function");
    expect(el.textContent).not.toContain("MongoDB");
    await change(el.querySelectorAll("select")[1], "older");
    await act(async () => { releaseSlow!(); });
    expect(el.textContent).toContain("No infrastructure recommendation was returned");
    expect(el.textContent).not.toContain("MongoDB");
    expect(run).not.toHaveBeenCalled();
  });

  it("inspects the attached folder with its existing context and resumes without replacement", async () => {
    const commit = "a".repeat(40), contextDir = "apps/web";
    const source = { projectId: "project", bindingId: "binding", repository: "acme/web", ref: "main", root: "apps/web", contextDir, version: 3 };
    const contexts: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (raw: RequestInfo | URL, init?: RequestInit) => {
      expect(init?.method ?? "GET").toBe("GET");
      const u = new URL(String(raw), "http://localhost");
      if (u.pathname.endsWith("/binding")) return json({ appConfigured: true, nextCursor: null, bindings:
        [{ bindingId: "binding", owner: "acme", repo: "web", repositoryId: 7, version: 1, state: "connected" }] });
      if (u.pathname.endsWith("/branches")) return json({ branches: [{ name: "main", commitSha: commit }], defaultBranch: "main", nextCursor: null });
      if (u.pathname.endsWith("/project-source")) return json({ source, version: 3 });
      if (u.pathname.endsWith("/inspect")) {
        const root = u.searchParams.get("root") ?? "", context = u.searchParams.get("contextDir") ?? "";
        contexts.push(context);
        const candidate = { root: "apps/web", strategy: "dockerfile", dockerfile: "apps/web/Dockerfile", confidence: "high", note: "" };
        return json({ owner: "acme", repo: "web", viaBinding: true, bindingId: "binding", bindingVersion: 1, repositoryId: 7, commitSha: commit,
          candidates: [candidate], selected: candidate, truncated: false, unknowns: [],
          plan:{...infraPlan,root:"apps/web",services:[{...infraPlan.services[0],root:"apps/web"}]},
          runtimePreview:{draftState:"new",detected:{port:8080,hasHealthPath:false}},
          reviewChecks:{reasons:[],draftChecked:true},
          ...(root ? { buildSource: { repo: "acme/web", ref: commit, dockerfile: candidate.dockerfile, contextDir: context, contextDigest: "2".repeat(64) } } : {}) });
      }
      throw Error("Unexpected request");
    }));
    run.mockResolvedValue({ ok: true });
    const el = render(<ConnectGithub/>);
    await act(async () => {});
    expect(contexts.at(-1)).toBe(contextDir);
    expect(el.textContent).not.toContain("Replace source and add to draft");
    await click(button(el, "Continue draft"));
    expect(run.mock.calls[0][1].input.githubImport.proof.contextDir).toBe(contextDir);
    expect(push).toHaveBeenCalledWith("/p/portfolio/setup/review");
  });

  it.each(["commit", "grant"])("refuses to attach when nested Dockerfile proof changes %s", async (change) => {
    const reviewed = "a".repeat(40);
    let posts = 0;
    const read = vi.fn(async (raw: RequestInfo | URL, init?: RequestInit) => {
      const u = new URL(String(raw), "http://localhost");
      if (init?.method === "POST") posts++;
      if (u.pathname.endsWith("/binding")) return json({ appConfigured: true, nextCursor: null, bindings:
        [{ bindingId: "binding", owner: "acme", repo: "web", repositoryId: 7, version: 1, state: "connected" }] });
      if (u.pathname.endsWith("/branches")) return json({ branches: [{ name: "main", commitSha: reviewed }], defaultBranch: "main", nextCursor: null });
      if (u.pathname.endsWith("/project-source")) return json({ source: null, version: 0 });
      if (u.pathname.endsWith("/inspect")) {
        const hasRoot = Boolean(u.searchParams.get("root"));
        if (hasRoot) expect(u.searchParams.get("ref")).toBe(reviewed);
        const candidate = { root: "apps/web", strategy: "dockerfile", dockerfile: "apps/web/Dockerfile", confidence: "high", note: "" };
        const commit = hasRoot && change === "commit" ? "b".repeat(40) : reviewed;
        return json({
          owner: "acme", repo: "web", viaBinding: true, bindingId: "binding", bindingVersion: hasRoot && change === "grant" ? 2 : 1, repositoryId: 7,
          commitSha: commit, candidates: [candidate], selected: candidate, monorepo: true, truncated: false, unknowns: [],
          ...(hasRoot ? { buildSource: { repo: "acme/web", ref: commit, dockerfile: candidate.dockerfile, contextDir: candidate.root, contextDigest: "1".repeat(64) } } : {}),
        });
      }
      throw Error("Unexpected request");
    });
    vi.stubGlobal("fetch", read);
    const el = render(<ConnectGithub/>);
    await act(async () => {});
    expect(button(el, "Add to draft").disabled).toBe(true);
    expect(el.textContent).toContain("The inspected revision or repository grant changed");
    expect(posts).toBe(0);
    expect(run).not.toHaveBeenCalled();
  });

});
