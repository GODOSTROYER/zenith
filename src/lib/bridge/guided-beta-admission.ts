/** The guided AWS profile ships closed to new cloud writes; cancellation, teardown and readback are separate. */
import { awsPrivateBetaEnabled, cloudDispatchBlock, cloudStartBlock, providerOperationBlock, type DeploymentReservation } from "@/lib/beta/profile";
import { isPostgres, q } from "@/lib/db/store";
import type { Environment } from "@/lib/domain/types";
import { isServerless } from "@/lib/serverless";

/** A previously prepared real workflow never becomes a local rehearsal if the target is subsequently rebound. */
export const privateWorkflowBlock = (reservation?: DeploymentReservation): string | undefined =>
  cloudStartBlock({ kind: "deploy", reserved: !!reservation })?.message;

/** `reservation` is the only way an AWS deployment passes under the profile; it must name this environment. */
export function privateDeployBlock(env?: Environment, reservation?: DeploymentReservation): string | undefined {
  const conn = env && q.connection(env.connectionId);
  if (!awsPrivateBetaEnabled()) {
    // Off-profile the switch holds real clouds only; local rehearsals write to none.
    return conn && conn.provider !== "sandbox" && conn.provider !== "localstack" ? cloudDispatchBlock() : undefined;
  }
  if (!conn) return "Connect an environment before reviewing a deployment.";
  const blocked = providerOperationBlock(conn.provider);
  if (blocked) return blocked;
  if (conn.provider === "aws")
    return cloudStartBlock({ kind: "deploy", reserved: reservation?.environmentId === env.id && reservation.projectId === env.projectId })?.message;
  if (isPostgres() || isServerless())
    return "Guided rehearsal requires the single-writer local store until shared deployment reservations are available. Nothing was deployed.";
}
