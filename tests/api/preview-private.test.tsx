import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { Deployment } from "@/lib/domain/types";
import PreviewPage from "@/app/preview/[deploymentId]/[serviceId]/page";
import { isPublicPath } from "@/lib/supabase/env";

const fixture = vi.hoisted(() => ({ read: vi.fn(), access: vi.fn(), fileRead: vi.fn(), pgRead: vi.fn() }));
vi.mock("@/lib/client/api", () => ({ useJson: fixture.read }));
vi.mock("@/lib/waitlist/enforcement", () => ({ requireProductPageAccess: fixture.access }));
vi.mock("@/lib/db/store", () => ({ q: { deployment: fixture.fileRead } }));
vi.mock("@/lib/db/postgres-store", () => ({ readRowsByIdAsync: fixture.pgRead }));

const run: Pick<Deployment, "status" | "id" | "outputs" | "executor"> = {
  id: "run", status: "succeeded",
  outputs: [{ key: "site", targetId: "web", label: "private-provider-metadata",
    kind: "url", value: "/preview/run/web", simulated: true }],
};
async function page() {
  const markup = renderToStaticMarkup(await PreviewPage({ params: Promise.resolve({ deploymentId: "run", serviceId: "web" }) }));
  expect(fixture.fileRead).not.toHaveBeenCalled();
  expect(fixture.pgRead).not.toHaveBeenCalled();
  expect(fixture.access).toHaveBeenCalled();
  expect(fixture.read).toHaveBeenCalledWith("/api/deployments/run");
  expect(markup).not.toContain("private-provider-metadata");
  return markup;
}
describe("hosted preview uses only an admitted member’s scoped deployment response", () => {
  beforeEach(() => { vi.resetAllMocks(); vi.stubEnv("ZENITH_BETA_PROFILE", "aws-private"); });
  afterEach(() => { vi.unstubAllEnvs(); });
  it.each([401, 403, 404])("a scoped %s produces the same neutral result without unscoped fallback", async status => {
    fixture.read.mockReturnValue({ error: { status }, data: { deployment: run } });
    expect(isPublicPath("/preview/run/web")).toBe(false);
    expect(await page()).toContain("Preview unavailable");
  });
  it("blocks current-provider and workflow inference but preserves an exact signed-in local rehearsal", async () => {
    fixture.read.mockReturnValue({ data: { deployment: run } });
    expect(await page()).toContain("recorded a local rehearsal");
    for (const deployment of [
      { ...run, id: "other" }, { ...run, status: "failed" }, { ...run, executor: "workflow" },
      { ...run, outputs: [{ ...run.outputs[0], simulated: undefined }] },
      { ...run, outputs: [{ ...run.outputs[0], value: "https://private-provider-metadata" }] },
    ]) {
      fixture.read.mockReturnValue({ data: { deployment } });
      expect(await page()).toContain("Preview unavailable");
    }
  });
  it("does not treat a Postgres or hosted install as the local file demo even with the demo flag", async () => {
    vi.stubEnv("ZENITH_BETA_PROFILE", "off"); vi.stubEnv("ZENITH_DEMO_MODE", "1");
    fixture.read.mockReturnValue({ loading: true });
    vi.stubEnv("ZENITH_STORE", "postgres");
    expect(isPublicPath("/preview/run/web")).toBe(false);
    expect(await page()).toContain("Checking preview");
    vi.stubEnv("ZENITH_STORE", "file"); vi.stubEnv("ZENITH_HOSTED_MODE", "1");
    expect(isPublicPath("/preview/run/web")).toBe(false);
    expect(await page()).toContain("Checking preview");
  });
  it("checks page admission before rendering or reading any snapshot", async () => {
    fixture.access.mockRejectedValue(new Error("admission required"));
    await expect(PreviewPage({ params: Promise.resolve({ deploymentId: "run", serviceId: "web" }) })).rejects.toThrow("admission required");
    expect(fixture.fileRead).not.toHaveBeenCalled();
    expect(fixture.pgRead).not.toHaveBeenCalled();
    expect(fixture.read).not.toHaveBeenCalled();
  });
});
