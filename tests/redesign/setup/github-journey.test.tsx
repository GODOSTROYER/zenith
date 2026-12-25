import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { ConnectGithub } from "@/app/(product)/p/[slug]/setup/github/connect-github";
import type { SourcePlan } from "@/lib/analysis/summary";
import { FirstProject } from "@/app/(product)/overview/first-project";
import { ProjectsHome } from "@/app/(product)/overview/projects-home";

const { push, run } = vi.hoisted(() => ({ push: vi.fn(), run: vi.fn() }));
const router = { push, back: vi.fn() };
const shell = { boot: { role: "admin", auth: { configured: true } } };
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/overview", useSearchParams: () => new URLSearchParams() }));
vi.mock("@/components/shell/shell-context", () => ({ useShell: () => shell, useShellOptional: () => shell }));
const manifest = vi.hoisted(() => ({ version: 1, services: [] as object[], resources: [], bindings: [], routes: [] }));
vi.mock("@/components/shell/project-context", () => ({ useProjectData: () => ({ project: { workspaceId: "workspace", id: "project", slug: "portfolio", workingManifest: manifest } }) }));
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
const findings = { format: "zenith.github-import.v1", port: { value: 8080, evidence: [{ path: "Dockerfile", line: 4 }] },
  envVars: [{ name: "DATABASE_URL", classification: "secret", evidence: [{ path: "src/db.ts", line: 7 }] }],
  datastores: [{ kind: "postgres", supported: true, evidence: [{ path: "package.json", line: 9 }] }, { kind: "mongodb", supported: false, evidence: [] }],
  migrations: [{ tool: "prisma", evidence: [] }], context: { basis: "copy_sources", evidence: [] }, risks: ["No lockfile was found."], unknowns: ["Confirm the database owner."], truncated: false };
let cleanup: (() => void) | undefined;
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
afterEach(() => { cleanup?.(); vi.unstubAllGlobals(); push.mockReset(); run.mockReset(); manifest.services = []; });

