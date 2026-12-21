/**
 * Encryption of the platform `pg_dump` taken by the recovery runbook (PROD-OPS-04), with `age` public keys.
 *
 * The dump is streamed from `pg_dump` straight into `age --encrypt`, so the plaintext never touches the disk; only
 * the public recipients are needed on the host taking the backup, and the private identity stays offline until a
 * restore. Production refuses an unencrypted dump unless the operator overrides it explicitly
 * (ZENITH_BACKUP_ALLOW_UNENCRYPTED=1), which is recorded in the manifest. The scheduled job in deploy/backup uses
 * the same recipients variables (docs/hosted/BACKUP-RESTORE.md).
 */
import { spawn } from "node:child_process";
import { rm } from "node:fs/promises";
import path from "node:path";
import { RecoveryToolError, scrub, type RunResult } from "./process";

export interface BackupEncryption {
  /** age public keys (age1...); never a private identity */
  readonly recipients: readonly string[];
  /** an age recipients file (age -R): also accepts ssh-ed25519 / ssh-rsa public keys */
  readonly recipientsFile?: string;
}

export interface EncryptionPolicy {
  readonly encryption?: BackupEncryption;
  /** NODE_ENV=production: an unencrypted dump is refused unless allowUnencrypted */
  readonly production: boolean;
  readonly allowUnencrypted: boolean;
}

const RECIPIENT = /^age1[0-9a-z]{20,}$/;
const truthy = (v: string | undefined): boolean => /^(1|true|yes)$/i.test(v?.trim() ?? "");

/** ZENITH_BACKUP_AGE_RECIPIENTS (comma/space separated), ZENITH_BACKUP_AGE_RECIPIENTS_FILE, NODE_ENV, ZENITH_BACKUP_ALLOW_UNENCRYPTED. */
export function encryptionPolicyFromEnv(env: Readonly<Record<string, string | undefined>> = process.env): EncryptionPolicy {
  const recipients = (env.ZENITH_BACKUP_AGE_RECIPIENTS ?? "").split(/[\s,]+/).filter(Boolean);
  const file = env.ZENITH_BACKUP_AGE_RECIPIENTS_FILE?.trim() || undefined;
  const encryption = recipients.length > 0 || file ? { recipients, ...(file ? { recipientsFile: file } : {}) } : undefined;
  return { ...(encryption ? { encryption } : {}), production: env.NODE_ENV === "production", allowUnencrypted: truthy(env.ZENITH_BACKUP_ALLOW_UNENCRYPTED) };
}

/** Validate the recipients and the production rule. Returns the encryption to use, or undefined for a plaintext dump. */
export function resolveEncryption(policy: Partial<EncryptionPolicy>): BackupEncryption | undefined {
  const enc = policy.encryption;
  if (enc) {
    for (const r of enc.recipients) {
      if (r.startsWith("AGE-SECRET-KEY-")) throw new RecoveryToolError("invalid_input", "ZENITH_BACKUP_AGE_RECIPIENTS holds a PRIVATE age key. Only the public recipient (age1...) belongs on the backup host; keep the identity offline.");
      if (!RECIPIENT.test(r)) throw new RecoveryToolError("invalid_input", "ZENITH_BACKUP_AGE_RECIPIENTS holds a value that is not an age public key (age1...).");
    }
    if (enc.recipientsFile !== undefined && !path.isAbsolute(enc.recipientsFile)) throw new RecoveryToolError("invalid_input", "ZENITH_BACKUP_AGE_RECIPIENTS_FILE must be an absolute path.");
    if (enc.recipients.length === 0 && !enc.recipientsFile) throw new RecoveryToolError("invalid_input", "Backup encryption was requested with no recipient.");
    return enc;
  }
  if ((policy.production ?? process.env.NODE_ENV === "production") && !policy.allowUnencrypted)
    throw new RecoveryToolError("refused", "Refusing to write an unencrypted database dump in production. Set ZENITH_BACKUP_AGE_RECIPIENTS (age1... public key) or ZENITH_BACKUP_AGE_RECIPIENTS_FILE, or override explicitly with ZENITH_BACKUP_ALLOW_UNENCRYPTED=1.");
  return undefined;
}

