/**
 * Proof that a customer role refuses everyone except one Zenith connection.
 *
 * Assuming a role shows only that Zenith may use it. Isolation between Zenith customers rests on the role ALSO refusing
 * a request that carries another connection's identity, so verification sends decoy requests that must be refused:
 *
 *  - AssumeRole: a random external id of the same shape Zenith generates, and no external id at all;
 *  - OIDC: a validly signed token for a connection that does not exist in the same workspace.
 *
 * Each decoy is sent with and without session tags. A trust policy may put its only condition on `sts:TagSession`, which
 * a request without tags never reaches, or on a tag, which a request with tags satisfies; either alone would look exclusive.
 *
 * Decoys run only after the genuine request succeeded with the same role, session name and duration, so a refusal is
 * about the identity. Only an access-denied answer is a refusal. Throttling, network trouble, an expired token or any
 * other error proves nothing and leaves the result inconclusive.
 *
 * Every decoy carries a deny-all session policy, so a session obtained by mistake can do nothing. The response is not
 * read, stored, logged or returned: the caller learns only that a request was accepted.
 */
import { randomBytes } from "node:crypto";
import { AssumeRoleCommand, AssumeRoleWithWebIdentityCommand, type STSClient, type Tag } from "@aws-sdk/client-sts";
import { id } from "@/lib/domain/hash";
import type { AwsConnectionConfig } from "@/lib/credentials/types";

/** Raise when the check gets stricter: results of an older version stop counting and connections verify again. */
export const AWS_TRUST_CHECK_VERSION = 1;

/** With this policy an assumed session has no permissions, whatever the role allows. */
export const DENY_ALL_SESSION_POLICY = JSON.stringify({ Version: "2012-10-17", Statement: [{ Effect: "Deny", Action: "*", Resource: "*" }] });

/** STS's own names for "the trust policy does not allow this". */
const REFUSALS = new Set(["AccessDenied", "AccessDeniedException"]);

export type DecoyKind = "wrong_external_id" | "no_external_id" | "other_connection_token";
export type TrustRefusal =
  | { outcome: "refused" }
  | { outcome: "accepted"; decoy: DecoyKind }
  | { outcome: "inconclusive"; decoy: DecoyKind; cause: unknown };

export interface TrustRefusalInput {
  sts: STSClient;
  config: AwsConnectionConfig;
  roleArn: string;
  sessionName: string;
  durationSec: number;
  /** tags the genuine request carries */
  tags: Tag[];
  /** mint a token for `connectionId`; OIDC mode only */
  mintToken: (connectionId: string, tagged: boolean) => Promise<string>;
}

/** Same shape as the ids Zenith issues, so a pattern such as `zenith-*` in the customer's condition is caught. */
export const decoyExternalId = (): string => `zenith-${randomBytes(16).toString("hex")}`;

async function probe(kind: DecoyKind, send: () => Promise<unknown>): Promise<TrustRefusal> {
  try {
    await send(); // the session, if any, is dropped here unread
    return { outcome: "accepted", decoy: kind };
  } catch (cause) {
    return cause instanceof Error && REFUSALS.has(cause.name) ? { outcome: "refused" } : { outcome: "inconclusive", decoy: kind, cause };
  }
}

/** Send every decoy. One acceptance outweighs everything; otherwise one inconclusive answer does. */
export async function proveTrustRefusal(input: TrustRefusalInput): Promise<TrustRefusal> {
  const { sts, config, roleArn } = input;
  const base = { RoleArn: roleArn, RoleSessionName: input.sessionName, DurationSeconds: input.durationSec, Policy: DENY_ALL_SESSION_POLICY };
  const results = await Promise.all([true, false].flatMap((tagged) => {
    if (config.mode === "oidc_web_identity") {
      return [probe("other_connection_token", async () =>
        sts.send(new AssumeRoleWithWebIdentityCommand({ ...base, WebIdentityToken: await input.mintToken(id(), tagged) })))];
    }
    const tags = tagged ? { Tags: input.tags } : {};
    return [
      probe("wrong_external_id", () => sts.send(new AssumeRoleCommand({ ...base, ...tags, ExternalId: decoyExternalId() }))),
      probe("no_external_id", () => sts.send(new AssumeRoleCommand({ ...base, ...tags }))),
    ];
  }));
  return results.find((r) => r.outcome === "accepted") ?? results.find((r) => r.outcome === "inconclusive") ?? { outcome: "refused" };
}

/** What the customer must change. Names the condition and the bootstrap parameter that sets it; never the external id itself. */
export function trustFixMessage(role: string, decoy: DecoyKind, oidc?: { issuerHost?: string; subject: string }): string {
  if (decoy === "other_connection_token") {
    return `The ${role} role also accepts Zenith tokens issued for other connections. In its trust policy, set StringEquals "${oidc?.issuerHost ?? "<issuer host>"}:sub" to exactly "${oidc?.subject ?? "<subject>"}", with no wildcard, on both the assume and the tag-session statement (bootstrap parameter ZenithOidcSubject). Then verify again.`;
  }
  const saw = decoy === "no_external_id" ? "a request with no external ID" : "a request with a different external ID";
  return `The ${role} role also accepts ${saw}. In its trust policy, add StringEquals "sts:ExternalId" with this connection's exact external ID to every statement that allows sts:AssumeRole (bootstrap parameter ExternalId). Then verify again.`;
}
