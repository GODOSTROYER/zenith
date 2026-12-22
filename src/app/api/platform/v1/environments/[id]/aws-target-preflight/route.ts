/** Admin-only workspace record read. Not an AWS call, policy grant or mutation. */
import { readAwsTargetPreflight } from "@/lib/beta/aws-target-preflight";
import { awsPrivateBetaEnabled } from "@/lib/beta/profile";
import { BrokerError, notFound } from "@/lib/capabilities/errors";
import { currentProductRoleResolver } from "@/lib/capabilities/current-product-roles";
import { platformDb, platformDbConfigFromEnv } from "@/lib/controlplane/db/open";
import { db } from "@/lib/db/store";
import { requireWorkspace } from "@/lib/server/workspace";
import { publicOwnershipId, savedAwsEnvironment } from "@/lib/view/platform-ownership-scope";
import { assertBrowserSession } from "../../../_lib/browser";
import { platformRoute } from "../../../_lib/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const GET = platformRoute<{ id: string }>(async (req, { id }) => {
  const caller = await assertBrowserSession(req, { mutation: false });
  if (!publicOwnershipId(id) || caller.principal.kind!=="user" || !publicOwnershipId(caller.principal.id)) throw notFound();
  const readSelection = async () => {
    if (!awsPrivateBetaEnabled() || requireWorkspace().id !== caller.workspaceId) throw notFound();
    const access = await currentProductRoleResolver().resolve(caller.principal,caller.workspaceId);
    if (access.role === "none") throw notFound();
    if (access.role !== "admin") throw new BrokerError("role_insufficient", "Only a workspace admin can read hosting ownership records.");
    const selected=savedAwsEnvironment(db(),caller.workspaceId,id);
    if(!selected)throw notFound();
    return selected;
  };
  const before=await readSelection();
  const observed=await readAwsTargetPreflight(before.request,async()=>platformDbConfigFromEnv().kind==="postgres"?platformDb():null);
  const end=await readSelection(); // discard observations after a recorded role, project or target change
  if(end.key!==before.key)throw new BrokerError("conflict","The saved selection changed. Read the current record again.");
  // Obtaining current membership can outlive the stored observation. Expiry is
  // exclusive: do not serialize a positive that has already elapsed at emission.
  const sentAt=Date.now();
  const report=observed.identity==="matched_records" && !(Date.parse(observed.validUntil)>sentAt)
    ? {identity:"unconfirmed" as const,ownership:observed.ownership,reason:"current_ownership_evidence_required",
        checkedAt:new Date(sentAt).toISOString(),validUntil:undefined}
    : observed;
  const {projectId,connectionId,generation,observationKey}=end.selection;
  return { body: { identity:report.identity, ownership:report.ownership, reason:report.reason, checkedAt:report.checkedAt,
    ...(report.validUntil ? {validUntil:report.validUntil}:{}),dispatchEnabled:false,principalId:caller.principal.id,
    scope:{workspaceId:caller.workspaceId,environmentId:id,projectId,generation,...(connectionId?{connectionId}:{}),observationKey} } };
});