export function ageEncryptArgs(enc: BackupEncryption, output: string): string[] {
  return ["--encrypt", ...enc.recipients.flatMap((r) => ["--recipient", r]), ...(enc.recipientsFile ? ["--recipients-file", enc.recipientsFile] : []), "--output", output];
}

export interface PipeCommand { file: string; args: readonly string[]; env?: Readonly<Record<string, string>> }
export interface PipeResult { producer: RunResult; consumer: RunResult }
/** Run `producer | consumer`; both exit codes are reported (a pipe hides neither). */
export type PipeRunner = (producer: PipeCommand, consumer: PipeCommand, options?: { timeoutMs?: number }) => Promise<PipeResult>;

const TAIL = 8192;
const baseEnv = (extra?: Readonly<Record<string, string>>): NodeJS.ProcessEnv =>
  ({ PATH: process.env.PATH, HOME: process.env.HOME ?? process.env.USERPROFILE, SYSTEMROOT: process.env.SYSTEMROOT, ...extra }) as unknown as NodeJS.ProcessEnv;

/** The real pipe: the producer's stdout feeds the consumer's stdin in memory; stdout of the consumer is discarded. */
export const execPipe: PipeRunner = (producer, consumer, options = {}) =>
  new Promise((resolve) => {
    const result = (): RunResult => ({ code: -1, stdout: "", stderr: "" });
    const out: PipeResult = { producer: result(), consumer: result() };
    let pending = 2;
    const done = (): void => { if (--pending === 0) { clearTimeout(timer); resolve(out); } };
    const start = (cmd: PipeCommand, slot: RunResult, stdio: ["ignore" | "pipe", "pipe" | "ignore", "pipe"]) => {
      const child = spawn(cmd.file, [...cmd.args], { env: baseEnv(cmd.env), stdio, windowsHide: true });
      child.stderr?.on("data", (d: Buffer) => { slot.stderr = (slot.stderr + d.toString()).slice(-TAIL); });
      let settled = false;
      const settle = (code: number): void => { if (settled) return; settled = true; slot.code = code; done(); };
      child.on("error", (e: NodeJS.ErrnoException) => { if (e.code === "ENOENT") slot.stderr = ""; settle(127); });
      child.on("close", (code, signal) => settle(code ?? (signal ? 128 : 1)));
      return child;
    };
    const p = start(producer, out.producer, ["ignore", "pipe", "pipe"]);
    const c = start(consumer, out.consumer, ["pipe", "ignore", "pipe"]);
    c.stdin?.on("error", () => { /* the consumer exiting early surfaces as its exit code */ });
    if (p.stdout && c.stdin) p.stdout.pipe(c.stdin);
    else c.stdin?.end();
    const timer = setTimeout(() => { p.kill("SIGKILL"); c.kill("SIGKILL"); }, options.timeoutMs ?? 30 * 60_000);
  });

/** pg_dump ... | age --encrypt ... --output <file>. Throws a scrubbed error naming the failing side. */
export async function encryptedDump(pipe: PipeRunner, pgDump: PipeCommand, age: string, enc: BackupEncryption, output: string): Promise<void> {
  const r = await pipe(pgDump, { file: age, args: ageEncryptArgs(enc, output) });
  if (r.producer.code !== 0 || r.consumer.code !== 0) await rm(output, { force: true }); // never leave a truncated ciphertext
  if (r.producer.code === 127 && r.producer.stderr === "") throw new RecoveryToolError("tool_unavailable", `pg_dump is not available (${path.basename(pgDump.file)} was not found).`);
  if (r.consumer.code === 127 && r.consumer.stderr === "") throw new RecoveryToolError("tool_unavailable", `age is not available (${path.basename(age)} was not found); it is required to encrypt the dump.`);
  if (r.producer.code !== 0) throw new RecoveryToolError("tool_failed", `pg_dump failed (exit ${r.producer.code}): ${scrub(r.producer.stderr).slice(-400)}`);
  if (r.consumer.code !== 0) throw new RecoveryToolError("tool_failed", `age encryption failed (exit ${r.consumer.code}): ${scrub(r.consumer.stderr).slice(-400)}`);
}
