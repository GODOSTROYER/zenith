/**
 * Sign-in, agent-credential consent, invitations and account pages must not be
 * frameable: a framed /agent/link "Approve" is a one-click credential grant.
 */
import { describe, expect, it } from "vitest";
import nextConfig from "../../next.config";

describe("anti-framing headers", () => {
  it("deny framing on every page that grants or changes access", async () => {
    const rules = await nextConfig.headers!();
    const sources = rules.map((r) => r.source);
    for (const page of ["/login", "/signup", "/agent/link", "/invite", "/account/:path*", "/admin/:path*", "/integrations", "/workspace"]) {
      expect(sources, page).toContain(page);
    }
    for (const rule of rules) {
      const h = Object.fromEntries(rule.headers.map((x) => [x.key.toLowerCase(), x.value]));
      expect(h["x-frame-options"]).toBe("DENY");
      expect(h["content-security-policy"]).toContain("frame-ancestors 'none'");
    }
  });

  it("leaves other paths (hosted customer apps share this server) alone", async () => {
    const rules = await nextConfig.headers!();
    expect(rules.some((r) => r.source === "/:path*" || r.source === "/(.*)")).toBe(false);
  });
});
