/**
 * The readiness checks behind `GET /api/readyz`, kept out of `route.ts` so the
 * route file exports only what Next allows and the checks can be tested with
 * their dependencies injected.
 *
 * What "ready" means here — the minimum for this replica to take traffic:
 *
 *   boot      `ensureBoot()` resolved (hosted preconditions, data-dir claim,
 *             engine and action registration). A failed boot fails every API
 *             route, so it fails readiness too.
 *   platform  When the platform control store is Postgres
 *             (ZENITH_PLATFORM_DB=postgres or a ZENITH_PLATFORM_DB_URL /
 *             SUPABASE_DB_URL is set): the database answers and the
 *             `platform.schema_migrations` ledger has nothing pending and
 *             nothing tampered. A database *ahead* of this build is ready —
 *             migrations are additive and a rolling deploy depends on it.
 *             The local PGlite store is not probed (opening it would migrate
 *             and take the single-process lock from a probe).
 *   store     The product store. `file`: ZENITH_DATA is writable, and this is
 *             not a serverless instance (a per-instance /tmp is not durable —
 *             docs/production-hardening/DEPLOYMENT-MATRIX.md row 4).
 *             `postgres`: its PostgREST settings are present. Rows are not read:
 *             a read needs a primed snapshot (`src/lib/db/store.ts`) and a probe
 *             must not make the server load tenant data.
 *
 * Nothing secret leaves this module. Every failure is reported as a fixed
 * code; exception messages (which can carry hosts, database names or a
 * connection string) are never copied into the response.
 */
import fs from "node:fs";

export type CheckState = "ok" | "skipped" | "failed";

export interface CheckResult {
  state: CheckState;
  /** Fixed, enumerable reason. Never derived from an exception message. */
  code: string;
}

export interface ReadinessReport {
  ready: boolean;
  /** The first failing check's `check:code`, or undefined when ready. */
  reason?: string;
  checks: Record<"boot" | "platform" | "store", CheckResult>;
}

export interface PlatformStatusLike {
  ledgerPresent: boolean;
  pending: readonly unknown[];
  tampered: readonly unknown[];
}

export interface ReadinessDeps {
  boot: () => Promise<void>;
  /** Product store selector, as validated by `@/lib/env` (throws on invalid env). */
  storeKind: () => "file" | "postgres";
  /**
   * The Postgres product store's PostgREST settings are present. The route
   * passes a predicate over the literal `process.env.NEXT_PUBLIC_SUPABASE_URL`,
   * because that is what Next inlines at build time — exactly as
   * `src/lib/db/pg/sync-rest.ts` reads it.
   */
  postgresStoreConfigured: () => boolean;
  dataDir: () => string;
  serverless: () => boolean;
  /** `platformDbConfigFromEnv(env).kind` (throws on invalid config). */
  platformKind: () => "pglite" | "postgres";
  /** Open (or reuse) the process-wide platform store and read the ledger. Never writes. */
  platformStatus: () => Promise<PlatformStatusLike>;
  writable: (dir: string) => Promise<void>;
  timeoutMs?: number;
}

export const READINESS_TIMEOUT_MS = 3_000;

const ok = (code = "ok"): CheckResult => ({ state: "ok", code });
const skipped = (code: string): CheckResult => ({ state: "skipped", code });
const failed = (code: string): CheckResult => ({ state: "failed", code });

class Timeout extends Error {}

function within<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Timeout()), ms);
    (timer as { unref?: () => void }).unref?.();
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

const SCHEMA_CODES = new Set(["schema_behind", "schema_tampered"]);

/** The control-store error code, when the error is one; never its message. */
function controlStoreCode(err: unknown): string | undefined {
  const code = (err as { code?: unknown } | null)?.code;
  return typeof code === "string" && /^[a-z_]{1,40}$/.test(code) ? code : undefined;
}

async function checkBoot(deps: ReadinessDeps, ms: number): Promise<CheckResult> {
  try {
    await within(deps.boot(), ms);
    return ok();
  } catch (err) {
    return failed(err instanceof Timeout ? "boot_timeout" : "boot_failed");
  }
}

async function checkPlatform(deps: ReadinessDeps, ms: number): Promise<CheckResult> {
  let kind: "pglite" | "postgres";
  try {
    kind = deps.platformKind();
  } catch {
    return failed("platform_config_invalid");
  }
  if (kind !== "postgres") return skipped("pglite_not_probed");
  try {
    const status = await within(deps.platformStatus(), ms);
    if (!status.ledgerPresent) return failed("schema_missing");
    if (status.tampered.length > 0) return failed("schema_tampered");
    if (status.pending.length > 0) return failed("schema_behind");
    return ok("schema_current");
  } catch (err) {
    if (err instanceof Timeout) return failed("platform_timeout");
    const code = controlStoreCode(err);
    return failed(code && SCHEMA_CODES.has(code) ? code : "platform_unreachable");
  }
}

async function checkStore(deps: ReadinessDeps, ms: number): Promise<CheckResult> {
  let kind: "file" | "postgres";
  try {
    kind = deps.storeKind();
  } catch {
    return failed("store_config_invalid");
  }
  if (kind === "postgres") {
    return deps.postgresStoreConfigured()
      ? ok("postgres_configured")
      : failed("postgres_store_unconfigured");
  }
  if (deps.serverless()) return failed("file_store_on_serverless");
  try {
    await within(deps.writable(deps.dataDir()), ms);
    return ok("file_store_writable");
  } catch (err) {
    return failed(err instanceof Timeout ? "store_timeout" : "file_store_not_writable");
  }
}

export async function readiness(deps: ReadinessDeps): Promise<ReadinessReport> {
  const ms = deps.timeoutMs ?? READINESS_TIMEOUT_MS;
  // Boot first: it validates the environment the other two read.
  const boot = await checkBoot(deps, ms);
  const [platform, store] = await Promise.all([checkPlatform(deps, ms), checkStore(deps, ms)]);
  const checks = { boot, platform, store };
  const first = (Object.entries(checks) as [keyof typeof checks, CheckResult][]).find(([, c]) => c.state === "failed");
  return { ready: !first, ...(first ? { reason: `${first[0]}:${first[1].code}` } : {}), checks };
}

/** Writable means the process may create entries in the directory (EROFS and EACCES both fail). */
export async function directoryWritable(dir: string): Promise<void> {
  await fs.promises.access(dir, fs.constants.W_OK);
}
