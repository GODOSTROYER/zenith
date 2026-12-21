/**
 * Hosted subsystem boot. `ensureBoot()` calls `ensureHosted()` right after
 * the data-directory claim, so the control authority is open — and hosted
 * mode's preconditions are proven — before any route can read hosted state.
 *
 * Hosted mode (`ZENITH_HOSTED_MODE=1`) fails closed: no identity provider,
 * an old Node, or an invalid `ZENITH_*` variable stops the process with the
 * fix in the message rather than serving a private app on guesswork.
 *
 * Outbox handlers are registered by the modules that own the effects
 * (invitation email, revocation ledger, spending alerts); their registration
 * functions are called here before the boot replay so rows left `sending` by
 * a dead process are drained by the right handler.
 */
import { registerAccessOutboxHandlers } from "@/lib/hosted/access";
import {
  authority,
  authorityOpen,
  createPostgresAuthority,
  flushOutbox,
  installAuthority,
  openAuthority,
  OUTBOX_LEASE_MS,
  replayOutbox,
} from "@/lib/hosted/authority";
import { startHostedJobRunner } from "@/lib/hosted/release";
import { registerOpsOutboxHandlers } from "@/lib/hosted/usage";
import { hostedConfig, hostedMode, hostedStoreKind } from "@/lib/hosted/config";
import { env } from "@/lib/env";
import { log } from "@/lib/log";
import { isServerless } from "@/lib/serverless";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { nodeIsSupported, SUPPORTED_NODE_RANGE } from "@/lib/node-runtime";

export { MIN_NODE } from "@/lib/node-runtime";

export function nodeMeetsFloor(version: string = process.versions.node): boolean {
  return nodeIsSupported(version);
}

/**
 * Preconditions for serving private apps. Throws with a `Fix:` sentence, the
 * boot-layer error shape from docs/CONTRACTS.md.
 */
export function assertHostedPreconditions(): void {
  hostedConfig(); // validates every ZENITH_* variable, throwing with the offender
  // Postgres needs somewhere to connect. Checked here, before anything opens,
  // so a deployment that asks for Postgres and gave no URL is told which
  // variable to set rather than finding out from a half-open authority later.
  if (hostedStoreKind() === "postgres" && !env().SUPABASE_DB_URL)
    throw new Error(
      "ZENITH_HOSTED_STORE=postgres needs a database to connect to, and SUPABASE_DB_URL is not set. " +
        "Fix: set SUPABASE_DB_URL to the Supavisor transaction-mode pooler URI (port 6543) from the Supabase dashboard, or set ZENITH_HOSTED_STORE=sqlite for the embedded control authority."
    );
  if (!hostedMode()) return;
  // ZENITH_DEMO_MODE=1 does not excuse this: hosted mode serves private apps
  // to other people, and the auth-off demo makes every visitor an admin.
  if (!isSupabaseConfigured())
    throw new Error(
      "ZENITH_HOSTED_MODE=1 needs an identity provider, and no Supabase keys are set. " +
        "Fix: set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY in .env.local, or unset ZENITH_HOSTED_MODE and set ZENITH_DEMO_MODE=1 for the local, auth-off demo."
    );
  if (!nodeMeetsFloor())
    throw new Error(
      `ZENITH_HOSTED_MODE=1 requires Node ${SUPPORTED_NODE_RANGE} for the locked toolchain and SQLite backup API; this process is Node ${process.versions.node}. ` +
        "Fix: install supported Node 22 (CI uses 22.23.3)."
    );
}

type G = typeof globalThis & { __zenithHostedBooted?: boolean };

/**
 * Open the authority and replay the outbox. Idempotent per process; safe to
 * call from `ensureBoot()` and from scripts. Synchronous so `boot()` cannot
 * proceed with the authority half-open.
 */
export function ensureHosted(): void {
  const g = globalThis as G;
  if (g.__zenithHostedBooted) return;
  assertHostedPreconditions();
  // The one place the implementation is chosen. Everything downstream — every
  // route, every repository call, every `tx()` — is written against `Authority`
  // and cannot tell which it got.
  //
  // Both are synchronous to build, which is what lets this function stay
  // synchronous so `boot()` cannot proceed with the authority half-open. SQLite
  // opens the file and migrates it here; Postgres starts its schema check in
  // the background and every later call awaits it (see `authority/pg/index.ts`).
  if (hostedStoreKind() === "postgres") installAuthority(createPostgresAuthority());
  else openAuthority();
  g.__zenithHostedBooted = true;
  registerAccessOutboxHandlers();
  registerOpsOutboxHandlers();
  startHostedJobRunner();
  // Effects the previous process left `sending` (an invite email, a ledger
  // append) are reclaimed and drained — after this tick, so a slow transport
  // never holds boot, and unref'd so it never holds the process open.
  //
  // `replayOutbox()` reclaims with lease 0 — every row still marked `sending`
  // — which is correct only because `boot()` has just proved, with
  // `claimDataDir()`, that this process is the sole writer. That proof does
  // not exist on the PostgreSQL authority (many instances, one table) and it
  // is not even attempted on a serverless instance, where `boot()` skips the
  // claim. In those two cases a row inside its lease may be in flight on
  // another instance right now, so only expired claims are taken and the drain
  // is driven directly instead of through the lease-0 helper.
  const replay = setTimeout(() => {
    // A test that closed the authority before this tick fired has nothing to replay.
    if (!authorityOpen()) return;
    const singleWriter = hostedStoreKind() !== "postgres" && !isServerless();
    const replayed = singleWriter
      ? replayOutbox()
      : (async () => {
          const reclaimed = await authority().tx((repos) => repos.outbox.reclaimStale(OUTBOX_LEASE_MS));
          if (reclaimed > 0)
            log.info("reclaimed hosted outbox rows whose lease had expired", {
              scope: "hosted.outbox",
              reclaimed,
            });
          return flushOutbox();
        })();
    void replayed.catch((err) =>
      log.error("hosted outbox replay failed", { scope: "hosted", error: err })
    );
  }, 0);
  (replay as { unref?: () => void }).unref?.();
}
