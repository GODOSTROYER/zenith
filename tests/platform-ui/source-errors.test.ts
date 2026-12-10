import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/client/api";
import { classifySourceError, sourceErrorKind } from "@/app/(product)/platform/source/source-errors";

const err = (status: number, code?: string, message = "x") => new ApiError(message, status, undefined, code);

describe("source error classifier", () => {
  it("maps every accepted code before the status", () => {
    const cases: [string, string][] = [
      ["repo_not_found", "not_found"], ["repository_not_found", "not_found"], ["not_found", "not_found"],
      ["mfa_required", "mfa_required"],
      ["rate_limited", "rate_limited"], ["github_rate_limited", "rate_limited"],
      ["repo_private", "private_repo"], ["private_repository", "private_repo"],
      ["repo_too_large", "too_large"], ["too_large", "too_large"],
      ["refused", "refused"], ["policy_denied", "refused"],
      ["github_unavailable", "unavailable"], ["policy_unavailable", "unavailable"], ["unavailable", "unavailable"],
      ["invalid_request", "invalid"], ["invalid", "invalid"],
      ["browser_session_required", "sign_in"], ["unauthenticated", "sign_in"],
    ];
    // A 503 status with a not_found code is still "not found": the code wins.
    for (const [code, kind] of cases) expect(sourceErrorKind(err(503, code)), code).toBe(kind);
  });

  it("falls back to the HTTP status", () => {
    expect(sourceErrorKind(err(404))).toBe("not_found");
    expect(sourceErrorKind(err(429))).toBe("rate_limited");
    expect(sourceErrorKind(err(413))).toBe("too_large");
    expect(sourceErrorKind(err(401))).toBe("sign_in");
    expect(sourceErrorKind(err(400))).toBe("invalid");
    expect(sourceErrorKind(err(403))).toBe("refused");
    for (const s of [502, 503, 504]) expect(sourceErrorKind(err(s))).toBe("unavailable");
    expect(sourceErrorKind(err(500))).toBe("unknown");
    expect(sourceErrorKind(err(418, "something_new"))).toBe("unknown");
  });

  it("detects MFA from a 403 or a policy_unavailable message", () => {
    expect(sourceErrorKind(err(403, undefined, "MFA is required for this action."))).toBe("mfa_required");
    expect(sourceErrorKind(err(403, undefined, "Verify multi-factor authentication first."))).toBe("mfa_required");
    expect(sourceErrorKind(err(503, "policy_unavailable", "MFA could not be verified."))).toBe("mfa_required");
    expect(sourceErrorKind(err(403, undefined, "Workspace access changed."))).toBe("refused");
  });

  it("treats an unreachable server as unavailable and unknown values as unknown", () => {
    expect(sourceErrorKind(new TypeError("Failed to fetch"))).toBe("unavailable");
    expect(sourceErrorKind(undefined)).toBe("unknown");
    expect(sourceErrorKind("boom")).toBe("unknown");
  });

  it("gives each kind a distinct message and never echoes the server text", () => {
    const kinds = ["repo_not_found", "mfa_required", "rate_limited", "repo_private", "repo_too_large", "refused", "github_unavailable", "invalid", "unauthenticated"];
    const messages = kinds.map((code) => classifySourceError(err(500, code, "SERVER-CANARY")).message);
    expect(new Set(messages).size).toBe(kinds.length);
    for (const m of messages) expect(m).not.toContain("SERVER-CANARY");
    expect(classifySourceError(err(404)).title).toBe("Repository not found");
    expect(classifySourceError(err(404), "apply").title).toBe("Project not found");
    expect(classifySourceError(err(413, "repo_too_large")).title).toBe("Repository too large to inspect");
    for (const m of messages) expect(m).not.toMatch(/could not be confirmed/);
  });

  it("accepts every code the GitHub routes emit (_lib/json.ts GITHUB_FAILURE_CODE + github_unavailable)", async () => {
    const { GITHUB_FAILURE_CODE } = await import("@/app/api/platform/v1/github/_lib/json");
    for (const code of [...Object.values(GITHUB_FAILURE_CODE), "github_unavailable"]) {
      expect(sourceErrorKind(err(500, code)), code).not.toBe("unknown");
    }
  });

  it("the client ApiError carries the body's error code", async () => {
    const original = globalThis.fetch;
    globalThis.fetch = (async () => new Response(JSON.stringify({ error: { code: "repo_not_found", message: "No such repository." } }), { status: 404 })) as typeof fetch;
    try {
      const { api } = await import("@/lib/client/api");
      const failure = await api("/api/x").catch((e: unknown) => e);
      expect(failure).toBeInstanceOf(ApiError);
      expect((failure as ApiError).code).toBe("repo_not_found");
      expect((failure as ApiError).status).toBe(404);
      globalThis.fetch = (async () => new Response(JSON.stringify({ error: { code: "<script>", message: "m" } }), { status: 400 })) as typeof fetch;
      expect(((await api("/api/x").catch((e: unknown) => e)) as ApiError).code).toBeUndefined();
    } finally {
      globalThis.fetch = original;
    }
  });
});
