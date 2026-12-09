import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CredentialGrantSigner, signingKeySource } from "@/lib/capabilities/credential-signer";
import {
  EPHEMERAL_DEMO_KEY_WARNING,
  ephemeralDemoControlJwk,
  resetEphemeralDemoSigningKey,
} from "@/lib/capabilities/demo-signing-key";
import { BrokerError } from "@/lib/capabilities/errors";
import { verifyCapabilityGrant } from "@/lib/credentials/grants";
import {
  generateSigningJwk,
  getControlSigner,
  getControlVerificationKeys,
  resetSignerCache,
  serializePrivateJwk,
} from "@/lib/credentials/signing";
import { grant } from "../credentials/helpers";

const DEMO = { ZENITH_DEMO_MODE: "1", NEXT_PUBLIC_SUPABASE_URL: "", NEXT_PUBLIC_SUPABASE_ANON_KEY: "" };
const SUPABASE = { NEXT_PUBLIC_SUPABASE_URL: "https://abc.supabase.co", NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon-key" };

beforeEach(() => {
  resetEphemeralDemoSigningKey();
  resetSignerCache();
});
afterEach(() => {
  vi.restoreAllMocks();
});

async function expectUnavailable(env: Record<string, string | undefined>) {
  const err = await new CredentialGrantSigner(env).ready().then(() => undefined, (e: unknown) => e);
  expect(err).toBeInstanceOf(BrokerError);
  expect((err as BrokerError).code).toBe("signer_unavailable");
}

describe("ephemeral demo control-plane signing key", () => {
  it("is generated in demo mode without Supabase (exactly '1', the one shared spelling)", async () => {
    for (const flag of ["1"]) {
      resetSignerCache();
      const env = { ...DEMO, ZENITH_DEMO_MODE: flag };
      expect(signingKeySource(env)).toBe("ephemeral_demo");
      const signer = await getControlSigner(env);
      expect(signer?.alg).toBe("EdDSA");
      await expect(new CredentialGrantSigner(env).ready()).resolves.toBeUndefined();
    }
    expect(signingKeySource({ ZENITH_DEMO_MODE: "1" })).toBe("ephemeral_demo");
  });

  it("is NOT generated without the demo flag (fail closed)", async () => {
    // "true" is not an opt-in: the D1 fail-closed boot reads the same helper (demoModeFlag) and refuses it too.
    for (const flag of [undefined, "", "0", "yes", "true", "TRUE"]) {
      const env = { ...DEMO, ZENITH_DEMO_MODE: flag as string };
      expect(signingKeySource(env)).toBe("missing");
      expect(ephemeralDemoControlJwk(env)).toBeUndefined();
      expect(await getControlSigner(env)).toBeUndefined();
      await expectUnavailable(env);
    }
  });

  it("is NOT generated when Supabase is configured, even with the demo flag", async () => {
    for (const supa of [SUPABASE, { NEXT_PUBLIC_SUPABASE_URL: SUPABASE.NEXT_PUBLIC_SUPABASE_URL }, { NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon-key" }, { NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_x" }]) {
      const env = { ZENITH_DEMO_MODE: "1", ...supa };
      expect(signingKeySource(env)).toBe("missing");
      expect(ephemeralDemoControlJwk(env)).toBeUndefined();
      expect(await getControlSigner(env)).toBeUndefined();
      expect(await getControlVerificationKeys(env)).toEqual([]);
      await expectUnavailable(env);
    }
  });

  it("always loses to a configured key", async () => {
    const configured = await generateSigningJwk("EdDSA");
    const env = { ...DEMO, ZENITH_CONTROL_SIGNING_JWK: serializePrivateJwk(configured) };
    expect(signingKeySource(env)).toBe("configured");
    expect(ephemeralDemoControlJwk(env)).toBeUndefined();
    expect((await getControlSigner(env))?.kid).toBe(configured.kid);
    expect(signingKeySource({ ...DEMO, ZENITH_CONTROL_KMS_KEY_ID: "alias/zenith-control" })).toBe("configured");
  });

  it("is memoised: the same kid across calls and signer-cache resets", async () => {
    const first = await getControlSigner(DEMO);
    const second = await getControlSigner(DEMO);
    resetSignerCache();
    const third = await getControlSigner({ ...DEMO });
    expect(first?.kid).toBeTruthy();
    expect(second?.kid).toBe(first?.kid);
    expect(third?.kid).toBe(first?.kid);
  });

  it("signs grants that verify in the same process with the ephemeral public key", async () => {
    const claims = grant();
    const jws = await new CredentialGrantSigner(DEMO).sign(claims);
    const keys = await getControlVerificationKeys(DEMO);
    expect(keys).toHaveLength(1);
    expect(keys[0]).not.toHaveProperty("d");
    expect(await verifyCapabilityGrant(jws, { audience: "worker", env: DEMO })).toEqual(claims);
    // A process without the demo key (e.g. a separately configured worker) refuses it.
    await expect(verifyCapabilityGrant(jws, { audience: "worker", env: {} })).rejects.toMatchObject({ code: "grant_no_keys" });
  });

  it("warns loudly exactly once under NODE_ENV=production and never logs key material", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const env = { ...DEMO, NODE_ENV: "production" };
    const jwk = ephemeralDemoControlJwk(env);
    ephemeralDemoControlJwk(env);
    await new CredentialGrantSigner(env).sign(grant());
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(EPHEMERAL_DEMO_KEY_WARNING);
    const printed = JSON.stringify([...warn.mock.calls, ...log.mock.calls]);
    expect(printed).not.toContain(jwk!.d);
  });

  it("does not warn outside production", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    ephemeralDemoControlJwk({ ...DEMO, NODE_ENV: "development" });
    expect(warn).not.toHaveBeenCalled();
  });
});

describe("one demo-mode helper (integration item 4)", () => {
  it("the boot verdict, the request path and the signing key agree on every spelling of the flag", async () => {
    const { demoModeFlag, isDemoMode } = await import("@/lib/supabase/env");
    const { authBootVerdict } = await import("@/lib/server/auth-boot");
    for (const flag of [undefined, "", "0", "1", "true", "yes", " 1 "]) {
      const on = demoModeFlag({ ZENITH_DEMO_MODE: flag }) === "on";
      expect(isDemoMode({ ZENITH_DEMO_MODE: flag, NODE_ENV: "production" }), String(flag)).toBe(on);
      expect(signingKeySource({ ...DEMO, ZENITH_DEMO_MODE: flag }) === "ephemeral_demo", String(flag)).toBe(on);
      const verdict = authBootVerdict({ nodeEnv: "production", supabaseConfigured: false, demoFlag: flag } as never);
      expect(JSON.stringify(verdict).includes("REFUSING"), String(flag)).toBe(!on);
    }
  });
});

