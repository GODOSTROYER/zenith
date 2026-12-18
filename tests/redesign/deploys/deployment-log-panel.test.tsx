import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { DeploymentLogPanel } from "@/components/deploy/run/deployment-log-panel";
import type { DeploymentLogSnapshot } from "@/lib/view/deployment-log-journal";

const hook = vi.hoisted(() => vi.fn());
vi.mock("@/lib/client/api", () => ({ useJson: hook }));
const sample: DeploymentLogSnapshot = { deploymentId: "run/one", view: "deployment", origin: "workflow-journal",
  providerOutput: "not-collected", runStatus: "succeeded", buildStep: "done", limited: false, lines: [] };
afterEach(() => hook.mockReset());
function view(initialView: "deployment" | "build" = "deployment") {
  const el = document.createElement("div");
  el.innerHTML = renderToStaticMarkup(<DeploymentLogPanel deploymentId="run/one" initialView={initialView} />);
  return el;
}
describe("deployment journal presentation", () => {
  it("labels workflow lines as a recorded journal and not provider stdout", () => {
    hook.mockReturnValue({data: {...sample, lines:[{ seq:1, ts:"2026-01-01T00:00:00Z", stepId:"step-build", stream:"provider", line:"build completed" }] }});
    const el = view();
    expect(hook).toHaveBeenCalledWith("/api/deployments/run%2Fone/logs?view=deployment");
    expect(el.textContent).toContain("Zenith workflow journal");
    expect(el.textContent).toContain("build completed");
    expect(el.textContent).toContain("Output");
    expect(el.innerHTML).not.toContain("Raw provider output");
    expect(el.textContent).toContain("Full provider build output and application logs aren't collected");
  });

  it("distinguishes a skipped build from no lines and marks local engine data", () => {
    hook.mockReturnValue({data: {...sample, view:"build", origin:"engine-journal", buildStep:"skipped" }});
    const el = view("build");
    expect(el.textContent).toContain("Entries may be simulated");
    expect(el.textContent).toContain("skipped the build step");
  });

  it("does not borrow a previous deployment or tab's result while loading", () => {
    hook.mockReturnValue({ data: sample, loading:true });
    const el = view("build");
    expect(el.textContent).toContain("Loading the deployment journal");
    expect(el.textContent).not.toContain("No journal lines were recorded");
  });

  it("distinguishes a pending run, a bounded window and an unavailable read", () => {
    hook.mockReturnValue({data: {...sample, runStatus:"awaiting_approval"}});
    expect(view().textContent).toContain("No deployment activity has been recorded yet");
    hook.mockReturnValue({data: {...sample, limited:true}});
    expect(view().textContent).toContain("No lines found in the recent journal window");
    hook.mockReturnValue({data: sample, error: {status:503}});
    expect(view().textContent).toContain("couldn't be loaded");
    expect(view().textContent).not.toContain("No journal lines were recorded");
  });
});
