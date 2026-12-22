import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { EnvironmentsSection } from "@/app/(product)/p/[slug]/settings/environments";
import type { Environment } from "@/lib/domain/types";

const health = vi.hoisted(() => ({
  error: undefined as Error | undefined,
  data: undefined as { environmentId: string; revisionId: string; state: string; message?: string; services: Record<string, { status: string }>; simulated: boolean; generatedBy: string | null } | undefined,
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
    projectId="project-test" refresh={() => {}} />);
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
    expect(markup).toContain("Health is unavailable. Retry the check.");
    expect(markup).toContain("Retry health check");
    expect(markup).not.toContain("has no managed services");
  });

  it("reserves the empty state for a successful response with no managed services", () => {
    health.data = { environmentId: "env-test", revisionId: "rev-test", state: "simulated", services: {}, simulated: true, generatedBy: "sandbox" };
    expect(render()).toContain("has no managed services");
  });

  it("distinguishes unmeasured hosted health from a revision without services", () => {
    health.data = { environmentId: "env-test", revisionId: "rev-test", state: "unavailable", message: "Runtime health is unknown.", services: {}, simulated: false, generatedBy: null };
    const markup = render();
    expect(markup).toContain("Runtime health is unknown.");
    expect(markup).not.toContain("has no managed services");
    expect(markup).not.toContain("services ok");
  });

  it("never displays a service reading from a stale revision", () => {
    health.data = { environmentId: "env-test", revisionId: "rev-other", state: "simulated", services: { api: { status: "ok" } }, simulated: true, generatedBy: "sandbox" };
    expect(render()).not.toContain("services ok");
  });

  it("retains the simulation label on populated synthetic health", () => {
    health.data = { environmentId: "env-test", revisionId: "rev-test", state: "simulated", services: { api: { status: "ok" } }, simulated: true, generatedBy: "sandbox" };
    const markup = render();
    expect(markup).toContain("1/1 services ok");
    expect(markup).toContain("simulated");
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
