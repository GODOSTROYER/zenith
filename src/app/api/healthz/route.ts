/**
 * `GET /api/healthz` — liveness. Answers "is this Node process serving HTTP?"
 * and nothing else: no boot, no store, no database, no session, no Temporal.
 *
 * Liveness must not depend on anything outside the process. If it did, a
 * database blip would make the orchestrator restart every replica at once —
 * turning a dependency outage into an outage of the whole tier. Dependency
 * state belongs to `/api/readyz`, which takes a replica out of rotation
 * instead of killing it.
 *
 * Deliberately not wrapped in `route()`: that wrapper boots the app, resolves
 * the caller and primes the store, all of which this endpoint must not do.
 */
export const dynamic = "force-dynamic";

const BODY = JSON.stringify({ status: "ok" });
const HEADERS = { "content-type": "application/json", "cache-control": "no-store" } as const;

export function GET(): Response {
  return new Response(BODY, { status: 200, headers: HEADERS });
}

export function HEAD(): Response {
  return new Response(null, { status: 200, headers: HEADERS });
}
