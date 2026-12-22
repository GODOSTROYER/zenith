import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { Output } from "@/lib/domain/types";
import { atlas } from "../view/fixtures";
import OverviewPage from "@/app/(product)/p/[slug]/overview/page";
import { DeploymentOutputRow } from "@/components/deploy/deployment-output-row";
import { sourcePreview } from "@/lib/view/env-recovery-compare";

const state = vi.hoisted(() => ({ historical: false, workflow: false, rehearsal: false, outputs: [] as Output[], runRevision: "r2", status: "succeeded" }));
vi.mock("@/lib/client/project-views-running", () => ({
  useRunningSystem: () => {
    const running = { id: "r2", projectId:"project", number: 2, manifest: {version:1,...atlas()} };
    return { env: { id: "env", projectId:"project", name: "Staging", deployedRevisionId: "r2" }, projectId: "project", slug: "atlas",
      running, runningLoading:false, deployed: true, data: { project:{id:"project",workspaceId:"ws",slug:"atlas"}, changesets: {}, revisions: [running] }, nodes: [], statuses: {}, provider: { simulated: state.rehearsal, id: state.rehearsal ? "sandbox" : "aws" },
      recordedDeployment: state.historical ? { executor: "workflow", id: "run-r2", environmentId: "env", projectId: "project", revisionId: "r2", status: "succeeded", steps: [], outputs: [output()], changeSummary: "Baseline" } : undefined,
      latestDeployment: { executor: state.workflow ? "workflow" : "engine", id: "run", projectId:"project", environmentId: "env", revisionId: state.runRevision, status: state.status, steps: [], outputs: state.outputs, changeSummary: "Deploy site" } };
  },
}));
vi.mock("@/components/shell/use-project-href", () => ({ useProjectHref: () => (path: string) => "/p/atlas/" + path }));
vi.mock("@/lib/client/overview-alert-records", () => ({ useOverviewAlertRecords: () => ({ state: "not-evaluated" }) }));
vi.mock("@/lib/client/dashboard-observability", () => ({ useDashboardMetric: () => ({}) }));

function render(el: React.ReactElement) {
  const node = document.createElement("div");
  node.innerHTML = renderToStaticMarkup(el);
  return node;
}
function output(fields: Partial<Output> = {}): Output {
  return { key: "web", label: "web — https://portfolio.example", targetId: "web", kind: "url", value: "https://portfolio.example", ...fields };
}

