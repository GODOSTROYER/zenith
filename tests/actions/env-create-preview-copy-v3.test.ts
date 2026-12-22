import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { ActionContext } from "@/lib/actions/core";
import { emptyManifest, type CloudConnection, type Environment, type Project } from "@/lib/domain/types";
import { tempDataDir } from "../_support/data-dir";

tempDataDir("zenith-create-copies-", { fast: true });
const { runAction } = await import("@/lib/actions/core");
const { db, resetDb } = await import("@/lib/db/store");
const { registerProvider } = await import("@/lib/providers/types");
const { sandboxProvider } = await import("@/lib/providers/sandbox/provider");
const { envPlanDetails } = await import("@/lib/actions/defs/env");
await import("@/lib/actions/defs");

const now = "2026-12-01T00:00:00Z";
const ctx: ActionContext = {
  workspaceId: "workspace-unit", projectId: "project-unit",
  actor: { id: "operator-unit", type: "user", name: "Operator" },
};
const project: Project = {
  id: "project-unit", workspaceId: "workspace-unit", name: "Calendar", slug: "calendar",
  origin: { type: "blank" }, workingManifest: emptyManifest(), createdAt: now,
};
const local: CloudConnection = {
  id: "connected-unit", workspaceId: "workspace-unit", label: "AWS production (misleading local alias)", region: "local",
  provider: "sandbox", status: "healthy", grantedPermissions: [], createdAt: now,
};
// Production boot registers adapters. Register only the local adapter here;
// never start a ticker or make a provider call in this evidence fixture.
beforeAll(() => registerProvider(sandboxProvider));
beforeEach(() => resetDb({
  workspaces: [{ id: "workspace-unit", name: "Unit", slug: "unit", createdAt: now }],
  projects: [structuredClone(project)], connections: [structuredClone(local)],
}));

describe("new-environment review explains what it actually saves", () => {
  it("checks the actual local create preview: named target, no live domain or automatic deploy", async () => {
    const { plan } = await runAction("env.create", ctx, {
      projectId: project.id, name: "stage-now", class: "staging", connectionId: local.id, reviewCreate: true,
    }, { mode: "plan" });
    expect(plan?.blocked).toBeFalsy();
    expect(plan?.requiredRole).toBe("editor"); // AWS selection has a stricter, distinct role.
    const text = plan!.details.join(" ");
    expect(text).toContain("Saves a staging environment record. No deployment, cloud provisioning or DNS change.");
    expect(text).toMatch(/Selected deploy target: Local sandbox · rehearsal only.*Region: local/);
    expect(text).not.toContain(local.label);
    expect(plan?.reviewedEnvironmentCreate).toMatchObject({
      name: "stage-now", targetLabel: "Local sandbox · rehearsal only", region: "local",
    });
    expect(text).toContain("Configured base domain: stage-now.calendar.zenith.app.");
    expect(text).toContain("No extra environment approval. Other release checks still apply.");
    expect(text).toContain("No workload cost is shown in this preview.");
    expect(text).not.toMatch(/https?:\/\/|costs nothing|deploys apply as soon as/iu);
    expect(db().environments).toHaveLength(0);
    expect(db().deployments).toHaveLength(0);
    expect(db().connections).toHaveLength(1);
  });

  it("only priced items get a labeled estimate; the selected account name exposes no locator", () => {
    const p: Project = { ...project, workingManifest: { ...emptyManifest(), services: [{
      id: "web", name: "web", kind: "web", ownership: "managed", source: { type: "image", image: "fixture" },
      size: "small", replicas: 1, port: 3000, env: [],
    }] } };
    const conn: CloudConnection = { ...local, provider: "aws", label: "arn:aws:iam::111122223333:role/fixture", region: "us-east-1" };
    const env: Environment = {
      id: "env-unit", name: "prod", class: "production", region: "us-east-1", projectId: p.id,
      connectionId: conn.id, baseDomain: "calendar.example.test", createdAt: now,
      policies: { approvalRequired: true, budgetUsdMonthly: 35, allowStatefulDeletion: false },
    };
    const text = envPlanDetails(p, env, conn).join(" ");
    expect(text).toMatch(/Selected deploy target: (AWS|Amazon Web Services).*Region: us-east-1/i);
    expect(text).toMatch(/estimate for priced items: \$[\d,.]+\/month\. This is not a bill/i);
    expect(text).toContain("Plan alert at $35.00/month. Not a spending cap.");
    expect(text).toContain("A person must approve deployments to this environment.");
    expect(text).not.toMatch(/111122223333|arn:aws|role\/fixture|https?:\/\//i);
  });
});
