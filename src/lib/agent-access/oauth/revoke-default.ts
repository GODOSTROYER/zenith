/** Production wiring for the RFC 7009 endpoint: the live credential authority,
 * the grant journal, the plugin store and the same OAuth verification the MCP
 * endpoints use. Nothing is opened until a request arrives. */
import { requireCredentialAuthority } from "@/lib/agent-access/authority";
import { checkRequestOrigin } from "../control/boundary";
import { oauthConfig, verifyOAuth } from "../control/oauth";
import { control } from "../control/runtime";
import { boundedLinkBody, hashToken } from "../link/protocol";
import { revokeRule, throttleLink } from "../link/throttle";
import { resourceFor } from "../v3/auth";
import type { RevokeDeps } from "./revoke";

export function defaultRevokeDeps(): RevokeDeps {
  return {
    checkOrigin: checkRequestOrigin,
    limit: async (request) => throttleLink(request, revokeRule(await revokedTokenHash(request))),
    authority: async () => {
      const authority = await requireCredentialAuthority();
      return { verify: (header) => authority.verify(header), revokeCredential: (subject, workspaceId, id) => authority.revokeCredential(subject, workspaceId, id) };
    },
    plugins: {
      revokeByToken: async (token) => {
        const { defaultPluginDeps } = await import("@/lib/plugins/runtime");
        const { revokePluginTokenByPossession } = await import("@/lib/plugins/service");
        return revokePluginTokenByPossession(await defaultPluginDeps(), token);
      },
    },
    oauth: {
      config: (origin) => oauthConfig(process.env, origin),
      verify: verifyOAuth,
      revokeGrant: async (identity, workspaceId) => {
        const journal = (await control()).journal;
        const grant = await journal.getGrant(identity.subject, identity.clientId, workspaceId);
        if (!grant || grant.oauthIssuer !== identity.issuer) return false;
        if (grant.revoked) return true;
        await journal.setGrant({ ...grant, revoked: true });
        return true;
      },
    },
    resources: (origin) => [resourceFor(origin), `${origin}/api/agent/v2/mcp`],
  };
}

/**
 * The sha256 of the token a revoke request names, read from a clone of the
 * form body so `revokeToken` still reads the original.
 *
 * The limiter runs before the body is parsed, but a per-token bucket is the one
 * key a stranger cannot spend — naming the token takes possession of it — so it
 * is worth the peek. Same 20,000-byte bound `revoke.ts` applies; anything that
 * will not parse simply has no token bucket and is refused by `revokeToken`
 * itself a moment later.
 */
async function revokedTokenHash(request: Request): Promise<string | undefined> {
  try {
    const declared = Number(request.headers.get("content-length") ?? "0");
    if (Number.isFinite(declared) && declared > 20_000) return undefined;
    const bytes = await boundedLinkBody(request.clone(), 20_000);
    const token = new URLSearchParams(new TextDecoder().decode(bytes)).get("token")?.trim();
    return token && token.length <= 16_384 ? hashToken(token) : undefined;
  } catch {
    return undefined;
  }
}