describe("GitHub import from the user's entry point", () => {
  it("links both fresh and returning users directly into the project import flow", () => {
    for (const el of [<FirstProject key="empty"/>, <ProjectsHome key="home" projects={[]} recent={[]} fallbackLabels={[]}/>]) {
      const host = render(el);
      const link = [...host.querySelectorAll("a")].find(a => a.textContent === "Import from GitHub");
      expect(link?.getAttribute("href")).toBe("/projects/new?source=github");
      cleanup?.(); cleanup = undefined;
    }
  });
  it("finds a connected repository beyond page one, respects a non-main default, preserves selection when paging and resumes a partial write", async () => {
    const observed: string[] = [], recorded: object[] = [];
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
        return json({ owner: "acme", repo: "web", viaBinding: true, repositoryId: 7, bindingId: "binding", commitSha: commit,
          candidates: [{ root: "", strategy: "dockerfile", dockerfile: "Dockerfile", confidence: "high", note: "" }], monorepo: false, truncated: false, unknowns: [],
          plan: infraPlan, dockerfiles: ["Dockerfile"], importFindings: findings,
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
      if (u.pathname.endsWith("/build-draft")) { recorded.push(JSON.parse(String(init!.body))); return json({ services: [] }); }
      throw Error("Unexpected request");
    });
    vi.stubGlobal("fetch", mocked);
    run.mockResolvedValueOnce(undefined).mockResolvedValueOnce({ ok: true, data: { serviceId: "svc" } });
    const el = render(<ConnectGithub/>);
    await act(async () => {});
    await click(button(el, "Load more repositories"));
    expect(el.querySelector("h1")?.textContent).toBe("Choose a repository");
    expect(el.textContent).toContain("production · default");
    expect(el.textContent).toContain("Dockerfile detected");
    // Everything a person needs to judge is on screen before Continue, with where it came from.
    const built = el.querySelector<HTMLElement>('section[aria-label="What will be built"]')!;
    expect(built.textContent).toContain(commit.slice(0, 12)); expect(built.textContent).toContain("production");
    const unsure = el.querySelector<HTMLElement>('[aria-label="Not sure yet"]')!.textContent!;
    expect(unsure).toContain("DATABASE_URL"); expect(unsure).toContain("src/db.ts:7");
    expect(unsure).toContain("PostgreSQL"); expect(unsure).toContain("package.json:9");
    expect(unsure).toContain("MongoDB. Zenith does not create it"); expect(unsure).toContain("Prisma migrations");
    expect(unsure).toContain("Confirm the database owner."); expect(unsure).toContain("No health endpoint was found");
    expect(el.textContent).toContain("No lockfile was found.");
    expect(el.textContent).not.toContain("SECRET-COMMAND-CANARY"); expect(el.textContent).not.toContain("SECRET-MIGRATION-CANARY");
    expect(run).not.toHaveBeenCalled();
    await click(button(el, "Load more branches"));
    expect(el.querySelectorAll("select")[1].value).toBe("production");
    expect(el.textContent).toContain("feature");
    expect([...el.querySelectorAll("input")].map(i => i.value)).toEqual(["web", "8080", ""]);
    await click(button(el, "Continue"));
    expect(el.textContent).toContain("The source is attached.");
    await click(button(el, "Continue"));
    expect(run).toHaveBeenCalledTimes(2);
    expect(run.mock.calls[0][1]).toEqual(run.mock.calls[1][1]);
    expect(run.mock.calls[1][1].input).toMatchObject({ ref: commit, dockerfile: "Dockerfile", githubImport: { bindingId: "binding", branch: "production", proof: { contextDigest: digest } } });
    expect(run.mock.calls[1][1].input.port).toBe(8080);
    expect(observed.filter(p => p.startsWith("POST "))).toEqual(["POST /api/platform/v1/github/project-source", "POST /api/platform/v1/github/build-draft?step=inspect"]);
    expect(recorded).toEqual([{ projectId: "project", serviceId: "svc", branch: "production", root: "" }]);
    expect(push).toHaveBeenCalledWith("/p/portfolio/setup/review");
  });
  it("does not present another app's findings for an unchosen folder and discards them after switching branches", async () => {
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
        return json({ owner: "acme", repo: "web", viaBinding: true, bindingId: "binding", repositoryId: 7,
          commitSha: commit, candidates: selectedRoot ? [{ ...candidates[0], root: selectedRoot }] : candidates, selected: selectedRoot ? { ...candidates[0], root: selectedRoot } : candidates[0], truncated: false, unknowns: [],
          ...(selectedRoot ? { dockerfiles: ["Dockerfile"], buildSource: { repo: "acme/web", ref: commit, dockerfile: "Dockerfile", contextDir: "", contextDigest: "b".repeat(64) },
            importFindings: selectedRoot === "examples/api" ? { ...findings, port: undefined, datastores: [] } : findings } : {}),
          ...(u.searchParams.get("ref") === "older" ? {} : { plan: selectedRoot ? { ...infraPlan, multiApp: true, apps, root: selectedRoot,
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
    expect(button(el, "Continue").disabled).toBe(true);
    const change = async (select: HTMLSelectElement, value: string) => act(async () => {
      select.value = value;
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await change(el.querySelectorAll("select")[2], "examples/web");
    expect(inspected.at(-1)?.searchParams.get("ref")).toBe(commit);
    expect(inspected.at(-1)?.searchParams.get("root")).toBe("examples/web");
    expect(el.textContent).toContain("MongoDB");
    const values = () => [...el.querySelectorAll("input")].map(i => i.value);
    expect(values()).toEqual(["web", "8080", ""]);
    await change(el.querySelectorAll("select")[2], "examples/api");
    // The other app's port never carries over: this one is a default, and says so.
    expect(values()).toEqual(["api", "3000", ""]);
    expect(el.textContent).toContain("Port 3000 is a default");
    await change(el.querySelectorAll("select")[2], "examples/web");
    await change(el.querySelectorAll("select")[2], "examples/api");
    expect(inspected.at(-1)?.searchParams.get("ref")).toBe(commit);
    expect(inspected.at(-1)?.searchParams.get("root")).toBe("examples/api");
    expect(el.textContent).not.toContain("MongoDB");
    await change(el.querySelectorAll("select")[1], "slow");
    expect(typeof releaseSlow).toBe("function");
    expect(el.textContent).not.toContain("MongoDB");
    await change(el.querySelectorAll("select")[1], "older");
    await act(async () => { releaseSlow!(); });
    expect(button(el, "Continue").disabled).toBe(false);
    expect(el.textContent).not.toContain("MongoDB");
    expect(run).not.toHaveBeenCalled();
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
    await click(button(el, "Continue"));
    expect(el.textContent).toContain("The inspected revision or repository grant changed");
    expect(posts).toBe(0);
    expect(run).not.toHaveBeenCalled();
  });

  describe("choices the repository leaves open", () => {
    const commit = "a".repeat(40);
    const serve = (inspect: (q: URLSearchParams) => object, branches: object = { branches: [{ name: "main", commitSha: commit }], defaultBranch: "main", nextCursor: null }) => {
      const posts: { path: string; body: Record<string, unknown> }[] = [], asked: URLSearchParams[] = [];
      vi.stubGlobal("fetch", vi.fn(async (raw: RequestInfo | URL, init?: RequestInit) => {
        const u = new URL(String(raw), "http://localhost");
        if (init?.method === "POST") { const body = JSON.parse(String(init.body)); posts.push({ path: u.pathname, body }); return json(u.pathname.endsWith("/project-source") ? { source: { ...body, repository: "acme/shop" }, version: 1 } : { services: [] }); }
        if (u.pathname.endsWith("/binding")) return json({ appConfigured: true, nextCursor: null, bindings: [{ bindingId: "binding", owner: "acme", repo: "shop", repositoryId: 7, version: 1, state: "connected" }] });
        if (u.pathname.endsWith("/branches")) return json(branches);
        if (u.pathname.endsWith("/project-source")) return json({ source: null, version: 0 });
        asked.push(u.searchParams);
        return json({ owner: "acme", repo: "shop", viaBinding: true, bindingId: "binding", bindingVersion: 1, repositoryId: 7, commitSha: commit, monorepo: true, truncated: false, unknowns: [], ...inspect(u.searchParams) });
      }));
      return { posts, asked };
    };
    const app = (root: string, dockerfile?: string) => ({ root, strategy: dockerfile ? "dockerfile" : "buildpack", ...(dockerfile ? { dockerfile } : {}), needsDockerfile: false, confidence: "high", note: "" });
    const field = (el: HTMLElement, label: string) => { const l = [...el.querySelectorAll("label")].find(x => x.textContent?.startsWith(label))!; return el.querySelector<HTMLElement>(`#${CSS.escape(l.htmlFor)}`)!.closest("div")!.parentElement!.querySelector("select")!; };
    const change = async (select: HTMLSelectElement, value: string) => act(async () => { select.value = value; select.dispatchEvent(new Event("change", { bubbles: true })); });

    it("carries the chosen Dockerfile and build folder of a monorepo app through to the draft", async () => {
      const files = ["apps/api/Dockerfile", "apps/web/Dockerfile", "apps/web/Dockerfile.edge"];
      const { posts, asked } = serve(q => {
        const root = q.get("root"), candidates = [app("apps/api", files[0]), app("apps/web", files[1])];
        if (!root) return { candidates, dockerfiles: files };
        const dockerfile = q.get("dockerfile") ?? `${root}/Dockerfile`, contextDir = q.get("contextDir") ?? root;
        return { candidates: [app(root, `${root}/Dockerfile`)], selected: app(root, dockerfile), dockerfiles: files, suggestedContext: { dir: root, basis: "convention", evidence: [] },
          importFindings: { ...findings, context: { basis: contextDir === root ? "convention" : "chosen", evidence: [] } }, buildSource: { repo: "acme/shop", ref: commit, dockerfile, contextDir, contextDigest: "c".repeat(64) } };
      });
      run.mockResolvedValue({ ok: true, data: { serviceId: "svc" } });
      const el = render(<ConnectGithub/>); await act(async () => {});
      expect(button(el, "Continue").disabled).toBe(true);
      await change(field(el, "App folder"), "apps/web");
      expect(el.textContent).toContain("The build folder is assumed to be apps/web");
      // The other app stays one choice away, although this inspection only returned the chosen one.
      expect([...field(el, "App folder").options].map(o => o.value)).toEqual(expect.arrayContaining(["apps/api", "apps/web"]));
      await change(field(el, "Dockerfile"), "apps/web/Dockerfile.edge");
      await change(field(el, "Build folder"), ".");
      expect(el.textContent).not.toContain("The build folder is assumed");
      expect(Object.fromEntries(asked.at(-1)!)).toMatchObject({ ref: commit, root: "apps/web", dockerfile: "apps/web/Dockerfile.edge", contextDir: "", detail: "1" });
      await click(button(el, "Continue"));
      expect(posts[0].body).toMatchObject({ root: "apps/web", contextDir: "" });
      expect(run.mock.calls[0][1].input).toMatchObject({ name: "web", ref: commit, dockerfile: "apps/web/Dockerfile.edge", port: 8080, githubImport: { root: "apps/web", proof: { contextDir: "", contextDigest: "c".repeat(64) } } });
      expect(run.mock.calls[0][1].input.githubImport).not.toHaveProperty("replaces");
    });
    it("stops at an app without a Dockerfile", async () => {
      serve(() => ({ candidates: [app("")], selected: app(""), dockerfiles: [] }));
      const el = render(<ConnectGithub/>); await act(async () => {});
      expect(el.textContent).toContain("Needs a Dockerfile"); expect(button(el, "Continue").disabled).toBe(true);
      expect(button(el, "Check again")).toBeTruthy(); expect(el.querySelector('[aria-label="What will be built"]')).toBeNull();
    });
    it("names an empty and an archived repository", async () => {
      serve(() => { throw Error("not inspected"); }, { branches: [], defaultBranch: "main", nextCursor: null });
      let el = render(<ConnectGithub/>); await act(async () => {});
      expect(el.textContent).toContain("This repository is empty"); expect(button(el, "Continue").disabled).toBe(true);
      cleanup!(); cleanup = undefined;
      serve(() => ({ candidates: [app("", "Dockerfile")], selected: app("", "Dockerfile"), dockerfiles: ["Dockerfile"], importFindings: findings, buildSource: { repo: "acme/shop", ref: commit, dockerfile: "Dockerfile", contextDir: "", contextDigest: "c".repeat(64) } }), { branches: [{ name: "main", commitSha: commit }], defaultBranch: "main", archived: true, nextCursor: null });
      el = render(<ConnectGithub/>); await act(async () => {});
      expect(el.textContent).toContain("This repository is archived on GitHub"); expect(button(el, "Continue").disabled).toBe(false);
    });
    const existing = (repo: string) => ({ id: "svc", name: "shop", kind: "web", port: 5000, healthPath: "/live", size: "small", replicas: 2, env: [], ownership: "managed", source: { type: "git", repo, ref: "1".repeat(40), dockerfile: "Dockerfile" } });
    it("updates the service already built from this repository, whatever the branch", async () => {
      manifest.services = [existing("https://github.com/acme/shop")];
      serve(() => ({ candidates: [app("", "Dockerfile")], selected: app("", "Dockerfile"), dockerfiles: ["Dockerfile"], importFindings: findings, buildSource: { repo: "acme/shop", ref: commit, dockerfile: "Dockerfile", contextDir: "", contextDigest: "c".repeat(64) } }));
      run.mockResolvedValue({ ok: true, data: { serviceId: "svc" } });
      const el = render(<ConnectGithub/>); await act(async () => {});
      expect(field(el, "Add to the draft as").value).toBe("svc");
      expect(el.textContent).toContain("The draft uses port 5000, but the code points to port 8080");
      await click(button(el, "Continue"));
      expect(run.mock.calls[0][1].input).toMatchObject({ name: "shop", port: 5000, healthPath: "/live", githubImport: { replaces: { serviceId: "svc", ref: "1".repeat(40) } } });
      await change(field(el, "Add to the draft as"), "new");
      expect(el.textContent).toContain('The draft already has "shop"'); expect(button(el, "Continue").disabled).toBe(true);
    });
    it("explains a second repository before attaching anything", async () => {
      manifest.services = [existing("https://github.com/acme/blog")];
      const { posts } = serve(() => ({ candidates: [app("", "Dockerfile")], selected: app("", "Dockerfile"), dockerfiles: ["Dockerfile"], buildSource: { repo: "acme/shop", ref: commit, dockerfile: "Dockerfile", contextDir: "", contextDigest: "c".repeat(64) } }));
      const el = render(<ConnectGithub/>); await act(async () => {});
      expect(el.textContent).toContain("A project uses one source repository"); expect(button(el, "Continue").disabled).toBe(true); expect(posts).toEqual([]);
    });
  });
});
