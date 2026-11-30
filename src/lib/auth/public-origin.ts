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
export function publicOrigin(request: NextRequest): string {
  const configured = process.env.ZENITH_PLATFORM_ORIGIN ?? process.env.ZENITH_AGENT_ORIGIN;
  if (configured !== undefined) {
    try {
      if (new URL(configured).origin === configured) return configured;
    } catch {
      /* malformed: fall through */
    }
  }
  return request.nextUrl.origin;
}
