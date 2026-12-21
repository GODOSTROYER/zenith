/**
 * The agent kill switch, as one predicate every bearer surface shares.
 *
 * `ZENITH_AGENT_CONTROL=1` is the opt-in for everything an agent credential
 * (`za_…`) can do. MCP refuses with `control_disabled` (control/capabilities.ts)
 * and the link endpoints with `link_unavailable` (link/protocol.ts); before this
 * module the platform REST API verified a `za_` bearer without ever asking, so
 * unsetting the flag left every issued credential working over REST (audit
 * auth.md §3 H3). The check lives here rather than inside
 * `requireCredentialAuthority()` because that function is also how a signed-in
 * person LISTS and REVOKES their credentials (control/browser.ts,
 * oauth/revoke-default.ts), and withdrawing credentials must keep working
 * precisely when the switch is off.
 *
 * Read live from `process.env` on every call, like `requireLinkSecrets`, so a
 * redeploy with the variable unset takes effect on the next request and tests
 * can flip it with `vi.stubEnv`.
 */
import { BrokerError } from "@/lib/capabilities/errors";

/** Same wording as MCP's `control_disabled` reason, so an operator sees one fix everywhere. */
export const AGENT_CONTROL_DISABLED_MESSAGE =
  "Agent control is not enabled on this deployment, so agent credentials (za_...) are refused. " +
  "Fix: set ZENITH_AGENT_CONTROL=1 on the deployment (production and preview) and redeploy.";

export function agentControlEnabled(): boolean {
  return process.env.ZENITH_AGENT_CONTROL === "1";
}

/**
 * Refuse a `za_` bearer when the switch is off: `401 unauthenticated`, because
 * from the caller's side the credential does not authenticate here — the same
 * status a revoked credential gets — and the message names the variable.
 */
export function requireAgentControlForBearer(): void {
  if (!agentControlEnabled()) {
    throw new BrokerError("unauthenticated", AGENT_CONTROL_DISABLED_MESSAGE, "Ask the operator to set ZENITH_AGENT_CONTROL=1, or sign in in the browser.", {
      reason: "control_disabled",
    });
  }
}
