/** Deployment snapshot (steps, outputs, status). */
import {withPublicRequestedPlacement} from "@/lib/view/recorded-deployment-target";
import { requireWorkspace, route, scopedDeployment } from "@/lib/server/context";

export const dynamic = "force-dynamic";

export const GET = route<{ id: string }>({storedRecordReadOnly:true},async (_req, { id }) => {
  // Scoped by the owning project's workspace: an id alone is not a read grant.
  const d=scopedDeployment(id),workspaceId=requireWorkspace().id;
  return { deployment:withPublicRequestedPlacement(d,workspaceId),
    scope:{workspaceId,projectId:d.projectId,environmentId:d.environmentId,deploymentId:d.id} };
});
