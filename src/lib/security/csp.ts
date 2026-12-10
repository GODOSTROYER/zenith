/**
 * The platform's Content-Security-Policy and HSTS, as pure functions so the
 * policy is unit-testable and the middleware only wires it (src/middleware.ts).
 *
 * Shape: a per-request nonce with 'strict-dynamic'. Next 15 reads the nonce
 * back out of the *request's* `content-security-policy` header during render
 * (next/dist/server/app-render: getScriptNonceFromHeader) and stamps it on
 * every framework and chunk script it emits; 'strict-dynamic' then lets those
 * trusted scripts load further chunks, so no host allowlist is needed for
 * script-src and an injected <script> without the nonce never runs.
 *
 * Edge runtime: no `node:` imports. Hosted customer apps never get this
 * policy; the gateway sets its own (src/lib/hosted/gateway/guard.ts) and the
 * middleware returns the hosted rewrite before any of this runs.
 */

export interface CspOptions {
  /** Base64 nonce for this one response. */
  nonce: string;
  /** `next dev`: React's dev build and Fast Refresh evaluate strings. */
  dev?: boolean;
  /**
   * The request arrived over https (directly or per the proxy's
   * x-forwarded-proto). Only then is `upgrade-insecure-requests` safe: a
   * production build served on http://localhost would otherwise have every
   * same-origin subresource rewritten to https://localhost and fail to load.
   */
  https?: boolean;
  /** NEXT_PUBLIC_SUPABASE_URL: the browser auth client calls it directly. */
  supabaseUrl?: string;
}

/** 16 random bytes, base64 — the CSP3 recommendation is at least 128 bits. */
export function createNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let raw = "";
  for (const b of bytes) raw += String.fromCharCode(b);
  return btoa(raw);
}

/** The origin of a configured URL, or null for empty or malformed input. */
export function originOf(url: string | undefined): string | null {
  if (!url?.trim()) return null;
  try {
    const parsed = new URL(url.trim());
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.origin : null;
  } catch {
    return null;
  }
}

export function buildContentSecurityPolicy(opts: CspOptions): string {
  // A nonce goes inside a quoted source expression; anything outside the
  // base64 alphabet would let a caller break out of it and add sources.
  if (!/^[A-Za-z0-9+/_-]+={0,2}$/.test(opts.nonce)) throw new Error("CSP nonce must be base64");
  const supabase = originOf(opts.supabaseUrl);
  const directives: string[][] = [
    ["default-src", "'self'"],
    // 'self' is ignored by CSP3 browsers once 'strict-dynamic' is present and
    // is kept only as the fallback for CSP2 browsers that ignore the nonce's
    // propagation. No 'wasm-unsafe-eval': nothing in the browser bundle
    // instantiates WebAssembly (three.js builds Gimbal from primitives; the
    // .glb files are not loaded at runtime).
    ["script-src", "'self'", `'nonce-${opts.nonce}'`, "'strict-dynamic'", ...(opts.dev ? ["'unsafe-eval'"] : [])],
    // 'unsafe-inline' for styles only. React renders `style={{…}}` props as
    // style attributes, the landing and map set positions/transforms inline,
    // next/font and global-error emit <style> elements. Nonce-gating styles
    // would break all of that, and style injection is a far weaker primitive
    // than script injection (no code execution; scripts stay nonce-only).
    ["style-src", "'self'", "'unsafe-inline'"],
    // data: for inline SVG/icon URIs; blob: for canvas/WebGL snapshots and
    // downloads built client-side. Every image the app ships is same-origin.
    ["img-src", "'self'", "data:", "blob:"],
    ["font-src", "'self'", "data:"],
    ["connect-src", "'self'", ...(supabase ? [supabase] : [])],
    ["frame-ancestors", "'none'"],
    ["base-uri", "'self'"],
    ["form-action", "'self'"],
    ["object-src", "'none'"],
    ...(opts.https && !opts.dev ? [["upgrade-insecure-requests"]] : []),
  ];
  return directives.map((d) => d.join(" ")).join("; ");
}

/**
 * Two years, no `includeSubDomains`, no `preload`. Hosted customer apps are
 * served at `<slug>.<ZENITH_APP_DOMAIN>`, which an operator may place under the
 * platform's own domain; includeSubDomains (and preload, which requires it)
 * would then pin every app and every other subdomain the operator runs to
 * https for two years from one platform response, a decision that belongs to
 * whoever runs those hosts. Browsers ignore this header on plain-http
 * responses (RFC 6797 §8.1), so sending it on a localhost production build is
 * harmless.
 */
export const HSTS_VALUE = "max-age=63072000";

/** Whether this request reached us over TLS, directly or via a proxy. */
export function requestIsHttps(protocol: string, forwardedProto: string | null): boolean {
  const forwarded = forwardedProto?.split(",")[0]?.trim().toLowerCase();
  if (forwarded) return forwarded === "https";
  return protocol === "https:";
}

/** The nonce Next will also find, read back from a CSP header value. */
export function nonceFromPolicy(policy: string | null | undefined): string | undefined {
  return policy?.match(/'nonce-([^']+)'/)?.[1];
}
