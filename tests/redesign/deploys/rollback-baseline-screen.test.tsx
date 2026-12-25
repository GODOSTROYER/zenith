import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { RollbackBaselineCard, RollbackBaselineContent } from "@/app/(product)/p/[slug]/deploys/[deploymentId]/rollback-baseline";
import type { Deployment } from "@/lib/domain/types";

const mock = vi.hoisted(() => ({ data: undefined as unknown }));
vi.mock("@/lib/client/api", () => ({ useJson: () => ({ data: mock.data, loading: false }) }));

const recorded = { state: "recorded" as const, revisionNumber: 7, imageDigest: `sha256:${"a".repeat(64)}`,
  appliedPlanConfigurationDigest: "b".repeat(64), runtimeConfigurationDigest: "d".repeat(64), pinnedSecretVersions: 1,
  provenHosts: ["app.example.test"], provenAt: "2026-12-17T12:01:30.000Z", baselineDigest: "c".repeat(64) };
const deployment = { id: "deployment", revisionId: "r1" } as Deployment;

describe("rollback evidence card", () => {
  it("does not expose a disabled or enabled runtime command or website link, even with matched records", () => {
    const html = renderToStaticMarkup(<RollbackBaselineContent baseline={recorded} loading={false} />);
    expect(html).toContain("Revision 7");
    expect(html).toContain("does not authorize rollback or verify the public site");
    expect(html).not.toMatch(/<a |<button/);
  });
  it("uses a clear blocker instead of a pretend historical image", () => {
    const html = renderToStaticMarkup(<RollbackBaselineContent baseline={{ state: "held", reason: "image_unverified" }} loading={false} />);
    expect(html).toContain("no verified readback");
    expect(html).not.toContain("sha256:");
  });
  it("does not display stale results after navigating to another deployment", () => {
    mock.data = { deploymentId: "old-deployment", revisionId: "r1", baseline: recorded };
    const html = renderToStaticMarkup(<RollbackBaselineCard deployment={deployment} show />);
    expect(html).not.toContain("Revision 7");
  });
});
