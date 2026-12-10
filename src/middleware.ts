import { NextResponse, type NextRequest } from "next/server";
import { hostedRewrite, isPlatformStaticPath } from "@/lib/hosted/edge";
import { updateSession } from "@/lib/supabase/middleware";
import { isAgentSignedPath } from "@/lib/runners/paths";
import { edgeAdmit } from "@/lib/ops/edge";
import { isPlatformBearerRequest, platformAccess } from "@/app/api/platform/v1/_lib/bearer-paths";
import { HSTS_VALUE, buildContentSecurityPolicy, createNonce, requestIsHttps } from "@/lib/security/csp";

/** `/api/healthz` (liveness) and `/api/readyz` (readiness): see src/app/api/{healthz,readyz}. */
export const HEALTH_PROBE_PATHS: ReadonlySet<string> = new Set(["/api/healthz", "/api/readyz"]);

export async function middleware(request: NextRequest) {
  // Hosted customer apps first and untouched: the gateway sets their CSP, and
  // the platform's nonce policy would block every script those apps ship.
  const hosted = hostedRewrite(request);
  if (hosted) return hosted;

  // One nonce per platform request. It goes on the *request* headers first:
  // every pass-through below is `NextResponse.next({ request })`, which
  // forwards request.headers to the renderer (x-middleware-override-headers),
  // and Next takes the nonce for its own <script> tags from the request's
  // content-security-policy header. Setting it here, before any branch, means
  // the inner gate (including updateSession's cookie-refresh responses) never
  // has to thread it. Overwriting also discards any CSP a client sent.
  const dev = process.env.NODE_ENV === "development";
  const policy = buildContentSecurityPolicy({
    nonce: createNonce(),
    dev,
    https: requestIsHttps(request.nextUrl.protocol, request.headers.get("x-forwarded-proto")),
    supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL,
  });
  request.headers.set("content-security-policy", policy);

  const response = await platformGate(request);
  // The response carries the same policy the page was rendered with. It wins
  // over next.config's narrower `frame-ancestors 'none'` on sensitive pages
  // (middleware headers are applied after config headers), and that rule
  // keeps covering anything the matcher skips. Redirects and API JSON get it
  // too, which is harmless and keeps the rule simple.
  response.headers.set("content-security-policy", policy);
  // HSTS on platform responses in production only: `next dev` on localhost
  // must stay reachable over http, and app hosts take theirs from the gateway.
  if (process.env.NODE_ENV === "production") response.headers.set("strict-transport-security", HSTS_VALUE);
  return response;
}

async function platformGate(request: NextRequest): Promise<Response> {
  if (isPlatformStaticPath(request.nextUrl.pathname)) return NextResponse.next({ request });
  // Liveness and readiness probes (prod-infra): no auth, no session refresh and no anonymous rate-limit bucket,
  // so a load balancer or kubelet on a Supabase build gets 200/503 from the probe itself, never a 401 or a 429.
  // GET/HEAD only; both handlers expose fixed reason codes and never error text.
  if ((request.method === "GET" || request.method === "HEAD") && HEALTH_PROBE_PATHS.has(request.nextUrl.pathname)) return NextResponse.next({ request });
  // PROD-OPS-02: coarse per-client shield and the host-level read-only override, before any gate or database work.
  // The hosted data plane was already rewritten above and never reaches this line.
  const shed = edgeAdmit({ method: request.method, pathname: request.nextUrl.pathname, headers: request.headers });
  if (shed) return shed;
  // Only this POST transport authenticates raw bytes with the configured App
  // webhook secret before boot, identity lookup, or platform database access.
  if (platformAccess(request.nextUrl.pathname, request.method) === "webhook-signed") return NextResponse.next({ request });
  // Exact plugin transports own their bearer authentication. Trust review and
  // issuance stay on the live browser-session and MFA gates.
  if (request.method === "POST" && request.nextUrl.pathname === "/api/integrations/plugins/launch/check" ||
      request.method === "GET" && request.nextUrl.pathname === "/api/integrations/plugins/catalog") return NextResponse.next({ request });
  // This exact endpoint enforces its own credential and scope on every request.
  // Never let the browser-cookie gate turn it into a login redirect or demo admin.
  // `/agent/link` is deliberately absent — the page must keep getting the
  // `/login?next=…` redirect (src/lib/supabase/middleware.ts:57-70).
  if (["/api/agent/v1/mcp", "/api/agent/v2/mcp", "/api/agent/v3/mcp", "/api/agent/v2/tools", "/api/agent/v2/source",
    "/api/agent/link/start", "/api/agent/link/token",
    // RFC 7009: authorized by possession of the token being revoked, no cookie.
    "/api/agent/oauth/revoke",
    "/.well-known/oauth-protected-resource/api/agent/v2/mcp",
    "/.well-known/oauth-protected-resource/api/agent/v3/mcp",
    // The workload-identity OIDC issuer (ADR-0006): cloud STS services fetch
    // discovery and JWKS anonymously. Public keys only; see src/lib/credentials/oidc.
    "/api/oidc/.well-known/openid-configuration", "/api/oidc/jwks",
  ].includes(request.nextUrl.pathname)) return NextResponse.next({ request });
  // zenith-runner / zenithd endpoints authenticate every request with the
  // agent's Ed25519 request signature (docs/platform/RUNNER-PROTOCOL.md §3);
  // a session cookie means nothing to them. Token creation, revoke and the
  // list routes are NOT in this set and keep the browser gate.
  if (isAgentSignedPath(request.nextUrl.pathname)) return NextResponse.next({ request });
  // Only these method/path pairs accept integrations. Their route wrapper
  // verifies the credential before admission or tenant reads; browser-only
  // approvals, settings writes and runner/machine administration stay gated.
  if (isPlatformBearerRequest(request.nextUrl.pathname, request.method, request.headers.get("authorization"))) {
    return NextResponse.next({ request });
  }
  return updateSession(request);
}
export const config = { matcher: ["/((?!_next/static|_next/image).*)"] };
