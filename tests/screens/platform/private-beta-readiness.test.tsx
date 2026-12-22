import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import ReadinessPage from "@/app/(product)/platform/readiness/page";

const load = vi.hoisted(() => vi.fn());
vi.mock("@/app/(product)/platform/_lib/loaders", () => ({ loadReadiness: load }));
vi.mock("@/app/(product)/platform/_components/page-state", () => ({
  EvidenceNote: () => null, PageState: () => null,
}));

afterEach(() => vi.unstubAllEnvs());

async function render(provider: "aws" | "zenith" | "sandbox", mode: "aws-private" | "off") {
  vi.stubEnv("ZENITH_BETA_PROFILE", mode);
  load.mockResolvedValue({ data: {
    selected: provider, providers: [provider], visible: true,
    readiness: { provider, checkedAt: "2026-12-21T00:00:00Z", ready: true, checks: [] },
  } });
  return renderToStaticMarkup(await ReadinessPage({ searchParams: Promise.resolve({ provider }) }));
}

describe("private-beta provider readiness", () => {
  it("does not imply passing structural checks enable AWS dispatch", async () => {
    const page = await render("aws", "aws-private");
    expect(page).toContain("Prerequisites present");
    expect(page).toContain("AWS deployments are on hold");
    expect(page).toContain("Zenith Managed AWS is not yet offered");
  });

  it("distinguishes the legacy managed runtime from managed AWS", async () => {
    expect(await render("zenith", "aws-private")).toContain("existing Zenith Managed checks are for a different runtime");
  });

  it("does not show an AWS hold for local rehearsal or a different profile", async () => {
    expect(await render("sandbox", "aws-private")).not.toContain("AWS deployments are on hold");
    expect(await render("aws", "off")).not.toContain("AWS deployments are on hold");
  });
});
