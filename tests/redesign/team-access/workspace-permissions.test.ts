import { describe, expect, it } from "vitest";
import { deploymentAccessFor, previewWorkspacePermissions } from "@/lib/view/workspace-permissions";
import type { WorkspaceRole } from "@/lib/domain/roles";

const catalog = [
  { id: "deploy.apply", requiredRole: "editor" },
  { id: "deploy.approve", requiredRole: "admin" },
  { id: "system.updateService", requiredRole: "editor" },
  { id: "system.setSecret", requiredRole: "editor" },
  { id: "ops.scaleService", requiredRole: "editor" },
] satisfies { id: string; requiredRole: WorkspaceRole }[];
const prod = { class:"production", policies: { approvalRequired:true } } as const;
const stage = { class:"staging", policies: { approvalRequired:false } } as const;

describe("read-only deployment permission preview", () => {
  it("honors the current catalog and the actual environment approval policy", () => {
    expect(deploymentAccessFor("viewer", prod, catalog)).toEqual({ deploy:"refused", approve:false });
    expect(deploymentAccessFor("editor", prod, catalog)).toEqual({ deploy:"needs_approval", approve:false });
    expect(deploymentAccessFor("admin", prod, catalog)).toEqual({ deploy:"needs_approval", approve:true });
    expect(deploymentAccessFor("editor", stage, catalog)).toEqual({ deploy:"allowed", approve:false });
    expect(deploymentAccessFor("admin", prod, [])).toEqual({ deploy:"refused", approve:false });
    expect(previewWorkspacePermissions("admin", undefined, catalog)).toEqual([]);
  });

  it("never says a production admin can approve a specific request without separation review", () => {
    expect(previewWorkspacePermissions("admin", prod, catalog).find(a => a.actionId === "deploy.approve")?.reason)
      .toContain("requester separation");
  });
});
