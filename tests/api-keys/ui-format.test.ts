import { describe, expect, it } from "vitest";
import {
  cappedScopes,
  curlExample,
  expiryDays,
  expiryLabel,
  ownerLabel,
  scopeDisabledReason,
  sortKeys,
  statusLabel,
  statusTone,
  toggleScope,
  validateName,
} from "@/app/(product)/account/api-keys-format";

const fmt = (iso: string) => `D(${iso.slice(0, 10)})`;
const NOW = Date.parse("2026-06-01T00:00:00Z");

describe("api key presentation helpers", () => {
  it("maps statuses to human labels and tones", () => {
    expect(statusLabel("active")).toBe("Active");
    expect(statusLabel("expired")).toBe("Expired");
    expect(statusLabel("revoked")).toBe("Revoked");
    expect(statusTone("active")).toBe("ok");
    expect(statusTone("revoked")).toBe("neutral");
  });

  it("keeps read and treats scopes as cumulative", () => {
    expect(toggleScope(["read"], "deploy", true)).toEqual(["read", "write", "deploy"]);
    expect(toggleScope(["read", "write", "deploy"], "write", false)).toEqual(["read"]);
    expect(toggleScope(["read", "write", "deploy"], "deploy", false)).toEqual(["read", "write"]);
    expect(toggleScope([], "read", false)).toEqual(["read"]);
  });

  it("explains scopes the role does not allow", () => {
    expect(scopeDisabledReason("write", ["read", "write"], "editor")).toBeUndefined();
    expect(scopeDisabledReason("deploy", ["read", "write"], "editor")).toContain("Editor");
    expect(scopeDisabledReason("read", ["read"], "viewer")).toBeTruthy();
  });

  it("lists scopes capped by the owner's current role", () => {
    expect(cappedScopes({ scopes: ["deploy", "read", "write"], effectiveScopes: ["read"] })).toEqual([
      "write",
      "deploy",
    ]);
    expect(cappedScopes({ scopes: ["read"], effectiveScopes: ["read"] })).toEqual([]);
    expect(cappedScopes({ scopes: ["read", "deploy"], effectiveScopes: [], status: "revoked" })).toEqual([]);
    expect(cappedScopes({ scopes: ["read", "deploy"], effectiveScopes: ["read"], status: "active" })).toEqual(["deploy"]);
  });

  it("maps the expiry choice to expiresInDays", () => {
    expect(expiryDays("never")).toBeNull();
    expect(expiryDays("30")).toBe(30);
    expect(expiryDays("nonsense")).toBe(90);
  });

  it("labels expiry relative to now", () => {
    expect(expiryLabel({ expiresAt: null, status: "active" }, NOW, fmt)).toBe("Never");
    expect(expiryLabel({ expiresAt: "2026-06-08T00:00:00Z", status: "active" }, NOW, fmt)).toBe("In 7 days");
    expect(expiryLabel({ expiresAt: "2026-06-01T12:00:00Z", status: "active" }, NOW, fmt)).toBe("Within a day");
    expect(expiryLabel({ expiresAt: "2027-06-01T00:00:00Z", status: "active" }, NOW, fmt)).toBe("D(2027-06-01)");
    expect(expiryLabel({ expiresAt: "2026-05-01T00:00:00Z", status: "expired" }, NOW, fmt)).toBe(
      "Expired D(2026-05-01)"
    );
  });

  it("validates names", () => {
    expect(validateName("  ci  ")).toEqual({ name: "ci" });
    expect(validateName("   ").error).toBeTruthy();
    expect(validateName("x".repeat(65)).error).toBeTruthy();
    expect(validateName("x".repeat(64)).error).toBeUndefined();
  });

  it("names owners and orders keys active-first, newest-first", () => {
    expect(ownerLabel({ ownerName: "Ada", ownerEmail: "a@x.test" })).toBe("Ada");
    expect(ownerLabel({ ownerEmail: "a@x.test" })).toBe("a@x.test");
    expect(ownerLabel({})).toBe("Unknown member");
    const keys = [
      { id: "a", status: "revoked" as const, createdAt: "2026-05-03T00:00:00Z" },
      { id: "b", status: "active" as const, createdAt: "2026-05-01T00:00:00Z" },
      { id: "c", status: "active" as const, createdAt: "2026-05-02T00:00:00Z" },
    ];
    expect(sortKeys(keys).map((k) => k.id)).toEqual(["c", "b", "a"]);
  });

  it("builds a curl sample against the origin", () => {
    expect(curlExample("https://z.test/", "zk_A_B")).toBe(
      'curl -H "Authorization: Bearer zk_A_B" https://z.test/api/platform/v1/operations'
    );
  });
});
