import type { NextRequest } from "next/server";

/**
 * The origin the browser used, for absolute links and redirects.
 *
 * Behind a port mapping or proxy, `request.nextUrl.origin` is the server's own
 * bind address (`HOSTNAME:PORT`, so `https://0.0.0.0:3400` in a container), and
 * a redirect built from it leaves the site. The configured public origin wins,
 * read the way `requireStepUp()` and the waitlist's `sameOrigin()` read it. The
 * `Host` header is never used: it is the caller's to choose.
 *
 * Unset or malformed, this is the request's own origin.
 */
/**
 * The configured public origin setting: `ZENITH_PLATFORM_ORIGIN`, else
 * `ZENITH_AGENT_ORIGIN`, trimmed. An empty or whitespace-only value counts as
 * UNSET (a blank `ZENITH_PLATFORM_ORIGIN=` line in an env file used to read as
 * "configured but malformed" through `??`, which refused every browser mutation
 * and MFA step-up). `undefined` means "not configured"; a non-blank value is
 * returned as written for the caller to validate (a malformed one still refuses
 * where the caller says so).
 */
export function configuredOriginSetting(env: Readonly<Record<string, string | undefined>> = process.env): string | undefined {
  for (const raw of [env.ZENITH_PLATFORM_ORIGIN, env.ZENITH_AGENT_ORIGIN]) {
    const value = raw?.trim();
    if (value) return value;
  }
  return undefined;
}

export function publicOrigin(request: NextRequest): string {
  const configured = configuredOriginSetting();
  if (configured !== undefined) {
    try {
      if (new URL(configured).origin === configured) return configured;
    } catch {
      /* malformed: fall through */
    }
  }
  return request.nextUrl.origin;
}
