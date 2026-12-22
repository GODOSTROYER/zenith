import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { EnvironmentsSection } from "@/app/(product)/p/[slug]/settings/environments";
import type { Environment } from "@/lib/domain/types";

const health = vi.hoisted(() => ({
  error: undefined as Error | undefined,
  data: undefined as { environmentId: string; revisionId: string; state: string; source?: string; message?: string; services: Record<string, { status: string }>; simulated: boolean; generatedBy: string | null } | undefined,
  loading: false,
  refresh: vi.fn(),
}));

vi.mock("@/lib/client/api", async (original) => ({
  ...await original<typeof import("@/lib/client/api")>(),
  useJson: () => health,
}));
vi.mock("@/app/(product)/p/[slug]/settings/access", () => ({ useGate: () => () => undefined }));

const environment: Environment = {
  id: "env-test", projectId: "project-test", name: "Staging", class: "staging",
  connectionId: "sandbox", region: "local", deployedRevisionId: "rev-test",
  policies: { approvalRequired: false, allowStatefulDeletion: false },
  baseDomain: "staging.example.test", createdAt: "2026-09-01T00:00:00.000Z",
};

function render(recordRemoval?: { project: boolean; environments: Record<string, boolean> }, withSibling = false) {
  return renderToStaticMarkup(<EnvironmentsSection recordRemoval={recordRemoval} environments={withSibling ? [environment, { ...environment, id: "second" }] : [environment]} revisions={[]}
    deployments={[]} connections={[]} providerById={new Map()} connectionsLoaded role="admin"
    workspaceId="workspace-test" projectSlug="demo" projectId="project-test" refresh={() => {}} />);
}

beforeEach(() => {
  health.error = undefined;
  health.data = undefined;
  health.loading = false;
});

describe("Settings environment health", () => {
  it("shows a recoverable request error instead of claiming the revision has no services", () => {
    health.error = new Error("Health is unavailable. Retry the check.");
    const markup = render();
    expect(markup).toContain("Runtime health unavailable.");
    expect(markup).not.toContain("Health is unavailable. Retry the check.");
    expect(markup).toContain("Reload health record");
    expect(markup).not.toContain("No services in this simulation.");
  });

  it("reserves the empty state for a successful response with no managed services", () => {
    health.data = { environmentId: "env-test", revisionId: "rev-test", state: "simulated", services: {}, simulated: true, source: "local_sandbox", generatedBy: "sandbox" };
    expect(render()).toContain("No services in this simulation.");
  });

  it("distinguishes unmeasured hosted health from a revision without services", () => {
    health.data = { environmentId: "env-test", revisionId: "rev-test", state: "unavailable", message: "Runtime health is unknown.", services: {}, simulated: false, generatedBy: null };
    const markup = render();
    expect(markup).toContain("Runtime health not measured.");
    expect(markup).not.toContain("No services in this simulation.");
    expect(markup).not.toContain("services OK");
  });

  it("never displays a service reading from a stale revision", () => {
    health.data = { environmentId: "env-test", revisionId: "rev-other", state: "simulated", services: { api: { status: "ok" } }, simulated: true, source: "local_sandbox", generatedBy: "sandbox" };
    expect(render()).not.toContain("services OK");
  });

  it("retains the simulation label on populated synthetic health", () => {
    health.data = { environmentId: "env-test", revisionId: "rev-test", state: "simulated", services: { api: { status: "ok" } }, simulated: true, source: "local_sandbox", generatedBy: "sandbox" };
    const markup = render();
    expect(markup).toContain("1/1 services OK in simulation");
    expect(markup).toContain("Simulated");
  });
});


describe("Settings record-removal affordance", () => {
  it("disables Delete with the server hold, also failing closed on an older payload", () => {
    const card = (html: string) => {
      const el = document.createElement("div"); el.innerHTML = html;
      return [...el.querySelectorAll("button")].find(b => b.textContent?.trim() === "Delete")!;
    };
    const held = card(render({ project: false, environments: { "env-test": false, second: false } }, true));
    expect(held.disabled).toBe(true);
    expect(held.title).toContain("does not stop resources or charges");
    expect(card(render(undefined, true)).disabled).toBe(true);
    expect(card(render({ project: true, environments: { "env-test": true, second: true } }, true)).disabled).toBe(false);
  });
});