describe("serving evidence at the Overview page entry", () => {
  beforeEach(() => { Object.assign(state, { historical: false, workflow: false, rehearsal: false, outputs: [], runRevision: "r2", status: "succeeded" }); });
  function header() {
    const el = render(<OverviewPage/>);
    expect([...el.querySelectorAll("a")].every(a => a.getAttribute("href")?.startsWith("/"))).toBe(true);
    return el.querySelector("header")!;
  }
  it("renders a configured route as text only, not a verified public website", () => {
    const h = header();
    expect(h.textContent).toContain("atlas.zenith.app");
    expect(h.textContent).toContain("Configured route · serving not verified");
    expect(h.querySelector('a[href*="atlas.zenith.app"]')).toBeNull();
  });
  it.each([false, undefined])("a succeeded run's provider flag %s cannot unlock a public link", flag => {
    state.outputs = [output({ simulated: flag })];
    const h = header();
    expect(h.textContent).toContain("portfolio.example");
    expect(h.textContent).toContain("Reported address · serving not verified");
    expect(h.querySelector('a[href*="portfolio.example"]')).toBeNull();
  });
  it.each([["r1", "succeeded"], ["r2", "failed"]])("excludes recorded hosts from a %s/%s run", (revision, status) => {
    Object.assign(state, { outputs: [output()], runRevision: revision, status });
    const h = header();
    expect(h.textContent).not.toContain("portfolio.example");
    expect((status==="failed"?h.parentElement:h)?.textContent).toContain("Configured route");
  });
  it("keeps the previous recorded release address and its details separate from a later stopped attempt", () => {
    Object.assign(state, { historical: true, workflow: true, runRevision: "r3", status: "failed",
      outputs: [output({ value: "https://failed.example" })] });
    const page = render(<OverviewPage/>);
    expect(page.querySelector('[aria-label="Release status"]')?.textContent).toContain("Environment recordRevision 2");
    expect(page.textContent).toContain("Reported address");
    expect(page.textContent).toMatch(/serving for Revision 2 is not verified/i);
    expect(page.textContent).toContain("portfolio.example");
    expect(page.textContent).not.toContain("failed.example");
    expect(Array.from(page.querySelectorAll("a")).find(a => a.textContent?.includes("View run log"))?.getAttribute("href")).toMatch(/deploys\/run.*#deployment-log$/);
    expect(Array.from(page.querySelectorAll("a")).find(a => a.getAttribute("aria-label") === "View recorded Revision 2")?.getAttribute("href")).toContain("deploys/run-r2");
    expect(page.querySelector('a[href^="https:"]')).toBeNull();
  });
  it("does not invent a previous run link while its record is missing", () => {
    Object.assign(state, { runRevision: "r3", status: "cancelled" });
    const page = render(<OverviewPage/>);
    expect(page.querySelector('[aria-label="Release status"]')?.textContent).toContain("Environment recordRevision 2");
    expect(page.querySelector('a[aria-label="View recorded Revision 2"]')).toBeNull();
  });
  it("does not relabel a historical workflow as a Sandbox run after the provider changes", () => {
    Object.assign(state, { workflow: true, rehearsal: true, outputs: [output({ simulated: false })] });
    expect(header().textContent).toContain("Reported address · serving not verified");
  });
  it("explicitly marks Sandbox as unpublished, even when it only has a configured route", () => {
    state.rehearsal = true;
    expect(header().textContent).toContain("Simulated address · not published");
    state.outputs = [output({ value: "/preview/run/web", simulated: true })];
    expect(header().textContent).toContain("portfolio.example");
    expect(header().textContent).toContain("Simulated address · not published");
  });
});

describe("the deployment output and environment-compare preview contract", () => {
  const env = { id: "env", deployedRevisionId: "r2" };
  const preview = (o: Output) => sourcePreview([{ id: "run", environmentId: "env", revisionId: "r2", status: "succeeded", outputs: [o], createdAt: "2026-01-01" }], env);
  it.each([
    { value: "https://portfolio.example", simulated: false }, { value: "https://portfolio.example", simulated: true },
    { value: "/preview/run/web" }, { value: "/preview/run/web", simulated: false },
    { value: "/preview/older/web", simulated: true }, { value: "/preview/run/other", simulated: true },
    { value: "//other.example/path", simulated: true }, { value: "/settings", simulated: true },
    { value: "/preview/run/web?next=else", simulated: true }, { value: "/preview/run/web", kind: "hostname", simulated: true },
  ] as Partial<Output>[])("withholds open and copy for $value ($kind/$simulated)", fields => {
    const o = output(fields);
    const el = render(<DeploymentOutputRow output={o} envSimulated={true} deploymentId="run"/>);
    expect(el.querySelector("a,button")).toBeNull();
    expect(preview(o)).toBeNull();
  });
  it("withholds old, failed and workflow previews even with a plausible local address", () => {
    const outputs = [output({ value: "/preview/run/web", simulated: true })];
    const run = { id: "run", environmentId: "env", revisionId: "r2", status: "succeeded" as const, outputs, createdAt: "2026-01-01" };
    expect(sourcePreview([{ ...run, executor: "workflow" }], env)).toBeNull();
    expect(sourcePreview([{ ...run, revisionId: "old" }], env)).toBeNull();
    expect(sourcePreview([{ ...run, environmentId: "other" }], env)).toBeNull();
    expect(sourcePreview([{ ...run, status: "failed" }], env)).toBeNull();
    // A failed or still-running attempt cannot erase the active, successful revision.
    for (const status of ["failed", "applying"] as const)
      expect(sourcePreview([run, { ...run, id: "later", status, createdAt: "2026-01-02" }], env)).toBe("/preview/run/web");
    expect(sourcePreview([run, { ...run, id: "later", outputs: [], createdAt: "2026-01-02" }], env)).toBeNull();
  });
  it("allows exactly the local, run-and-service scoped rehearsal and labels it", () => {
    const o = output({ simulated: true, value: "/preview/run/web" });
    const el = render(<DeploymentOutputRow output={o} envSimulated={true} deploymentId="run"/>);
    expect(el.querySelector("a")?.getAttribute("href")).toBe("/preview/run/web");
    expect(el.textContent).toContain("Open simulated preview");
    expect(el.textContent).toContain("not published");
    expect(preview(o)).toBe("/preview/run/web");
    expect(render(<DeploymentOutputRow output={o} envSimulated={true}/>).querySelector("a")).toBeNull();
  });
});
