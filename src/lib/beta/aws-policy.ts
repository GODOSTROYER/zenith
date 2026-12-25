/**
 * Which AWS accounts and region the private beta may deploy to. Operator configuration only: never read any of it from a
 * request, a project or a connection. `validateAwsBetaTarget` parses the result, so a missing or malformed region or
 * control account refuses every release instead of falling back to a default. The managed account and target are optional,
 * both or neither: a blank value counts as unset, and setting only one refuses every release.
 */
export function awsBetaTargetPolicy(env: Readonly<Record<string, string | undefined>> = process.env) {
  return {
    region: env.ZENITH_BETA_AWS_REGION?.trim(),
    controlPlaneAccountId: env.ZENITH_BETA_AWS_CONTROL_ACCOUNT_ID?.trim(),
    managedWorkloadAccountId: env.ZENITH_BETA_AWS_MANAGED_ACCOUNT_ID?.trim() || undefined,
    managedTargetId: env.ZENITH_BETA_AWS_MANAGED_TARGET_ID?.trim() || undefined,
  };
}
