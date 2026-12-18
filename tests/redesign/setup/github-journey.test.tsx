import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { ConnectGithub } from "@/app/(product)/p/[slug]/setup/github/connect-github";
import { FirstProject } from "@/app/(product)/overview/first-project";
import { ProjectsHome } from "@/app/(product)/overview/projects-home";

const { push, run } = vi.hoisted(() => ({ push: vi.fn(), run: vi.fn() }));
const router = { push, back: vi.fn() };
const shell = { boot: { role: "admin", auth: { configured: true } } };
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/overview", useSearchParams: () => new URLSearchParams() }));
vi.mock("@/components/shell/shell-context", () => ({ useShell: () => shell, useShellOptional: () => shell }));
vi.mock("@/components/shell/project-context", () => ({ useProjectData: () => ({ project: { workspaceId: "workspace", id: "project", slug: "portfolio" } }) }));
vi.mock("@/components/shell/use-project-href", () => ({ useProjectHref: () => (sub: string) => `/p/portfolio/${sub}` }));
vi.mock("@/components/screens/use-run-action", () => ({ useRunAction: () => ({ run }) }));

const json = (body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } }));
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
afterEach(() => { cleanup?.(); vi.unstubAllGlobals(); push.mockReset(); run.mockReset(); });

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
        return json({ owner: "acme", repo: "web", viaBinding: true, repositoryId: 7, bindingId: "binding", commitSha: commit,
          candidates: [{ root: "", strategy: "dockerfile", dockerfile: "Dockerfile", confidence: "high", note: "" }], monorepo: false, truncated: false, unknowns: [],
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
    await click(button(el, "Load more branches"));
    expect(el.querySelectorAll("select")[1].value).toBe("production");
    expect(el.textContent).toContain("feature");
    await click(button(el, "Continue"));
    expect(el.textContent).toContain("The source is attached.");
    await click(button(el, "Continue"));
    expect(run).toHaveBeenCalledTimes(2);
    expect(run.mock.calls[0][1]).toEqual(run.mock.calls[1][1]);
    expect(run.mock.calls[1][1].input).toMatchObject({ ref: commit, dockerfile: "Dockerfile", githubImport: { bindingId: "binding", branch: "production", proof: { contextDigest: digest } } });
    expect(observed.filter(p => p.startsWith("POST "))).toEqual(["POST /api/platform/v1/github/project-source"]);
    expect(push).toHaveBeenCalledWith("/p/portfolio/setup/review");
  });
});
