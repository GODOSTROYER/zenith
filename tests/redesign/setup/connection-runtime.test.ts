import { describe, expect, it } from "vitest";
import { awsDeployRoleName } from "@/lib/connections/view-identity";
import { connectionDetail, connectionHealth, type HealthRowsInput } from "@/lib/view/setup-connections";

const at = "2026-01-02T00:00:00Z";
const fixture = {
  providers: [{ id: "gcp", displayName: "Google Cloud", availability: "planned", regions: [] }],
  connections: [
    { id: "product", provider: "aws", label: "AWS dev", region: "us-east-1", status: "disconnected", platformConnectionId: "cloud", lastCheckedAt: at, grantedPermissions: [] },
  ],
  views: [
    { id: "cloud", provider: "aws", status: "failed", verificationDetail: "Trust mismatch.", identity: { accountId: "123456789012", deployRole: "FixtureDeploy" } },
    { id: "platform-only", provider: "oci", status: "verified", label: "Runner access", verifiedAt: "2026-01-01T00:00:00Z" },
  ],
} satisfies HealthRowsInput;

describe("connection runtime view", () => {
  it("projects only a validated role name from the matching IAM account", () => {
    expect(awsDeployRoleName("arn:aws:iam::123456789012:role/team/FixtureDeploy", "123456789012")).toBe("FixtureDeploy");
    expect(awsDeployRoleName("arn:aws:iam::123456789012:role/team/FixtureDeploy", "123456789013")).toBeUndefined();
    expect(awsDeployRoleName("arn:aws:sts::123456789012:assumed-role/FixtureDeploy/acct", "123456789012")).toBeUndefined();
  });
  it("combines real lists without duplicates, marks unconnected providers accurately", () => {
    const { rows, checkedAt } = connectionHealth(fixture);
    expect(checkedAt).toBe(at);
    expect(rows.filter(row => row.connectionId).map(r => r.connectionId).sort()).toEqual(["platform-only", "product"]);
    expect(rows.find(row => row.providerId === "gcp")?.pill.word).toBe("Planned");
    expect(rows.find(row => row.connectionId === "product")?.pill.word).toBe("Verification failed");
  });
  it("never substitutes data for unknown or unrecorded accounts", () => {
    expect(connectionDetail("missing", fixture)).toBeNull();
    const aws = connectionDetail("product", fixture);
    expect(aws).toMatchObject({ deployRole: "FixtureDeploy", subline: "AWS · •••• 9012", checkedAt: at, platformOnly: false });
    expect(aws?.sentence).toContain("did not change");
    expect(connectionDetail("platform-only", fixture)).toMatchObject({ platformOnly: true, deployRole: undefined });
    expect(connectionDetail("product", { ...fixture, views: undefined })?.deployRole).toBeUndefined();
  });
});
