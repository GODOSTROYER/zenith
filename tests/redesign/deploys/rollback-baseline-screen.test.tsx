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
  it("says in plain words what was confirmed, where and with which secrets", () => {
    const text = (over = {}) => renderToStaticMarkup(<RollbackBaselineContent baseline={{ ...recorded, ...over }} loading={false} />).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
    expect(text()).toContain("app.example.test");
    expect(text()).toMatch(/Confirmed at .*2026/);
    expect(text()).toContain("1 secret, at the exact version it used");
    expect(text({ pinnedSecretVersions: 3 })).toContain("3 secrets, each at the exact version it used");
    expect(text({ pinnedSecretVersions: 0 })).toContain("This release used no secrets");
    expect(text({ provenHosts: [] })).toContain("No hostname was recorded");
    expect(text()).toContain("d".repeat(64));
    expect(text()).not.toMatch(/runtime_configuration|readback|pinnedSecret/);
  });
  it.each([
    ["runtime_configuration", "configuration_unverified", /did not record the configuration/],
    ["secret_versions", "configuration_unverified", /version of at least one secret .* is not known/],
    ["hostname_proof", "image_unverified", /never confirmed to be serving its hostname/],
  ] as const)("names the missing evidence: %s", (missing, reason, words) => {
    const html = renderToStaticMarkup(<RollbackBaselineContent baseline={{ state: "held", reason, missing }} loading={false} />);
    expect(html).toMatch(words);
    expect(html).not.toContain(missing);
  });
  it("does not display stale results after navigating to another deployment", () => {
    mock.data = { deploymentId: "old-deployment", revisionId: "r1", baseline: recorded };
    const html = renderToStaticMarkup(<RollbackBaselineCard deployment={deployment} show />);
    expect(html).not.toContain("Revision 7");
  });
});
