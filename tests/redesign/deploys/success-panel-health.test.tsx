import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { Deployment } from "@/lib/domain/types";
import { signalUnavailable } from "@/lib/view/project-views-signals";

const useJson = vi.hoisted(() => vi.fn());
vi.mock("@/lib/client/api", () => ({ useJson }));
vi.mock("@/components/shell/project-context", () => ({ useProjectData: () => ({ project: { id: "p", slug: "atlas", workingManifest: { version: 1, services: [], resources: [], routes: [], bindings: [] } }, environments: [{ id: "e", name: "production", connectionId: "c", policies: {} }], changesets: {} }) }));
vi.mock("@/components/shell/shell-context", () => ({ useShell: () => ({ boot: { connections: [{ id: "c", provider: "aws" }] } }) }));
const { SuccessPanel } = await import("@/components/deploy/success-panel");

const deployment = { id: "d", environmentId: "e", revisionId: "r", status: "succeeded", outputs: [], changeSummary: "x" } as unknown as Deployment;
const html = (health: unknown) => {
  useJson.mockImplementation((url: string) => url.startsWith("/api/health/") ? { data: health } : { data: undefined });
  return renderToStaticMarkup(<SuccessPanel deployment={deployment} onAddRoute={() => undefined} />);
};
afterEach(() => useJson.mockReset());

describe("health on the success panel", () => {
  it("leaves out a latency nobody measured, and shows a measured one", () => {
    const service = { status: "ok", replicasReady: 2, replicasDesired: 2 };
    const without = html({ simulated: false, services: { api: service } });
    expect(without).toContain("2/2 ready.");
    expect(without).not.toMatch(/undefined|NaN|ready ·/);
    expect(html({ simulated: false, services: { api: { ...service, latencyMs: 12 } } })).toContain("2/2 ready · 12ms.");
  });
  it("says why health is missing instead of showing nothing", () => {
    expect(html({ simulated: false, services: {}, unavailable: signalUnavailable("health", "access_refused", "AWS") })).toContain("AWS refused the read.");
    expect(html({ simulated: false, services: {}, unavailable: null, unknown: { api: signalUnavailable("health", "source_missing", "AWS") } })).toContain("api · health unknown");
  });
});
