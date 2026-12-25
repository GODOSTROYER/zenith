/** Source page contract with fake replies: plan sections, app picker, apply flow and distinct errors. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SourcePanel } from "@/app/(product)/platform/source/source-panel";
import type { SourcePlan } from "@/lib/analysis/summary";
import { act } from "react";
import { button, click, flush, mount, text, type } from "../screens/platform/render";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
const fetchMock = vi.fn<typeof fetch>();
beforeEach(() => { fetchMock.mockReset(); vi.stubGlobal("fetch", fetchMock); });
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const SHA = "d".repeat(40);

const singlePlan: SourcePlan = {
  apps: [{ root: "", name: "shop", framework: "Next.js", strategy: "dockerfile", serviceCount: 1, datastores: ["postgres"] }],
  multiApp: false, needsAppChoice: false,
  services: [{ name: "web", kind: "web", root: "", port: 3000, healthPath: "/api/health", startCommand: "npm start", confidence: "high" }],
  datastores: [{ kind: "postgres", supportedInV1: true, root: "" }, { kind: "mongodb", supportedInV1: false, root: "" }],
  envVars: [{ name: "DATABASE_URL", classification: "secret", roots: [""] }, { name: "SITE_NAME", classification: "config", roots: [""] }],
  builds: [{ root: "", strategy: "dockerfile", dockerfile: "Dockerfile", buildCommand: "npm run build", outputDir: ".next", needsDockerfile: false }],
  migrations: [{ root: "", tool: "prisma", command: "npx prisma migrate deploy" }],
  risks: ["A committed .env file was found."], unknowns: [],
  proposal: {
    manifest: { version: 1, services: [{ id: "svc-web", name: "web", kind: "web", source: { type: "git", repo: "https://github.com/acme/shop", ref: SHA }, size: "nano", replicas: 1, port: 3000, env: [{ key: "DATABASE_URL", secretRef: "vault:DATABASE_URL" }], ownership: "managed" }], resources: [{ id: "res-db", name: "db", kind: "postgres", config: {}, size: "nano", ownership: "managed" }], routes: [], bindings: [] },
    unresolved: ["DATABASE_URL needs a secret value."], explanations: [], confidence: "high",
  },
};

const inspection = (plan: SourcePlan) => ({ owner: "acme", repo: "shop", repositoryId: 42, commitSha: SHA, viaBinding: false, candidates: [], monorepo: false, truncated: false, unknowns: [], plan });

/**
 * Integration (PR #74 + analysis-ai): the Source page is PR #74's repository-connections page; inspection runs through
 * the shared RepositoryPicker ("Inspect a public repository"), and the analysis-ai deploy plan and Apply to project
 * render from that inspection. Replies are routed by URL: the panel and the picker each read the bindings on mount.
 */
let inspectReplies: Response[] = [];
let actionReplies: Response[] = [];
beforeEach(() => {
  inspectReplies = []; actionReplies = [];
  fetchMock.mockImplementation(async (input) => {
    const url = String(input);
    if (url.startsWith("/api/platform/v1/github/binding")) return reply({ appConfigured: false, bindings: [] });
    if (url.startsWith("/api/platform/v1/github/inspect")) return inspectReplies.shift() ?? reply({ error: { message: "unexpected" } }, 500);
    if (url.startsWith("/api/actions/")) return actionReplies.shift() ?? reply({ error: { message: "unexpected" } }, 500);
    return reply({ error: { message: `unmocked ${url}` } }, 500);
  });
});
const calls = (prefix: string) => fetchMock.mock.calls.filter(([u]) => String(u).startsWith(prefix));

