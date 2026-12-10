/**
 * Sign-in, agent-credential consent, invitations and account pages must not be
 * frameable: a framed /agent/link "Approve" is a one-click credential grant.
 */
import { describe, expect, it } from "vitest";
import nextConfig from "../../next.config";
import { GATEWAY_SECURITY_HEADERS } from "@/lib/hosted/gateway/guard";

describe("anti-framing headers", () => {
  it("deny framing on every page that grants or changes access", async () => {
    const rules = await nextConfig.headers!();
    const sources = rules.map((r) => r.source);
    for (const page of ["/login", "/signup", "/agent/link", "/invite", "/account/:path*", "/admin/:path*", "/integrations", "/workspace"]) {
      expect(sources, page).toContain(page);
    }
    for (const rule of rules.filter((r) => r.source !== "/:path*")) {
      const h = Object.fromEntries(rule.headers.map((x) => [x.key.toLowerCase(), x.value]));
      expect(h["x-frame-options"]).toBe("DENY");
      expect(h["content-security-policy"]).toContain("frame-ancestors 'none'");
    }
  });

  it("puts nothing on every path that a hosted customer app's gateway response would disagree with", async () => {
    // Hosted apps share this server. The only catch-all rule is the baseline,
    // whose values are byte-identical to the gateway's own; the stricter
    // frame-ancestors CSP and referrer policy stay scoped to the pages above.
    const rules = await nextConfig.headers!();
    const catchAll = rules.filter((r) => r.source === "/:path*" || r.source === "/(.*)");
    expect(catchAll).toHaveLength(1);
    for (const { key, value } of catchAll[0].headers) {
      expect(GATEWAY_SECURITY_HEADERS[key.toLowerCase()], key).toBe(value);
    }
  });
});
