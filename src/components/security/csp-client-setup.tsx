"use client";
/**
 * Browser-side settings the platform CSP (src/lib/security/csp.ts) needs.
 * Rendered once by the root layout, so this module is evaluated before any
 * page component parses with zod.
 *
 * zod 4 compiles object parsers with `new Function` when it can, and finds out
 * by calling `Function("")` inside a try/catch the first time an object is
 * parsed. Under a policy without 'unsafe-eval' that call throws and zod falls
 * back to its interpreter, which works, but the browser still files a
 * `securitypolicyviolation` (and a console error) on every page. `jitless`
 * skips the probe and the compiler (zod/v4/core/util.js, allowsEval).
 *
 * Browser only: during SSR this module also runs in Node, where the JIT is
 * allowed and worth keeping for the server's own parsing.
 */
import { z } from "zod";

if (typeof window !== "undefined") z.config({ jitless: true });

export function CspClientSetup() {
  return null;
}
