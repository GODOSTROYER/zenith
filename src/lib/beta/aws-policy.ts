/**
 * Which AWS accounts and region the private beta may deploy to. Operator configuration only: never read any of it from a
 * request, a project or a connection. `validateAwsBetaTarget` parses the result, so a missing or malformed value refuses
 * every release instead of falling back to a default.
 */
export function awsBetaTargetPolicy(env: Readonly<Record<string, string | undefined>> = process.env) {
  return {
    region: env.ZENITH_BETA_AWS_REGION?.trim(),
    controlPlaneAccountId: env.ZENITH_BETA_AWS_CONTROL_ACCOUNT_ID?.trim(),
    managedWorkloadAccountId: env.ZENITH_BETA_AWS_MANAGED_ACCOUNT_ID?.trim(),
    managedTargetId: env.ZENITH_BETA_AWS_MANAGED_TARGET_ID?.trim(),
  };
}
