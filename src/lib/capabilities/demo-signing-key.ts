/**
 * Ephemeral control-plane signing key for LOCAL DEMO MODE only.
 *
 * Capability grants are signed with `ZENITH_CONTROL_SIGNING_JWK` (or a KMS key).
 * A local demo has neither, so every flow that issues a grant (placement
 * Compare, deploys, …) used to fail with `signer_unavailable`. This module lets
 * such a demo work without weakening a real deployment: it hands out an
 * in-memory Ed25519 key ONLY when ALL of these hold —
 *
 *   1. `ZENITH_DEMO_MODE` is exactly "1" (the explicit demo opt-in, read by the
 *      one shared helper `demoModeFlag` in `src/lib/supabase/env.ts`; vitest's
 *      implied demo does NOT count here);
 *   2. `ZENITH_CONTROL_SIGNING_JWK` and `ZENITH_CONTROL_KMS_KEY_ID` are unset/empty
 *      (a configured key always wins);
 *   3. Supabase is NOT configured: `NEXT_PUBLIC_SUPABASE_URL`,
 *      `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` and `NEXT_PUBLIC_SUPABASE_ANON_KEY`
 *      are all unset/empty (`anySupabaseVariableSet`). Any Supabase config means
 *      a real deployment, which stays fail-closed even with the demo flag.
 *
 * The key is generated once per process (memoised on `globalThis`, so duplicate
 * module instances across Next.js bundles share it), is never written to disk
 * and is never logged. Grants it signs are invalid after a restart and are not
 * accepted by any OTHER process (a separately spawned worker generates its own
 * key, or none). Under `NODE_ENV=production` its first use emits one loud
 * `console.warn`.
 *
 * The credential module's control signer (`src/lib/credentials/signing`) is the
 * only consumer, so signing (`getControlSigner`) and verification
 * (`getControlVerificationKeys`) in this process use the same key pair.
 */
import { generateKeyPairSync, type KeyObject } from "node:crypto";
import { anySupabaseVariableSet, demoModeFlag } from "@/lib/supabase/env";

type EnvLike = Readonly<Record<string, string | undefined>>;

export type SigningKeySource = "configured" | "ephemeral_demo" | "missing";

export const EPHEMERAL_DEMO_KEY_WARNING =
  "DEMO MODE: using an ephemeral, in-memory control-plane signing key; grants are invalid after restart; never use in production.";

const filled = (value: string | undefined): boolean => Boolean(value?.trim());

/** `ZENITH_DEMO_MODE` is the explicit local-demo opt-in. Delegates to the one shared reading of the flag. */
export function isDemoModeFlagSet(env: EnvLike = process.env): boolean {
  return demoModeFlag(env) === "on";
}

/** Any public Supabase variable being set means this is (or may be) a real deployment. */
export function isSupabaseConfigured(env: EnvLike = process.env): boolean {
  return anySupabaseVariableSet(env);
}

function hasConfiguredControlKey(env: EnvLike): boolean {
  return filled(env.ZENITH_CONTROL_SIGNING_JWK) || filled(env.ZENITH_CONTROL_KMS_KEY_ID);
}

/** True only for a genuine local demo that has no control-plane key of its own. */
export function ephemeralDemoSigningKeyAllowed(env: EnvLike = process.env): boolean {
  return isDemoModeFlagSet(env) && !hasConfiguredControlKey(env) && !isSupabaseConfigured(env);
}

/** Where grant signatures come from — for a banner or a readiness check. Generates nothing. */
export function signingKeySource(env: EnvLike = process.env): SigningKeySource {
  if (hasConfiguredControlKey(env)) return "configured";
  return ephemeralDemoSigningKeyAllowed(env) ? "ephemeral_demo" : "missing";
}

interface DemoKeyState {
  key?: KeyObject;
  warned: boolean;
}

const STATE = Symbol.for("zenith.capabilities.ephemeralDemoSigningKey");

function state(): DemoKeyState {
  const holder = globalThis as unknown as Record<symbol, DemoKeyState | undefined>;
  return (holder[STATE] ??= { warned: false });
}

/**
 * The ephemeral private Ed25519 JWK, or `undefined` when the activation
 * conditions do not hold. SECRET: callers must turn it into a signer and drop
 * it; it must never be logged, serialised or persisted.
 */
export function ephemeralDemoControlJwk(env: EnvLike = process.env): Record<string, string> | undefined {
  if (!ephemeralDemoSigningKeyAllowed(env)) return undefined;
  const s = state();
  s.key ??= generateKeyPairSync("ed25519").privateKey;
  if (env.NODE_ENV === "production" && !s.warned) {
    s.warned = true;
    console.warn(EPHEMERAL_DEMO_KEY_WARNING);
  }
  const jwk = s.key.export({ format: "jwk" }) as Record<string, string>;
  return { ...jwk, alg: "EdDSA" };
}

/** Test helper: forget the ephemeral key and the one-time warning. */
export function resetEphemeralDemoSigningKey(): void {
  const s = state();
  s.key = undefined;
  s.warned = false;
}
