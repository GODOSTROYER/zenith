/** Source page contract with fake replies: plan sections, app picker, apply flow and distinct errors. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SourcePanel } from "@/app/(product)/platform/source/source-panel";
import type { SourcePlan } from "@/lib/analysis/summary";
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
const inspection = (plan: SourcePlan) => ({ owner: "acme", repo: "shop", commitSha: SHA, monorepo: false, unknowns: [], plan });

async function inspect(plan: SourcePlan, role: "admin" | "editor" = "admin") {
  fetchMock.mockResolvedValueOnce(reply(inspection(plan)));
  const el = mount(<SourcePanel workspaceId="ws_1" viewerRole={role} initial={null} projects={[{ id: "prj_1", name: "Existing", slug: "existing" }]} />);
  type(el.querySelector("input") as HTMLInputElement, "acme/shop");
  click(button(el, "Inspect repository")); await flush();
  return el;
}

describe("source page", () => {
  it("shows services, datastores, variable names, build, migrations, risks and the proposed plan", async () => {
    const el = await inspect(singlePlan);
    expect(String(fetchMock.mock.calls[0][0])).toContain("repository=acme%2Fshop");
    const t = text(el);
    for (const s of ["acme/shop", SHA.slice(0, 12), "Web service", "3000", "/api/health", "PostgreSQL", "MongoDB", "keep external", "DATABASE_URL", "Secret", "SITE_NAME", "Config", "npm run build", ".next", "Prisma", "npx prisma migrate deploy", "A committed .env file was found.", "Proposed deploy plan", "Manifest JSON", "Apply to project"])
      expect(t, s).toContain(s);
    // Raw enums appear only inside the collapsed JSON view.
    const outsideJson = text(el).replace(text(el.querySelector("details")!), "");
    expect(outsideJson).not.toMatch(/\bpostgres\b|\bdockerfile\b/);
  });

  it("plans and applies to a new project, then links to it", async () => {
    const el = await inspect(singlePlan);
    fetchMock.mockResolvedValueOnce(reply({ plan: { summary: "Create a project from acme/shop.", details: ["Adds web."], warnings: [], risk: "medium", costDeltaUsd: 0, requiresApproval: false } }));
    click(button(el, "Review changes")); await flush();
    const planned = JSON.parse(fetchMock.mock.calls[1][1]!.body as string);
    expect(fetchMock.mock.calls[1][0]).toBe("/api/actions/project.applyAnalysis");
    expect(planned).toMatchObject({ mode: "plan", input: { name: "shop", source: { owner: "acme", repo: "shop", commitSha: SHA, root: "" } } });
    expect(planned.input.manifest.services[0].env[0]).toEqual({ key: "DATABASE_URL", secretRef: "vault:DATABASE_URL" });
    expect(text(el)).toContain("Create a project from acme/shop.");
    fetchMock.mockResolvedValueOnce(reply({ result: { ok: true, summary: "Created \"shop\".", data: { slug: "shop" } } }));
    click(button(el, "Create project")); await flush();
    expect(JSON.parse(fetchMock.mock.calls[2][1]!.body as string).mode).toBe("execute");
    expect(el.querySelector('a[href="/p/shop"]')).not.toBeNull();
  });

  it("asks for an app in a multi-app repository and re-inspects with its root", async () => {
    const multi: SourcePlan = { ...singlePlan, multiApp: true, needsAppChoice: true, services: [], datastores: [], envVars: [], builds: [], migrations: [], proposal: undefined,
      apps: [{ root: "apps/a", name: "a", framework: "Next.js", strategy: "buildpack", serviceCount: 1, datastores: [] }, { root: "apps/b", name: "b", serviceCount: 1, datastores: [] }] };
    const el = await inspect(multi);
    expect(text(el)).toContain("Pick the one to deploy");
    expect(text(el)).not.toContain("Review changes");
    fetchMock.mockResolvedValueOnce(reply(inspection({ ...singlePlan, multiApp: true, root: "apps/b", apps: multi.apps })));
    click(button(el, "Plan this app")); await flush();
    expect(String(fetchMock.mock.calls[1][0])).toContain("root=apps%2Fa");
  });

  it("shows a specific message per failure instead of a generic one", async () => {
    const cases: [number, unknown, string][] = [
      [404, { error: { code: "repo_not_found", message: "x" } }, "Repository not found"],
      [403, { error: { message: "MFA is required." } }, "Multi-factor authentication required"],
      [503, { error: { code: "github_unavailable", message: "x" } }, "GitHub or Zenith is unreachable"],
      [429, { error: { message: "slow down" } }, "GitHub rate limit reached"],
    ];
    for (const [status, body, title] of cases) {
      fetchMock.mockReset();
      fetchMock.mockResolvedValueOnce(reply(body, status));
      const el = mount(<SourcePanel workspaceId="ws_1" viewerRole="admin" initial={null} />);
      type(el.querySelector("input") as HTMLInputElement, "acme/missing");
      click(button(el, "Inspect repository")); await flush();
      expect(text(el), title).toContain(title);
      expect(text(el)).not.toContain("could not be confirmed");
      expect(button(el, "Retry")).toBeTruthy();
    }
  });

  it("keeps inspection admin-only", () => {
    const el = mount(<SourcePanel workspaceId="ws_1" viewerRole="editor" initial={null} />);
    expect(button(el, "Inspect repository").disabled).toBe(true);
    expect(text(el)).toContain("Only a workspace admin");
  });
});
