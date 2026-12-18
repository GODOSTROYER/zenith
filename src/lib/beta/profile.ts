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
