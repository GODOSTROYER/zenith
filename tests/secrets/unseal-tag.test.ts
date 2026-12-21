import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { seal, unseal } from "@/lib/secrets";

describe("unseal tag length", () => {
  beforeEach(() => { vi.stubEnv("ZENITH_SECRET_KEY", Buffer.alloc(32, 7).toString("base64")); });
  afterEach(() => { vi.unstubAllEnvs(); });

  it("opens an intact value and refuses a truncated GCM tag", () => {
    const sealed = seal("ws-a", "vault:X", "hello");
    expect(unseal("ws-a", "vault:X", sealed)).toBe("hello");
    const short = { ...sealed, authTag: Buffer.from(sealed.authTag, "base64").subarray(0, 4).toString("base64") };
    expect(() => unseal("ws-a", "vault:X", short)).toThrow(/cannot be opened/);
  });
});
