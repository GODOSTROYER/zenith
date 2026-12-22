import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { Output } from "@/lib/domain/types";
import { SetupDeployScreen } from "@/app/(product)/p/[slug]/setup/deploy/[deploymentId]/setup-deploy-screen";
import { ReleaseCard } from "@/components/deploy/run/outcome";
import { DeploySteps } from "@/components/deploy/run/deploy-steps";
import { releaseAddress } from "@/lib/view/deploys-run";
import { atlas } from "../view/fixtures";

const fixture = vi.hoisted(() => ({ provider: "aws", projectId: "project", revisionProject: "project", wrongRevision: false, held:false, heldStatus:"planning", lookups:[] as (string|null)[], retried:[] as (string|undefined)[] }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }),useSearchParams:()=>new URLSearchParams("?env=env") }));
vi.mock("@/components/shell/use-project-href", () => ({
  useProjectHref: () => (path: string, params: Record<string, string> = {}) =>
    "/p/demo/" + path + "?" + new URLSearchParams(params).toString(),
}));
vi.mock("@/components/screens/project-data", () => ({
  useSelectedEnv: () => ({
    projectId: fixture.projectId,
    data: {project:{id:fixture.projectId,workspaceId:"team"},
      environments: [{ id: "env", projectId:fixture.projectId, name: "Sandbox", connectionId: "conn", deployedRevisionId: "rev" }],
      revisions: [{ id: "rev", number: 7 }], changesets: {},
    },
  }),
}));
vi.mock("@/components/shell/shell-context", () => ({
  useShell: () => ({ boot: { workspace:{id:"team"},user:{id:"actor"},auth:{configured:true},connections: [{ id: "conn", provider: fixture.provider }], role: "viewer" } }),
}));
vi.mock("@/lib/client/setup-deploy", () => ({
  useDeploymentStream: () => ({ deployment: {
    id: "run", projectId: "project", environmentId: "env", revisionId: "rev", status: fixture.held?fixture.heldStatus:"succeeded", guidedReviewHeld:fixture.held||undefined,endedAt:fixture.heldStatus==="cancelled"?"2026-01-02T00:00:00Z":undefined,steps: [],
    executor: fixture.provider === "sandbox" ? "engine" : "workflow",
    outputs: fixture.held?[]:[{ key: "web", label: "web", kind: "url", value: "https://portfolio.example", simulated: fixture.provider === "sandbox" }],
  } }),
}));
vi.mock("@/lib/client/api", () => ({
  useJson: (url:string|null) => {fixture.lookups.push(url);return ({
    data: { revision: { id: fixture.wrongRevision ? "rev-old" : "rev", projectId: fixture.revisionProject, number: 7,
      manifest: { ...atlas(), routes: [] } } },
  });},
}));
vi.mock("@/app/(product)/p/[slug]/setup/deploy/[deploymentId]/retry-deployment", () => ({
  useRetryDeployment: (arg:{deploymentId?:string}) => {fixture.retried.push(arg.deploymentId);return {button:null,dialog:null};},
}));

function page() {
  const el = document.createElement("div");
  el.innerHTML = renderToStaticMarkup(<SetupDeployScreen deploymentId="run" />);
  return el;
}

describe("the rendered first-service deployment result", () => {
  beforeEach(() => { Object.assign(fixture,{held:false,heldStatus:"planning",lookups:[],retried:[],provider: "aws", projectId: "project", revisionProject: "project", wrongRevision: false }); });
  it.each(["planning","cancelled","failed"])("pasted setup route diverts a %s held record without revision loading, retry or active assertions",status=>{
   fixture.held=true;fixture.heldStatus=status;const el=page();
   expect(el.textContent).not.toMatch(/Deploying revision|retry deployment|open website|being built/i);expect(fixture.lookups.filter(Boolean)).toHaveLength(0);expect(fixture.retried.filter(Boolean)).toHaveLength(0);
   const link=[...el.querySelectorAll("a")].find(a=>a.textContent==="View local hold");
   expect(link?.getAttribute("href")).toBe("/p/demo/deploys/run?env=env&view=details");expect(el.querySelector("h1")?.textContent).toBe(status==="planning"?"Release held locally":status==="cancelled"?"Local hold released":"Hold status unconfirmed");
  });
  it("offers only in-project navigation when a provider succeeds; missing public route has a concrete next step", () => {
    const el = page();
    expect(el.querySelector("h1")?.textContent).toBe("Deployment run completed for revision 7");
    expect(el.querySelector('[role="note"]')?.textContent).toContain("add an HTTPS route");
    expect(el.textContent).not.toMatch(/is live|\bonline\b|open website/i);
    const links = [...el.querySelectorAll("a")];
    expect(links.every(a => a.getAttribute("href")?.startsWith("/"))).toBe(true);
    expect(links.find(a => a.textContent === "View deployment details")?.getAttribute("href")).toBe("/p/demo/deploys/run?env=env&view=details");
    expect(links.some(a => a.textContent?.includes("Open canvas"))).toBe(true);
  });
  it("makes local rehearsal the headline, not a footnote under a live status", () => {
    fixture.provider = "sandbox";
    const el = page();
    expect(el.querySelector("h1")?.textContent).toBe("Rehearsal completed for revision 7");
    expect(el.querySelector('[role="note"]')?.textContent).toContain("does not publish a website");
    expect(el.textContent).not.toMatch(/is live|\bonline\b/i);
  });
  it.each(["wrongRevision", "foreignProject"])("does not derive routing status from a %s snapshot", mismatch => {
    if (mismatch === "wrongRevision") fixture.wrongRevision = true;
    else fixture.revisionProject = "another";
    expect(page().querySelector('[role="note"]')?.textContent).toMatch(/Public website not verified/);
  });
  it("does not show another project's result or navigation", () => {
    fixture.projectId = "another";
    const el = page();
    expect(el.querySelector("h1")?.textContent).toBe("Deployment not found");
    expect(el.textContent).not.toContain("revision 7");
    expect(el.querySelectorAll('a[href*="/deploys/run"]')).toHaveLength(0);
  });
});

describe("the legacy release card", () => {
  it("does not draw completed build, release, or health checks when the success snapshot has no recorded steps", () => {
    const el = document.createElement("div");
    el.innerHTML = renderToStaticMarkup(<DeploySteps deployment={{ status: "succeeded", steps: [] }} variant="summary" />);
    expect(el.textContent).toContain("No deployment steps were recorded.");
    expect(el.textContent).not.toMatch(/health checks passed|new revision started|release ready/i);
  });
  it("shows an operator-reported URL as text, but makes only the scoped mock preview clickable", () => {
    const el = document.createElement("div");
    const output: Output = { kind: "url", key: "web", label: "web", value: "https://portfolio.example", targetId: "web", simulated: false };
    el.innerHTML = renderToStaticMarkup(<ReleaseCard title="Portfolio" address={releaseAddress([output], null, false, "run")} showPreview />);
    expect(el.textContent).toContain("portfolio.example");
    expect(el.querySelector("a")).toBeNull();
    const preview = { ...output, value: "/preview/run/web", simulated: true };
    el.innerHTML = renderToStaticMarkup(<ReleaseCard title="Portfolio" address={releaseAddress([preview], null, true, "run")} showPreview />);
    expect(el.querySelector("a")?.getAttribute("href")).toBe("/preview/run/web");
    expect(el.querySelector("a")?.textContent).toContain("Open simulated preview");
  });
});