function choosePublic(el: HTMLElement, repository: string) {
  const select = [...el.querySelectorAll("select")].find((s) => [...s.options].some((o) => o.value === "public"))!;
  const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")?.set;
  act(() => { setter?.call(select, "public"); select.dispatchEvent(new Event("change", { bubbles: true })); });
  const label = [...el.querySelectorAll("label")].find((l) => text(l).startsWith("Public repository"));
  const input = (label?.htmlFor ? el.ownerDocument.getElementById(label.htmlFor) : label?.querySelector("input")) as HTMLInputElement;
  if (!input) throw new Error(`no public repository input: ${text(el).slice(0, 400)}`);
  type(input, repository);
}

async function inspect(plan: SourcePlan | Response, role: "admin" | "editor" = "admin", projects = [{ id: "prj_1", name: "Existing", slug: "existing" }]) {
  inspectReplies.push(plan instanceof Response ? plan : reply(inspection(plan)));
  const el = mount(<SourcePanel workspaceId="ws_1" viewerRole={role} projects={projects} />);
  await flush();
  choosePublic(el, "acme/shop");
  click(button(el, "Inspect repository")); await flush(); await flush();
  return el;
}

describe("source page", () => {
  it("shows services, datastores, variable names, build, migrations, risks and the proposed plan", async () => {
    const el = await inspect(singlePlan);
    expect(String(calls("/api/platform/v1/github/inspect")[0][0])).toContain("repository=acme%2Fshop");
    const t = text(el);
    for (const s of ["acme/shop", SHA.slice(0, 12), "Web service", "3000", "/api/health", "PostgreSQL", "MongoDB", "keep external", "DATABASE_URL", "Secret", "SITE_NAME", "Config", "npm run build", ".next", "Prisma", "npx prisma migrate deploy", "A committed .env file was found.", "Proposed deploy plan", "Manifest JSON", "Apply to project"])
      expect(t, s).toContain(s);
    // Raw enums appear only inside the collapsed JSON view.
    const json = [...el.querySelectorAll("details")].find((d) => text(d).includes("Manifest JSON"))!;
    const plan = [...el.querySelectorAll("section, div")].find((n) => text(n).startsWith("Deploy plan"))!;
    const outsideJson = text(plan).replace(text(json), "");
    expect(outsideJson).not.toMatch(/\bpostgres\b|\bdockerfile\b/);
  });

  it("plans and applies to a new project, then links to it", async () => {
    const el = await inspect(singlePlan);
    actionReplies.push(reply({ plan: { summary: "Create a project from acme/shop.", details: ["Adds web."], warnings: [], risk: "medium", costDeltaUsd: 0, requiresApproval: false } }));
    click(button(el, "Review changes")); await flush();
    const planned = JSON.parse(calls("/api/actions/")[0][1]!.body as string);
    expect(calls("/api/actions/")[0][0]).toBe("/api/actions/project.applyAnalysis");
    expect(planned).toMatchObject({ mode: "plan", input: { name: "shop", source: { owner: "acme", repo: "shop", commitSha: SHA, root: "" } } });
    expect(planned.input.manifest.services[0].env[0]).toEqual({ key: "DATABASE_URL", secretRef: "vault:DATABASE_URL" });
    expect(text(el)).toContain("Create a project from acme/shop.");
    actionReplies.push(reply({ result: { ok: true, summary: "Created \"shop\".", data: { slug: "shop" } } }));
    click(button(el, "Create project")); await flush();
    expect(JSON.parse(calls("/api/actions/")[1][1]!.body as string).mode).toBe("execute");
    expect(el.querySelector('a[href="/p/shop"]')).not.toBeNull();
  });

  it("asks for an app in a multi-app repository and re-inspects with its root", async () => {
    const multi: SourcePlan = { ...singlePlan, multiApp: true, needsAppChoice: true, services: [], datastores: [], envVars: [], builds: [], migrations: [], proposal: undefined,
      apps: [{ root: "apps/a", name: "a", framework: "Next.js", strategy: "buildpack", serviceCount: 1, datastores: [] }, { root: "apps/b", name: "b", serviceCount: 1, datastores: [] }] };
    const el = await inspect(multi);
    expect(text(el)).toContain("Pick the one to deploy");
    expect(text(el)).not.toContain("Review changes");
    inspectReplies.push(reply(inspection({ ...singlePlan, multiApp: true, root: "apps/a", apps: multi.apps })));
    click(button(el, "Plan this app")); await flush(); await flush();
    const second = String(calls("/api/platform/v1/github/inspect")[1][0]);
    expect(second).toContain("root=apps%2Fa");
    // Re-planning pins the commit that was inspected, never the moving ref.
    expect(second).toContain(`ref=${SHA}`);
    expect(text(el)).toContain("Review changes");
  });

  it("shows a specific message per failure instead of a generic one (one error vocabulary)", async () => {
    const cases: [number, unknown, string][] = [
      [404, { error: { code: "repo_not_found", message: "x" } }, "Repository not found"],
      [413, { error: { code: "repo_too_large", message: "x" } }, "Repository too large to inspect"],
      [503, { error: { code: "github_unavailable", message: "x" } }, "GitHub or Zenith is unreachable"],
      [429, { error: { code: "rate_limited", message: "slow down" } }, "GitHub rate limit reached"],
      [403, { error: { code: "repo_private", message: "x" } }, "Repository is private"],
    ];
    for (const [status, body, title] of cases) {
      fetchMock.mockClear();
      const el = await inspect(reply(body, status));
      expect(text(el), title).toContain(title);
      expect(text(el)).not.toContain("could not be confirmed");
      // No plan or apply card for a failed inspection.
      expect(text(el)).not.toContain("Apply to project");
    }
  });

  it("says access is gone when the check finds it revoked, and what that does and doesn't stop", async () => {
    const connected = { bindingId: "b1", version: 1, state: "connected", owner: "acme", repo: "shop", repositoryId: 42, installationId: 7, boundAt: "2026-10-01T00:00:00Z" };
    let state: object = connected, answer: object = { state: "revoked", revokedReason: "repositories_removed", verifiedAt: "2026-10-02T00:00:00Z" };
    fetchMock.mockImplementation(async input => {
      const url = String(input);
      if (url.startsWith("/api/platform/v1/github/binding/sync")) { if ("revokedReason" in answer) state = { ...connected, state: "revoked", version: 2, revokedReason: "repositories_removed" }; return reply(answer); }
      if (url.startsWith("/api/platform/v1/github/binding")) return reply({ appConfigured: true, bindings: [state], nextCursor: null });
      return reply({ error: { message: `unmocked ${url}` } }, 500);
    });
    const el = mount(<SourcePanel workspaceId="ws_1" viewerRole="admin" />); await flush();
    click(button(el, "Verify access")); await flush(); await flush();
    expect(text(el)).toContain("GitHub access to acme/shop is gone");
    expect(text(el)).toContain("already running keep running"); expect(text(el)).toContain("Source already uploaded");
    expect(text(el)).not.toContain("verified at");

    // A check that confirms access says so and nothing else.
    state = connected; answer = { state: "connected", verifiedAt: "2026-10-02T00:00:00Z" };
    const again = mount(<SourcePanel workspaceId="ws_2" viewerRole="admin" />); await flush();
    click(button(again, "Verify access")); await flush(); await flush();
    expect(text(again)).not.toContain("is gone");
  });

  it("shows that an organization still has to approve the GitHub App", async () => {
    fetchMock.mockImplementation(async () => reply({ appConfigured: true, bindings: [], nextCursor: null, pendingApproval: { requestedAt: "2026-10-01T00:00:00Z" } }));
    const el = mount(<SourcePanel workspaceId="ws_1" viewerRole="admin" />); await flush();
    expect(text(el)).toContain("Waiting for your organization");
  });

  it("keeps repository access and inspection admin-only", async () => {
    const el = mount(<SourcePanel workspaceId="ws_1" viewerRole="editor" />);
    await flush();
    expect(text(el)).toContain("Repository access requires an admin");
    expect(el.querySelector("select")).toBeNull();
  });
});
