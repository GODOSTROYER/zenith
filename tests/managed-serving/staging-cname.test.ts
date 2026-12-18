import { describe, expect, it } from "vitest";
import type { DomainView } from "@/lib/managed-serving/domain-service";
import { stagingCnameRecord } from "@/lib/managed-serving/staging-cname";

const scope = { workspaceId: "ws", environmentId: "stage", environmentClass: "staging", provider: "zenith" } as const;
const config = { workspaceId: "ws", environmentId: "stage", hostname: "app.branch.example.co.uk", zone: "example.co.uk", target: "gateway.zenith.test" };
const verified = { id: "domain1", environmentId: "stage", hostname: config.hostname, status: "verified", state: "serving", lastOutcome: "verified" } as const;
type Claim = Pick<DomainView, "id" | "environmentId" | "hostname" | "status" | "state" | "lastOutcome">;
const record = (value: unknown, claims: Claim[] = [verified]) => stagingCnameRecord(scope, claims, JSON.stringify(value));

describe("one staging CNAME pilot", () => {
  it("uses the explicit zone boundary and ignores unrelated verified claims", () => {
    expect(record(config, [{ ...verified, id: "not-this", hostname: "unrelated.example.co.uk" }, verified])).toEqual({
      type: "CNAME", hostname: config.hostname, name: "app.branch", zone: "example.co.uk", target: config.target,
      domainId: "domain1", environmentId: "stage",
    });
  });

  it.each([
    { workspaceId: "other" }, { environmentId: "other" }, { zone: "wrong.example.co.uk" },
    { zone: config.hostname }, { target: config.hostname }, { target: "https://gateway.zenith.test" },
    { target: "127.0.0.1" }, { target: "127.1" }, { target: "*.zenith.test" }, { invented: true },
  ])("fails closed instead of fabricating a record for %j", (change) => {
    expect(record({ ...config, ...change })).toBeNull();
  });

  it.each<Partial<Claim>>([
    { status: "pending", state: "pending" }, { status: "revoked", state: "revoked" },
    { state: "in_grace" }, { lastOutcome: "uncertain" }, { environmentId: "another" },
  ])("requires the same matching, still-verified claim: %j", (change) => {
    expect(record(config, [{ ...verified, ...change }])).toBeNull();
  });

  it("is off by default and never projects to production or BYOC", () => {
    expect(stagingCnameRecord(scope, [verified], undefined)).toBeNull();
    expect(stagingCnameRecord(scope, [verified], "not JSON")).toBeNull();
    expect(stagingCnameRecord({ ...scope, environmentClass: "production" }, [verified], JSON.stringify(config))).toBeNull();
    expect(stagingCnameRecord({ ...scope, provider: "aws" }, [verified], JSON.stringify(config))).toBeNull();
  });
});
