import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { DeploymentLogPanel } from "@/components/deploy/run/deployment-log-panel";
import type { DeploymentLogSnapshot } from "@/lib/view/deployment-log-journal";
import { signalUnavailable } from "@/lib/view/project-views-signals";

const { hook, older } = vi.hoisted(() => ({ hook: vi.fn(), older: vi.fn() }));
vi.mock("@/lib/client/api", () => ({ useJson: hook, api: older }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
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
    expect(hook).toHaveBeenCalledWith("/api/deployments/run%2Fone/logs?view=deployment", expect.any(Number));
    expect(el.textContent).toContain("Zenith workflow journal");
    expect(el.textContent).toContain("build completed");
    expect(el.textContent).toContain("Output");
    expect(el.innerHTML).not.toContain("Raw provider output");
    expect(el.textContent).toContain("These are Zenith's own notes. No cloud build output is recorded");
    expect(el.textContent).not.toContain("aren't collected");
  });

  it("says whether build output is included, still arriving or not for this reader, and keeps the lines there are", () => {
    const lines = [{ seq:1, ts:"2026-01-01T00:00:00Z", stepId:"step-build", stream:"info" as const, line:"Zenith's note" }];
    hook.mockReturnValue({data: {...sample, lines, providerOutput:"collected"}});
    expect(view().textContent).toContain("Build output is included");
    hook.mockReturnValue({data: {...sample, lines, providerOutput:"collecting"}});
    expect(view().textContent).toContain("still arriving");
    hook.mockReturnValue({data: {...sample, lines, providerOutput:"unavailable", providerReason: signalUnavailable("build", "not_permitted", "AWS")}});
    const el = view();
    expect(el.textContent).toContain("you don't have access to logs in this environment. Ask a workspace admin");
    expect(el.textContent).toContain("Zenith's note");
  });

  it("names the service only when several builds share the journal", () => {
    const line = (seq: number, service: string) => ({ seq, ts:"2026-01-01T00:00:00Z", stepId:"step-build", stream:"provider" as const, line:`l${seq}`, service });
    hook.mockReturnValue({data: {...sample, lines:[line(1, "api"), line(2, "api")]}});
    expect(view().textContent).not.toContain("[api]");
    hook.mockReturnValue({data: {...sample, lines:[line(1, "api"), line(2, "jobs")]}});
    expect(view().textContent).toContain("[jobs] l2");
  });

  it("keeps the lines on screen when an update fails, but not when access has ended", () => {
    const data = {...sample, lines:[{ seq:1, ts:"2026-01-01T00:00:00Z", stepId:"step-build", stream:"info", line:"kept" }] };
    hook.mockReturnValue({data, error:{status:503}});
    expect(view().textContent).toMatch(/couldn't be updated.*kept/s);
    hook.mockReturnValue({data, error:{status:404}});
    expect(view().textContent).not.toContain("kept");
  });

  it("loads older lines on request", async () => {
    const line = (seq: number) => ({ seq, ts:"2026-01-01T00:00:00Z", stepId:"step-build", stream:"info", line:`l${seq};` });
    hook.mockReturnValue({data: {...sample, limited:true, older:5, lines:[line(5)]}});
    older.mockResolvedValue({...sample, older:null, lines:[line(4)]});
    const el = document.createElement("div"), root = createRoot(el);
    await act(async () => root.render(<DeploymentLogPanel deploymentId="run/one" />));
    const button = [...el.querySelectorAll("button")].find(b => b.textContent?.includes("Load older lines"))!;
    await act(async () => button.click());
    expect(older).toHaveBeenCalledWith("/api/deployments/run%2Fone/logs?view=deployment&before=5");
    expect(el.textContent).toMatch(/l4;.*l5;/s);
    expect(el.textContent).not.toContain("Load older lines");
    expect(el.textContent).not.toContain("Only recent history");
    await act(async () => root.unmount());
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
