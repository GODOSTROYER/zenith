import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/engine/engine", () => ({ ensureEngine: vi.fn() }));
vi.mock("@/lib/providers/types", () => ({ providerRegistry: () => new Map() }));
vi.mock("@/app/_landing/landing", () => ({ Landing: () => null }));

beforeEach(() => vi.resetModules());

// Next 16 types metadataBase as `string | URL | null`; the page always builds a URL.
function metadataBaseHref(metadata: { metadataBase?: string | URL | null }): string {
  const base = metadata.metadataBase;
  expect(base).toBeInstanceOf(URL);
  if (!(base instanceof URL)) throw new Error("metadataBase is not a URL");
  return base.href;
}
afterEach(() => vi.unstubAllEnvs());

describe("landing metadata build configuration", () => {
  it.each([undefined, "", "   "])("builds with an unset or blank site URL (%j)", async (value) => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", value);
    const page = await import("@/app/page");
    expect(metadataBaseHref(page.metadata)).toBe("http://localhost:3400/");
    // Dynamic so every response carries a fresh CSP nonce (src/lib/security/csp.ts).
    expect(page.dynamic).toBe("force-dynamic");
  });

  it("preserves a configured absolute URL", async () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", " https://zenith.example/ ");
    const { metadata } = await import("@/app/page");
    expect(metadataBaseHref(metadata)).toBe("https://zenith.example/");
  });

  it("does not silently replace an invalid nonblank configuration", async () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "not-a-url");
    await expect(import("@/app/page")).rejects.toThrow(/Invalid URL/);
  });
});
