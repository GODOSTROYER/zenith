import { afterEach, describe, expect, it, vi } from "vitest";
import { act, type ComponentProps } from "react";
import { createRoot } from "react-dom/client";
import type { AlertEvent } from "@/lib/domain/types";
import IncidentPanel from "@/components/panels/incident";

const state = vi.hoisted(() => ({
  record: undefined as AlertEvent | undefined,
  error: undefined as { status: number } | undefined,
  loading: false,
  open: vi.fn(),
  refresh: vi.fn(),
}));
vi.mock("next/link", () => ({
  default: ({ children, ...props }: ComponentProps<"a">) => <a {...props}>{children}</a>,
}));
vi.mock("@/components/canvas/use-panel-route", () => ({ usePanelRoute: () => ({ open: state.open }) }));
vi.mock("@/components/shell/project-context", () => ({ useProjectData: () => ({
  project: { id: "p", slug: "atlas", name: "Atlas" }, selectedEnv: { name: "staging" }, selectedEnvId: "staging",
}) }));
vi.mock("@/lib/client/alerts", () => ({ useAlertEvent: () => ({
  data: state.record && { event: state.record }, error: state.error, loading: state.loading, refresh: state.refresh,
}) }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const event: AlertEvent = {
  id: "event-1", projectId: "p", environmentId: "staging", ruleId: "rule",
  firedAt: "2026-12-17T16:00:00Z", summary: "Recorded simulator warning",
  detail: "A service was below its simulated threshold.", severity: "medium", simulated: true,
};
let dispose: (() => void) | undefined;
afterEach(() => {
  dispose?.();
  state.record = undefined; state.loading = false; state.error = undefined;
  vi.clearAllMocks();
});
function fixture() {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const render = () => act(() => root.render(<IncidentPanel params={{ alert: event.id }} close={()=>undefined} />));
  dispose = () => { act(() => root.unmount()); host.remove(); };
  render();
  return { host, render, control: (text: string) => Array.from(host.querySelectorAll("button")).find(button => button.textContent?.includes(text)) };
}

describe("recorded incident panel", () => {
  it("routes Gimbal to the exact supported alert question and scope", () => {
    state.record = event;
    const { host, control } = fixture();
    expect(host.textContent).toContain(event.summary);
    expect(control("Review options")).toBeTruthy();
    act(() => control("Ask Gimbal")!.click());
    expect(state.open).toHaveBeenCalledWith("gimbal", { ask: "Why did this alert fire?", context: "alert:event-1" });
  });
  it("hides cached details and recovery actions on failed revalidation, and allows retry", () => {
    state.record = event;
    const { host, render, control } = fixture();
    expect(control("Review options")).toBeTruthy();
    state.error = { status: 503 }; render();
    expect(host.textContent).toContain("Alert history unavailable");
    expect(host.textContent).toContain("The last alert status is no longer verified");
    expect(host.textContent).not.toContain(event.summary);
    expect(control("Review options")).toBeUndefined(); expect(control("Ask Gimbal")).toBeUndefined();
    act(() => control("Try again")!.click());
    expect(state.refresh).toHaveBeenCalledOnce();
    state.error = { status: 404 }; render();
    expect(host.textContent).toContain("No matching alert");
    expect(host.textContent).not.toContain(event.detail);
    expect(control("Review options")).toBeUndefined();
  });
});
