import { describe, expect, it, vi } from "vitest";
import { parseGatewayAllowlist, probeClaim, probeLimiter } from "@/lib/managed-serving/public-probe";

const now = new Date("2026-06-10T00:00:00Z");
// Injected-only egress fixtures. The real DNS and HTTPS functions are not called.
const gatewayAddresses = ["93.184.216.34"];
const claim = { id: "claim-a", environmentId: "env-a", status: "verified", hostname: "shop.example.com",
  verifiedAt: "2026-06-09T23:57:00Z", expiresAt: "2026-07-09T00:00:00Z", lastOutcome: "verified" };
const base = { claim, workspaceEnvironmentId: "env-a", baseDomain: "zenith.example.com", gatewayAddresses, now, signal: new AbortController().signal };
const transport = (answers?: string[]) => ({ resolve: vi.fn(async () => answers ?? gatewayAddresses), head: vi.fn(async () => 301) });

describe("managed public HTTPS observation", () => {
  it("never calls DNS or HTTPS without fresh verified proof in the environment", async () => {
    for (const [input, state] of [
      [{ ...base, workspaceEnvironmentId: "another-env" }, "not_verified"],
      [{ ...base, claim: { ...claim, verifiedAt: "2026-06-08T00:00:00Z" } }, "not_verified"],
      [{ ...base, claim: { ...claim, lastOutcome: "mismatch" } }, "not_verified"],
      [{ ...base, claim: { ...claim, expiresAt: "2026-06-09T00:00:00Z" } }, "not_verified"],
      [{ ...base, gatewayAddresses: [] }, "not_configured"],
    ] as const) {
      const ports = transport();
      expect((await probeClaim(input, ports)).state).toBe(state);
      expect(ports.resolve).not.toHaveBeenCalled();
      expect(ports.head).not.toHaveBeenCalled();
    }
  });
  it("rejects empty, nonpublic or non-approved resolution without a socket", async () => {
    for (const answers of [[], ["10.0.0.8"], ["93.184.216.34","93.184.216.35"]]) {
      const ports = transport(answers);
      expect((await probeClaim(base,ports)).state).toBe(answers.length ? "dns_mismatch" : "dns_unavailable");
      expect(ports.head).not.toHaveBeenCalled();
    }
    expect(parseGatewayAllowlist("10.0.0.8, 93.184.216.34")).toEqual([]);
    expect(parseGatewayAllowlist("93.184.216.34,93.184.216.34")).toEqual(gatewayAddresses);
  });
  it("pins one address, forwards only a status and stops after a redirect answer", async () => {
    const ports = transport();
    expect(await probeClaim(base, ports)).toEqual({ domainId:"claim-a", environmentId:"env-a", checkedAt:now.toISOString(), state:"answered", httpStatus:301 });
    expect(ports.head).toHaveBeenCalledOnce();
    expect(ports.head).toHaveBeenCalledWith({ hostname:claim.hostname, address:gatewayAddresses[0], signal:base.signal });
  });
  it("dampens repeated requests for the same workspace", async () => {
    let clock=0;const run=probeLimiter(()=>clock);
    await expect(run("ws-a",async()=>1)).resolves.toBe(1);
    await expect(run("ws-a",async()=>2)).resolves.toBeUndefined();
    await expect(run("ws-b",async()=>3)).resolves.toBe(3);
    clock=15_001;
    await expect(run("ws-a",async()=>4)).resolves.toBe(4);
  });
});
