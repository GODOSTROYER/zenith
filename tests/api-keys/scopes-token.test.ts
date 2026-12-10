import { describe, expect, it } from "vitest";
import { effectiveScopes, integrationScopesFor, normalizeRequestedScopes, scopesAllowedFor } from "@/lib/api-keys/scopes";
import { hashApiKey, isApiKeyAuthorization, isApiKeyId, mintApiKey, parseApiKeyAuthorization, sameHash } from "@/lib/api-keys/token";

describe("api key scopes", () => {
  it("caps stored scopes by the owner's current role", () => {
    const all = ["read", "write", "deploy"];
    expect(effectiveScopes(all, "admin")).toEqual(["read", "write", "deploy"]);
    expect(effectiveScopes(all, "editor")).toEqual(["read", "write", "deploy"]);
    expect(effectiveScopes(all, "viewer")).toEqual(["read"]);
    expect(effectiveScopes(all, "none")).toEqual([]);
  });
  it("never grants more than was stored, and no read means nothing", () => {
    expect(effectiveScopes(["read"], "admin")).toEqual(["read"]);
    expect(effectiveScopes(["deploy"], "admin")).toEqual([]);
    expect(effectiveScopes(["read", "bogus"], "admin")).toEqual(["read"]);
  });
  it("maps onto the broker's integration scopes; write stops at planning", () => {
    expect(integrationScopesFor(["read"])).toEqual(["read", "logs"]);
    expect(integrationScopesFor(["read", "write"])).toEqual(["read", "logs", "plan"]);
    expect(integrationScopesFor(["read", "write", "deploy"])).toEqual(["read", "logs", "plan", "write", "publish"]);
    expect(integrationScopesFor(["read", "write"])).not.toContain("write");
  });
  it("role ceilings for creation and normalized requests", () => {
    expect(scopesAllowedFor("viewer")).toEqual(["read"]);
    expect(scopesAllowedFor("editor")).toEqual(["read", "write", "deploy"]);
    expect(scopesAllowedFor("none")).toEqual([]);
    expect(normalizeRequestedScopes(["deploy", "deploy"])).toEqual(["read", "deploy"]);
  });
});

describe("api key tokens", () => {
  it("mints an id/prefix plus a 256-bit secret and stores only sha256", () => {
    const a = mintApiKey();
    const b = mintApiKey();
    expect(a.id).toMatch(/^zk_[A-Z2-7]{16}$/);
    expect(a.token.startsWith(`${a.id}_`)).toBe(true);
    expect(a.token).toHaveLength(19 + 1 + 43);
    expect(a.secretHash).toBe(hashApiKey(a.token));
    expect(a.secretHash).toMatch(/^[0-9a-f]{64}$/);
    expect(a.secretHash).not.toContain(a.token.slice(20));
    expect(a.id).not.toBe(b.id);
    expect(a.token).not.toBe(b.token);
  });
  it("parses only well-formed bearers and tells zk_ from za_", () => {
    const { id, token } = mintApiKey();
    expect(parseApiKeyAuthorization(`Bearer ${token}`)).toEqual({ id, token });
    expect(parseApiKeyAuthorization(`Bearer ${token}x`)).toBeUndefined();
    expect(parseApiKeyAuthorization(`Bearer ${id}`)).toBeUndefined();
    expect(parseApiKeyAuthorization(`bearer ${token}`)).toBeUndefined();
    expect(isApiKeyAuthorization(`Bearer ${token}`)).toBe(true);
    expect(isApiKeyAuthorization(`Bearer za_${"a".repeat(43)}`)).toBe(false);
    expect(isApiKeyId(id)).toBe(true);
    expect(isApiKeyId("cred-1")).toBe(false);
  });
  it("compares hashes in constant time and rejects malformed digests", () => {
    const h = hashApiKey("x");
    expect(sameHash(h, h)).toBe(true);
    expect(sameHash(h, hashApiKey("y"))).toBe(false);
    expect(sameHash(h, "abc")).toBe(false);
  });
});
