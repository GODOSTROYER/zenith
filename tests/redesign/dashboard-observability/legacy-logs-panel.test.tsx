import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { LogsPanel } from "@/app/(product)/p/[slug]/observe/logs-panel";
import { emptyManifest, type Revision } from "@/lib/domain/types";

const reads = vi.hoisted(() => ({
  health: vi.fn(), stream: vi.fn(() => ({ connected: false })),
}));
vi.mock("@/lib/client/environment-health", () => ({ useEnvironmentHealth: reads.health }));
vi.mock("@/lib/client/api", async original => ({ ...await original<typeof import("@/lib/client/api")>(), useEventStream: reads.stream }));
const working = emptyManifest();
const rev = { id: "rev-a", manifest: working, number: 1 } as Revision;
const render = (running = rev, revisionId = "rev-a") => renderToStaticMarkup(
  <LogsPanel environmentId="env" working={working} running={running} deployed revisionId={revisionId}/>,
);
beforeEach(() => { reads.stream.mockClear(); reads.health.mockReset(); });

describe("Observe log provenance", () => {
  it("shows no simulation, fake log rate or client stream for a hosted revision", () => {
    reads.health.mockReturnValue({ data: { state: "unavailable" } });
    const markup = render();
    expect(markup).toContain("No application log source is available");
    expect(markup).not.toMatch(/simulated|streaming|on stderr|\/min/);
    expect(reads.stream).not.toHaveBeenCalled();
  });
  it("only mounts the Sandbox viewer once the displayed revision matches the readback", () => {
    reads.health.mockReturnValue({ data: { state: "simulated" } });
    expect(render(rev, "rev-b")).not.toContain("Local Sandbox simulation of");
    expect(reads.stream).not.toHaveBeenCalled();
    const local = render();
    expect(local).toContain("Local Sandbox simulation of r1");
    expect(reads.stream).toHaveBeenCalled();
  });
});
