/**
 * Next.js instrumentation hook: `register()` runs once when a server process
 * starts, before it serves a request.
 *
 * Its one job today is the D1 boot check (src/lib/server/auth-boot.ts): a
 * production server with no Supabase keys and no explicit ZENITH_DEMO_MODE=1
 * refuses to start instead of serving every visitor as the local admin, and a
 * production demo logs a loud warning.
 *
 * Node runtime only: the edge runtime has no `process.exit` and no process of
 * its own to stop (the middleware's own 503 covers it). Skipped during
 * `next build`, which may load this file while collecting page data: building
 * an image without keys is legitimate (it is run later with the demo flag or
 * refused then), only serving one is not.
 */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (process.env.NEXT_PHASE === "phase-production-build") return;
  const { enforceAuthBoot } = await import("@/lib/server/auth-boot");
  enforceAuthBoot();
}
