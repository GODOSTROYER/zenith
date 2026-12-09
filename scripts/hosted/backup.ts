/**
 * Take an encrypted backup of this install's hosted authority (control.sqlite, per-app databases, optionally the
 * artifact store) and write it to the configured target.
 *
 * Run:
 *   npx tsx --env-file-if-exists=.env.local scripts/hosted/backup.ts                      # once (cron / pre-activation)
 *   npx tsx --env-file-if-exists=.env.local scripts/hosted/backup.ts --include-artifacts
 *   npx tsx --env-file-if-exists=.env.local scripts/hosted/backup.ts --every 900          # long-lived scheduler
 *
 * Needs `ZENITH_BACKUP_KEY` and a `ZENITH_BACKUP_TARGET` other than `none`.
 * Prints the manifest as JSON on success — that JSON is the evidence a backup
 * happened, and its `digest` is the SHA-256 of the sealed object as stored.
 *
 * Scheduling: this covers the hosted SQLite authority only, which lives on the app host's data volume, so it must
 * run where that volume is mounted. `--every N` (N >= 60 seconds) keeps
 * the process alive and takes one backup every N seconds; a failed run is reported on stderr and retried at the next
 * tick, and the exit code is non-zero only for a configuration refusal. Without `--every` it is one-shot, for a host
 * cron entry or a pre-activation hook. The platform Postgres control store is backed up by the separate scheduled
 * job in deploy/backup (pg_dump | age, every 15 minutes); see docs/hosted/BACKUP-RESTORE.md for what covers what.
 */
import { closeAuthority, openAuthority } from "@/lib/hosted/authority";
import { createBackup } from "@/lib/hosted/backup";
import { HostedError } from "@/lib/hosted/contracts";
import { fail, finish } from "./_cli";

function intervalSeconds(): number | undefined {
  const at = process.argv.indexOf("--every");
  if (at < 0) return undefined;
  const raw = process.argv[at + 1];
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 60) {
    process.stderr.write("--every must be a whole number of seconds, at least 60.\n");
    process.exit(2);
  }
  return n;
}

async function once(includeArtifacts: boolean): Promise<void> {
  openAuthority();
  try {
    const manifest = await createBackup({ includeArtifacts });
    process.stdout.write(`${JSON.stringify(manifest, null, 2)}\n`);
    finish(
      `Backup ${manifest.id} written: ${manifest.files.length} files, ${manifest.byteSize} bytes, sealed under key ${manifest.keyId}, revocation sequence ${manifest.revocationSeq}.`
    );
  } finally {
    // Closed between runs: a scheduler must not hold the authority open next to the serving process.
    closeAuthority();
  }
}

async function main(): Promise<void> {
  const includeArtifacts = process.argv.includes("--include-artifacts");
  const every = intervalSeconds();
  if (every === undefined) return once(includeArtifacts);

  let stopping = false;
  let wake: (() => void) | undefined;
  for (const signal of ["SIGTERM", "SIGINT"] as const) process.on(signal, () => { stopping = true; wake?.(); });
  finish(`Hosted backup scheduler: one backup every ${every} s.`);
  while (!stopping) {
    const started = Date.now();
    try {
      await once(includeArtifacts);
    } catch (error) {
      // A missing key or target is a configuration refusal: retrying every tick would only hide it.
      if (error instanceof HostedError && error.code === "policy_unavailable") throw error;
      process.stderr.write(`${new Date().toISOString()} hosted backup failed; retrying in ${every} s: ${error instanceof Error ? error.message : String(error)}\n`);
    }
    const wait = Math.max(0, every * 1000 - (Date.now() - started));
    if (stopping) break;
    await new Promise<void>((resolve) => { const timer = setTimeout(resolve, wait); wake = () => { clearTimeout(timer); resolve(); }; });
  }
  finish("Hosted backup scheduler stopped.");
}

main().catch(fail);
