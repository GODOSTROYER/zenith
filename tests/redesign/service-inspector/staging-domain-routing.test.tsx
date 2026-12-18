import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DomainsPanel from "@/components/panels/domains";
import type { DomainView } from "@/lib/managed-serving/domain-service";
import type { StagingCnameRecord } from "@/lib/managed-serving/staging-cname";
import type { Environment } from "@/lib/domain/types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const fixture = vi.hoisted(() => ({
  environmentClass: "staging" as Environment["class"], claim: undefined as DomainView | undefined,
  routing: undefined as StagingCnameRecord | undefined, certificate: "unknown",
  api: vi.fn(), refresh: vi.fn(), navigate: vi.fn(),
}));
vi.mock("@/components/shell/project-context", () => ({
  useProjectData: () => ({
    project: { id: "p", name: "Project", workingManifest: { services: [], routes: [{ id: "route", host: "known.example.test" }], bindings: [] } },
    selectedEnv: { id: "stage", name: "Staging", class: fixture.environmentClass, target: { provider: "zenith" } }, selectedEnvId: "stage",
  }),
}));
vi.mock("@/components/shell/shell-context", () => ({ useShellOptional: () => ({ boot: { role: "viewer", connections: [] } }) }));
vi.mock("@/components/canvas/use-panel-route", () => ({ usePanelRoute: () => ({ set: fixture.navigate, open: fixture.navigate }) }));
vi.mock("@/lib/client/api", () => ({
  api: fixture.api,
  planAction: vi.fn(),
  executeAction: vi.fn(),
  useJson: (uri: string | null) => ({
    data: uri?.includes("/status")
      ? { environmentId: "stage", certificates: [{ hostname: "app.example.co.uk", state: fixture.certificate }], probeConfigured: false }
      : { environmentId: "stage", domains: fixture.claim ? [fixture.claim] : [], stagingRouting: fixture.routing },
    refresh: fixture.refresh,
  }),
}));

const claim: DomainView = {
  id: "dom", environmentId: "stage", hostname: "app.example.co.uk", status: "verified", state: "serving",
  verifiedAt: "2026-12-18T07:00:00.000Z", expiresAt: "2027-01-18T07:00:00.000Z", lastCheckedAt: null,
  lastOutcome: "verified", failureCount: 0, challengeRecord: "_zenith-challenge.app.example.co.uk",
};
const pilot: StagingCnameRecord = {
  environmentId: "stage", domainId: "dom", hostname: claim.hostname, type: "CNAME", zone: "example.co.uk",
  name: "app", target: "gateway.zenith.test",
};
let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  vi.clearAllMocks();
  fixture.environmentClass = "staging";
  fixture.claim = claim;
  fixture.routing = pilot;
  fixture.certificate = "unknown";
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});
const render = (view = "status") => act(async () =>
  root.render(<DomainsPanel params={{ view, domain: "dom", route: "route" }} close={() => {}} />));

describe("custom domain CNAME pilot panel", () => {
  it("presents CNAME separately from TXT ownership, certificate state and HTTPS observations", async () => {
    await render();
    const s = host.textContent!;
    expect(s).toContain("DNS routing");
    expect(s).toContain("CNAME");
    expect(s).toContain(pilot.target);
    expect(s).toContain("has not confirmed that the DNS record is published");
    expect(s).toContain("DNS ownership record");
    expect(s).toContain("TXT");
    expect(s).toContain("CertificateNot observed");
    expect(s).toContain("Public HTTPSNot checked");
    expect(fixture.api).not.toHaveBeenCalled();
  });

  it("does not reveal a stale response's CNAME for another scope or a pending claim", async () => {
    fixture.routing = { ...pilot, environmentId: "other" };
    await render();
    expect(host.textContent).not.toContain(pilot.target);
    fixture.claim = { ...claim, status: "pending", state: "pending", lastOutcome: null };
    fixture.routing = pilot;
    await render();
    expect(host.textContent).not.toContain(pilot.target);
    fixture.claim = claim;
    fixture.environmentClass = "production";
    await render();
    expect(host.textContent).not.toContain(pilot.target);
    expect(fixture.api).not.toHaveBeenCalled();
  });

  it("labels the existing route and offers no primary-address or redirect switch", async () => {
    await render("manage");
    expect(host.textContent).toContain("Configured route");
    expect(host.textContent).toContain("known.example.test");
    expect(host.textContent).toContain("automatic redirects are not supported");
    expect(Array.from(host.querySelectorAll("button")).every(b => !/primary|redirect/i.test(b.textContent ?? ""))).toBe(true);
  });
});
