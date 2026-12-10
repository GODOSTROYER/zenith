import { GetCallerIdentityCommand, STSClient } from "@aws-sdk/client-sts";
import { ScopeError } from "../../../scripts/release/scope";

type Credentials = Awaited<ReturnType<STSClient["config"]["credentials"]>>;
export type AwsIdentityResolver = (region: string) => Promise<{ accountId?: string; credentials: Credentials }>;

/** Recheck the scope inside the SDK retry loop, immediately before each transport attempt. */
export function guardAwsAttempt(checkScope: () => void) {
  return <Input, Output>(next: (args: Input) => Output) => (args: Input): Output => {
    checkScope();
    return next(args);
  };
}

async function resolveAwsIdentity(region: string, checkScope?: () => void): ReturnType<AwsIdentityResolver> {
  const defaults = new STSClient({ region, ignoreConfiguredEndpointUrls: true });
  try {
    const credentials = await defaults.config.credentials();
    // STS and every EC2 reader receive this exact identity, even if a profile or
    // the ambient credential provider changes between calls.
    const sts = new STSClient({ region, credentials, maxAttempts: 3, ignoreConfiguredEndpointUrls: true });
    try {
      if (checkScope) sts.middlewareStack.addRelativeTo(guardAwsAttempt(checkScope), { name: "checkComputeIdentityScope", relation: "after", toMiddleware: "retryMiddleware" });
      const result = await sts.send(new GetCallerIdentityCommand({}), { abortSignal: AbortSignal.timeout(60_000) });
      return { credentials, accountId: result.Account };
    } finally { sts.destroy(); }
  } finally { defaults.destroy(); }
}

export async function verifiedAwsCredentials(region: string, expectedAccountId: string, resolver?: AwsIdentityResolver, checkScope?: () => void): Promise<Credentials> {
  let identity: Awaited<ReturnType<AwsIdentityResolver>>;
  try { identity = resolver ? await resolver(region) : await resolveAwsIdentity(region, checkScope); }
  catch { throw new ScopeError("sandbox_unconfirmed", "Could not verify the AWS identity with STS before authenticated compute collection."); }
  if (!/^\d{12}$/.test(expectedAccountId) || identity.accountId !== expectedAccountId) {
    throw new ScopeError("sandbox_unconfirmed", "The AWS credential account must match the approved compute-catalog sandbox.");
  }
  return identity.credentials;
}
