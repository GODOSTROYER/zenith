/**
 * Optional server-side product profile. A cloud allowlist is a restriction,
 * never an authority: AWS still needs the normal identity, workspace role,
 * connection, review and dispatch checks. This switch never starts a provider.
 */
export function awsPrivateBetaEnabled(env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  const profile = env.ZENITH_BETA_PROFILE?.trim();
  if (!profile || profile === "off") return false;
  if (profile === "aws-private") return true;
  throw new Error("Invalid ZENITH_BETA_PROFILE. Use aws-private or off.");
}

/** Display and server actions use the same allowlist; no configuration or I/O. */
export function isAwsBetaTarget(provider: string): boolean {
  return provider === "aws" || provider === "sandbox" || provider === "localstack";
}

/** Gate only new operations; reads of existing connections are not filtered. */
export function providerOperationBlock(provider: string): string | undefined {
  if (!awsPrivateBetaEnabled() || isAwsBetaTarget(provider)) return;
  return "Only AWS is available as a cloud provider in the private beta. Sandbox and LocalStack are local rehearsals.";
}

type Env = Readonly<Record<string, string | undefined>>;

const PROFILE_HOLD = "AWS apply is not enabled for this private beta. The reviewed plan is available, but a shared, transactional deployment reservation and staging verification are required before any cloud dispatch.";
const OPERATOR_HOLD = "Cloud changes are on hold on this installation, so nothing was started. Removing resources still works. Ask the operator to turn cloud dispatch back on.";
const UNRESERVED = "This deployment has no durable reservation, so it was not started. Review the change in Zenith and confirm the reviewed plan.";

/**
 * The cloud-dispatch switch, `ZENITH_CLOUD_DISPATCH` = `on` | `off`. Returns why
 * cloud writes are held, or undefined. Under `aws-private` anything but an
 * explicit `on` holds; without the profile only `off` does. It decides nothing
 * else: sign-in, invitations and the provider allowlist never read it.
 */
export function cloudDispatchBlock(env: Env = process.env): string | undefined {
  const value = env.ZENITH_CLOUD_DISPATCH?.trim();
  if (value && value !== "on" && value !== "off") throw new Error("Invalid ZENITH_CLOUD_DISPATCH. Use on or off.");
  const profile = awsPrivateBetaEnabled(env);
  if (value === "on" || (!value && !profile)) return;
  return profile ? PROFILE_HOLD : OPERATOR_HOLD;
}

/**
 * The durable product reservation one reviewed deployment holds. The caller that
 * passes it must have read it back from the product store; the start then refuses
 * it unless every id is the one being started.
 */
export interface DeploymentReservation {
  readonly workspaceId: string;
  readonly projectId: string;
  readonly environmentId: string;
  readonly deploymentId: string;
  readonly revisionId: string;
}

export interface CloudStart {
  kind: "deploy" | "destroy" | "dayTwo" | "remediation" | "teardownReview" | "mixedParent";
  /** Day-two only: the capability the workflow would run. */
  capability?: string;
  /** True only after a `DeploymentReservation` was matched to this exact start. */
  reserved?: boolean;
}

/** Day-two capabilities that write to no cloud: machine health reads, and handing an adopted object back. */
export const HOLD_EXEMPT_DAY_TWO: ReadonlySet<string> = new Set([
  "machine.inspect", "service.status", "container.inspect", "system.metrics", "process.list", "resource.release",
]);

export type CloudStartRefusal = { reason: "held" | "unreserved"; message: string };

/**
 * May this workflow start? Teardown, its read-only review and the exempt day-two
 * capabilities always may, whatever the switch says, so a hold never traps running
 * resources. Under `aws-private` the switch alone never admits a deployment: it also
 * needs its reservation. A mixed parent has none, so it stays refused there.
 */
export function cloudStartBlock(start: CloudStart, env: Env = process.env): CloudStartRefusal | undefined {
  if (start.kind === "destroy" || start.kind === "teardownReview") return;
  if (start.kind === "dayTwo" && start.capability !== undefined && HOLD_EXEMPT_DAY_TWO.has(start.capability)) return;
  const held = cloudDispatchBlock(env);
  if (held) return { reason: "held", message: held };
  if ((start.kind === "deploy" || start.kind === "mixedParent") && !start.reserved && awsPrivateBetaEnabled(env)) return { reason: "unreserved", message: UNRESERVED };
}

/** Refused before the start was recorded or sent. Nothing ran, so it is never an unconfirmed start. */
export class CloudDispatchHeldError extends Error {
  readonly code = "cloud_dispatch_held";
  readonly reason: CloudStartRefusal["reason"];
  constructor(refusal: CloudStartRefusal) { super(refusal.message); this.name = "CloudDispatchHeldError"; this.reason = refusal.reason; }
}
