import type {WorkspaceRole} from "@/lib/domain/roles";
import type {WorkspaceCloudInventory} from "./cloud-account-inventory";

/** Saved-record counts. Not a cloud health check, entitlement or deployment target. */
export interface CloudAccountOverview {
  projectId: string;
  workspaceId: string;
  principalId: string;
  role: WorkspaceRole | null;
  observedAt: string;
  inventory: WorkspaceCloudInventory;
}
