/**
 * deploy/backup/backup.sh and restore.sh without Docker: a fake `pg_dump` (and `psql`, `aws`) on PATH, the real
 * `age`. Proves the job refuses without a recipient, never writes plaintext, names and checksums its files, keeps
 * credentials out of argv/output/files, prunes by age with a keep-min floor, and that restore refuses damaged or
 * undecryptable input. The end-to-end run against real PostgreSQL is scripts/ops/backup-restore-drill.sh.
 */
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "../../..");
const BACKUP = path.join(ROOT, "deploy/backup/backup.sh");
const RESTORE = path.join(ROOT, "deploy/backup/restore.sh");
const has = (bin: string): boolean => spawnSync("sh", ["-c", `command -v ${bin}`]).status === 0;
const usable = process.platform !== "win32" && has("bash") && has("age") && has("age-keygen") && has("sha256sum");

const PASSWORD = "s3cr/et@pa ss%"; // needs percent-encoding: / @ space %
const URL_PASSWORD = encodeURIComponent(PASSWORD);
const CANARY = "canary-plaintext-7f3a";
const DUMP_BYTES = `PGDMP\x01\x0e\x00CREATE TABLE platform.operations (id text); ${CANARY}\n`;
const NAME = /^zenith-platform-\d{8}T\d{6}Z\.dump\.age$/;

let work: string, bin: string, identity: string, recipient: string;

function fakeTools(dir: string): void {
  mkdirSync(dir, { recursive: true });
  // pg_dump: records argv and the libpq environment it was given, then emits a recognisable "custom format" stream.
  writeFileSync(path.join(dir, "pg_dump"), `#!/usr/bin/env bash
if [[ \${1:-} == --version ]]; then echo "pg_dump (PostgreSQL) 17.0-fake"; exit 0; fi
printf '%s\\n' "$@" > "$FAKE_LOG/pg_dump.args"
{ echo "PGHOST=$PGHOST"; echo "PGPORT=$PGPORT"; echo "PGUSER=$PGUSER"; echo "PGDATABASE=$PGDATABASE"; echo "PGSSLMODE=\${PGSSLMODE:-}"; echo "PGPASSWORD_SHA=$(printf %s "$PGPASSWORD" | sha256sum | cut -c1-16)"; } > "$FAKE_LOG/pg_dump.env"
[[ -n \${FAKE_PG_DUMP_FAIL:-} ]] && { echo "pg_dump: error: connection failed" >&2; exit 1; }
printf '${DUMP_BYTES.replace(/\x01/g, "\\001").replace(/\x0e/g, "\\016").replace(/\x00/g, "\\000").replace(/\n/g, "\\n")}'
`);
  writeFileSync(path.join(dir, "psql"), "#!/usr/bin/env bash\nexit 1\n");
  writeFileSync(path.join(dir, "aws"), `#!/usr/bin/env bash\nprintf '%s\\n' "$*" >> "$FAKE_LOG/aws.calls"\n[[ -n \${FAKE_AWS_FAIL:-} ]] && exit 1\nexit 0\n`);
  for (const f of ["pg_dump", "psql", "aws"]) chmodSync(path.join(dir, f), 0o755);
}

interface Run { code: number; out: string }
function run(script: string, args: string[], env: Record<string, string | undefined>, opts: { noAws?: boolean } = {}): Run {
  const logDir = path.join(work, "log");
  mkdirSync(logDir, { recursive: true });
  const pathDirs = [bin, ...(process.env.PATH ?? "").split(":")];
  let toolsPath = pathDirs.join(":");
  if (opts.noAws) {
    const noAws = path.join(work, "bin-noaws");
    fakeTools(noAws);
    rmSync(path.join(noAws, "aws"));
    toolsPath = [noAws, ...(process.env.PATH ?? "").split(":")].join(":"); // only meaningful where no real aws is installed
  }
  const result = spawnSync("bash", [script, ...args], {
    env: { PATH: toolsPath, HOME: work, FAKE_LOG: logDir, ...Object.fromEntries(Object.entries(env).filter(([, v]) => v !== undefined)) } as unknown as NodeJS.ProcessEnv,
    encoding: "utf8",
    timeout: 30_000,
  });
  return { code: result.status ?? -1, out: `${result.stdout}${result.stderr}` };
}

const url = (host = "db.internal", db = "zenith") => `postgres://zenith_admin:${URL_PASSWORD}@${host}:6543/${db}?sslmode=require`;
const dumps = (dir: string): string[] => readdirSync(dir).filter((f) => NAME.test(f)).sort();
function freshDir(name: string): string { const d = path.join(work, name); rmSync(d, { recursive: true, force: true }); mkdirSync(d, { recursive: true }); return d; }
function fabricate(dir: string, stamp: string, ageDays: number): string {
  const name = `zenith-platform-${stamp}.dump.age`;
  const t = new Date(Date.now() - ageDays * 86_400_000);
  for (const f of [name, `${name}.sha256`, `zenith-platform-${stamp}.manifest.json`]) {
    writeFileSync(path.join(dir, f), "x");
    utimesSync(path.join(dir, f), t, t);
  }
  return name;
}

describe.skipIf(!usable)("deploy/backup/backup.sh (fake pg_dump, real age)", () => {
  beforeAll(() => {
    work = mkdtempSync(path.join(os.tmpdir(), "zenith-backup-job-"));
    bin = path.join(work, "bin");
    fakeTools(bin);
    identity = path.join(work, "identity.txt");
    expect(spawnSync("age-keygen", ["-o", identity]).status).toBe(0);
    recipient = spawnSync("age-keygen", ["-y", identity], { encoding: "utf8" }).stdout.trim();
    expect(recipient).toMatch(/^age1/);
  });
  afterAll(() => { if (work) rmSync(work, { recursive: true, force: true }); });

  it("refuses without a recipient, exits 2 and writes nothing", () => {
    const dir = freshDir("norecip");
    const r = run(BACKUP, ["once"], { ZENITH_PLATFORM_DB_URL: url(), ZENITH_BACKUP_DIR: dir });
    expect(r.code).toBe(2);
    expect(r.out).toMatch(/No backup encryption recipient is configured.*Refusing to write an unencrypted backup/);
    expect(readdirSync(dir)).toEqual([]);
    expect(existsSync(path.join(work, "log/pg_dump.args")) && readFileSync(path.join(work, "log/pg_dump.args"), "utf8")).toBeFalsy();
  });

  it("refuses a private key or a non-age value where a recipient belongs", () => {
    const dir = freshDir("badrecip");
    const secret = readFileSync(identity, "utf8").split("\n").find((l) => l.startsWith("AGE-SECRET-KEY-"))!;
    for (const value of [secret, "ssh-ed25519", "not-a-key"]) {
      const r = run(BACKUP, ["once"], { ZENITH_PLATFORM_DB_URL: url(), ZENITH_BACKUP_DIR: dir, ZENITH_BACKUP_AGE_RECIPIENTS: value });
      expect(r.code, value).toBe(2);
      expect(r.out).not.toContain(secret);
    }
    const file = path.join(work, "recipients-with-secret.txt");
    writeFileSync(file, `${recipient}\n${secret}\n`);
    const r = run(BACKUP, ["once"], { ZENITH_PLATFORM_DB_URL: url(), ZENITH_BACKUP_DIR: dir, ZENITH_BACKUP_AGE_RECIPIENTS_FILE: file });
    expect(r.code).toBe(2);
    expect(r.out).toMatch(/PRIVATE age key/);
    expect(readdirSync(dir)).toEqual([]);
  });

  it("refuses when no database URL is configured", () => {
    const dir = freshDir("nourl");
    const r = run(BACKUP, ["once"], { ZENITH_BACKUP_DIR: dir, ZENITH_BACKUP_AGE_RECIPIENTS: recipient });
    expect(r.code).toBe(2);
    expect(r.out).toMatch(/ZENITH_PLATFORM_DB_URL \(or SUPABASE_DB_URL\)/);
  });

  it("streams pg_dump into age: ciphertext only, named, checksummed, with a manifest, and no credential anywhere", () => {
    const dir = freshDir("ok");
    const r = run(BACKUP, ["once"], { ZENITH_PLATFORM_DB_URL: `  ${url()}  `, ZENITH_BACKUP_DIR: dir, ZENITH_BACKUP_AGE_RECIPIENTS: `${recipient}, ${recipient}` });
    expect(r.code, r.out).toBe(0);
    const [name] = dumps(dir);
    expect(name).toMatch(NAME);
    const base = name!.replace(/\.dump\.age$/, "");
    expect(readdirSync(dir).sort()).toEqual([".last-success", name, `${name}.sha256`, `${base}.manifest.json`].sort());

    const bytes = readFileSync(path.join(dir, name!));
    expect(bytes.subarray(0, 21).toString()).toBe("age-encryption.org/v1");
    for (const needle of ["PGDMP", "platform.operations", CANARY, PASSWORD]) expect(bytes.includes(Buffer.from(needle)), needle).toBe(false);

    const digest = createHash("sha256").update(bytes).digest("hex");
    expect(readFileSync(path.join(dir, `${name}.sha256`), "utf8")).toBe(`${digest}  ${name}\n`);
    const manifest = JSON.parse(readFileSync(path.join(dir, `${base}.manifest.json`), "utf8")) as Record<string, unknown>;
    expect(manifest).toMatchObject({ format: "zenith-backup/v1", kind: "platform-postgres", file: name, sha256: digest, bytes: bytes.length, encryption: { tool: "age", recipients: 2 }, dump: { format: "custom" }, source: { label: "db.internal:6543/zenith" }, observedBeforeDump: { schemaVersion: null } });

    // Decrypts, with the offline identity, to exactly what pg_dump wrote.
    const plain = spawnSync("age", ["--decrypt", "--identity", identity, path.join(dir, name!)]);
    expect(plain.status).toBe(0);
    expect(plain.stdout.toString("latin1")).toBe(DUMP_BYTES);

    // pg_dump saw the connection only through libpq variables; argv carries no URL, user or password.
    const args = readFileSync(path.join(work, "log/pg_dump.args"), "utf8").split("\n").filter(Boolean);
    expect(args).toEqual(["--format=custom", "--no-owner", "--no-password", "--schema", "platform", "--schema", "agent", "--schema", "public", "--schema", "hosted"]);
    const env = readFileSync(path.join(work, "log/pg_dump.env"), "utf8");
    expect(env).toContain("PGHOST=db.internal\nPGPORT=6543\nPGUSER=zenith_admin\nPGDATABASE=zenith\nPGSSLMODE=require\n");
    expect(env).toContain(`PGPASSWORD_SHA=${createHash("sha256").update(PASSWORD).digest("hex").slice(0, 16)}`);

    for (const text of [r.out, ...readdirSync(dir).filter((f) => !f.endsWith(".age")).map((f) => readFileSync(path.join(dir, f), "utf8"))]) {
      expect(text).not.toContain(PASSWORD);
      expect(text).not.toContain(URL_PASSWORD);
      expect(text).not.toContain("zenith_admin");
    }
  });

  it("takes SUPABASE_DB_URL only when ZENITH_PLATFORM_DB_URL is unset (the application's precedence)", () => {
    const dir = freshDir("prec");
    expect(run(BACKUP, ["once"], { SUPABASE_DB_URL: url("supabase.host"), ZENITH_BACKUP_DIR: dir, ZENITH_BACKUP_AGE_RECIPIENTS: recipient }).code).toBe(0);
    expect(readFileSync(path.join(work, "log/pg_dump.env"), "utf8")).toContain("PGHOST=supabase.host\n");
    const dir2 = freshDir("prec2");
    expect(run(BACKUP, ["once"], { ZENITH_PLATFORM_DB_URL: url("platform.host"), SUPABASE_DB_URL: url("supabase.host"), ZENITH_BACKUP_DIR: dir2, ZENITH_BACKUP_AGE_RECIPIENTS: recipient }).code).toBe(0);
    expect(readFileSync(path.join(work, "log/pg_dump.env"), "utf8")).toContain("PGHOST=platform.host\n");
  });

  it("parses IPv6 hosts and honours ZENITH_BACKUP_SCHEMAS and a recipients file", () => {
    const dir = freshDir("v6");
    const file = path.join(work, "recipients.txt");
    writeFileSync(file, `# backup recipients\n${recipient}\n`);
    const r = run(BACKUP, ["once"], { ZENITH_PLATFORM_DB_URL: `postgresql://u:p@[::1]:5433/db`, ZENITH_BACKUP_DIR: dir, ZENITH_BACKUP_AGE_RECIPIENTS_FILE: file, ZENITH_BACKUP_SCHEMAS: "all" });
    expect(r.code, r.out).toBe(0);
    expect(readFileSync(path.join(work, "log/pg_dump.env"), "utf8")).toContain("PGHOST=::1\nPGPORT=5433\nPGUSER=u\nPGDATABASE=db\n");
    expect(readFileSync(path.join(work, "log/pg_dump.args"), "utf8")).not.toContain("--schema");
  });

  it("a failed pg_dump leaves no backup and no .partial behind", () => {
    const dir = freshDir("fail");
    const r = run(BACKUP, ["once"], { ZENITH_PLATFORM_DB_URL: url(), ZENITH_BACKUP_DIR: dir, ZENITH_BACKUP_AGE_RECIPIENTS: recipient, FAKE_PG_DUMP_FAIL: "1" });
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/pg_dump failed/);
    expect(readdirSync(dir)).toEqual([]);
  });

  it("prunes backups older than the retention window, keeps the keep-min newest even when they are old", () => {
    const dir = freshDir("retention");
    fabricate(dir, "20250101T000000Z", 40);
    fabricate(dir, "20250102T000000Z", 40);
    fabricate(dir, "20250103T000000Z", 40);
    fabricate(dir, "20250104T000000Z", 5); // inside the window
    fabricate(dir, "20250105T000000Z", 40);
    writeFileSync(path.join(dir, "unrelated.txt"), "not ours");
    const r = run(BACKUP, ["once"], { ZENITH_PLATFORM_DB_URL: url(), ZENITH_BACKUP_DIR: dir, ZENITH_BACKUP_AGE_RECIPIENTS: recipient, ZENITH_BACKUP_KEEP_MIN: "3", ZENITH_BACKUP_RETENTION_DAYS: "14" });
    expect(r.code, r.out).toBe(0);
    // newest three (new, 0105, 0104) are the keep-min floor; 0104 would also survive on age; 0101-0103 are expired.
    const kept = dumps(dir);
    expect(kept.slice(0, 2)).toEqual(["zenith-platform-20250104T000000Z.dump.age", "zenith-platform-20250105T000000Z.dump.age"]);
    expect(kept).toHaveLength(3);
    expect(existsSync(path.join(dir, "zenith-platform-20250101T000000Z.dump.age.sha256"))).toBe(false);
    expect(existsSync(path.join(dir, "zenith-platform-20250101T000000Z.manifest.json"))).toBe(false);
    expect(existsSync(path.join(dir, "unrelated.txt"))).toBe(true);
    expect(r.out).toMatch(/retention: kept 3, removed 3/);

    // With keep-min 5 nothing of the remaining three is touched, however old.
    const all = freshDir("keepmin");
    for (const d of ["01", "02", "03", "04"]) fabricate(all, `202501${d}T000000Z`, 400);
    expect(run(BACKUP, ["once"], { ZENITH_PLATFORM_DB_URL: url(), ZENITH_BACKUP_DIR: all, ZENITH_BACKUP_AGE_RECIPIENTS: recipient, ZENITH_BACKUP_KEEP_MIN: "5", ZENITH_BACKUP_RETENTION_DAYS: "1" }).code).toBe(0);
    expect(dumps(all)).toHaveLength(5);
  });

  it("rejects nonsense retention settings", () => {
    const dir = freshDir("badnums");
    for (const [k, v] of [["ZENITH_BACKUP_KEEP_MIN", "0"], ["ZENITH_BACKUP_RETENTION_DAYS", "two"], ["ZENITH_BACKUP_INTERVAL_SECONDS", "5"]]) {
      const r = run(BACKUP, ["once"], { ZENITH_PLATFORM_DB_URL: url(), ZENITH_BACKUP_DIR: dir, ZENITH_BACKUP_AGE_RECIPIENTS: recipient, [k!]: v });
      expect(r.code, `${k}=${v}`).toBe(2);
    }
  });

  it("uploads ciphertext and sidecars when ZENITH_BACKUP_S3_URI is set, and says so loudly when it cannot", () => {
    const dir = freshDir("s3");
    rmSync(path.join(work, "log/aws.calls"), { force: true });
    const r = run(BACKUP, ["once"], { ZENITH_PLATFORM_DB_URL: url(), ZENITH_BACKUP_DIR: dir, ZENITH_BACKUP_AGE_RECIPIENTS: recipient, ZENITH_BACKUP_S3_URI: "s3://bucket/zenith/", ZENITH_BACKUP_S3_ENDPOINT: "https://s3.example.test" });
    expect(r.code, r.out).toBe(0);
    const [name] = dumps(dir);
    const calls = readFileSync(path.join(work, "log/aws.calls"), "utf8").trim().split("\n");
    expect(calls).toEqual([
      `--endpoint-url https://s3.example.test s3 cp --only-show-errors ${dir}/${name} s3://bucket/zenith/${name}`,
      `--endpoint-url https://s3.example.test s3 cp --only-show-errors ${dir}/${name}.sha256 s3://bucket/zenith/${name}.sha256`,
      `--endpoint-url https://s3.example.test s3 cp --only-show-errors ${dir}/${name!.replace(".dump.age", ".manifest.json")} s3://bucket/zenith/${name!.replace(".dump.age", ".manifest.json")}`,
    ]);

    const failed = freshDir("s3fail");
    const f = run(BACKUP, ["once"], { ZENITH_PLATFORM_DB_URL: url(), ZENITH_BACKUP_DIR: failed, ZENITH_BACKUP_AGE_RECIPIENTS: recipient, ZENITH_BACKUP_S3_URI: "s3://bucket/zenith", FAKE_AWS_FAIL: "1" });
    expect(f.code).toBe(3);
    expect(dumps(failed)).toHaveLength(1); // the local backup is kept
    expect(existsSync(path.join(failed, ".last-success"))).toBe(false);

    if (has("aws")) return; // a real aws CLI on this host would be found; the refusal path needs a host without one
    const noCli = freshDir("s3nocli");
    const n = run(BACKUP, ["once"], { ZENITH_PLATFORM_DB_URL: url(), ZENITH_BACKUP_DIR: noCli, ZENITH_BACKUP_AGE_RECIPIENTS: recipient, ZENITH_BACKUP_S3_URI: "s3://bucket/zenith" }, { noAws: true });
    expect(n.code).toBe(3);
    expect(n.out).toMatch(/no aws CLI.*NOT offsite/);
  });

  it("health reports the age of the last success", () => {
    const dir = freshDir("health");
    expect(run(BACKUP, ["health"], { ZENITH_BACKUP_DIR: dir }).code).toBe(1);
    expect(run(BACKUP, ["once"], { ZENITH_PLATFORM_DB_URL: url(), ZENITH_BACKUP_DIR: dir, ZENITH_BACKUP_AGE_RECIPIENTS: recipient }).code).toBe(0);
    expect(run(BACKUP, ["health"], { ZENITH_BACKUP_DIR: dir }).code).toBe(0);
    const old = new Date(Date.now() - 3 * 3600_000);
    utimesSync(path.join(dir, ".last-success"), old, old);
    expect(run(BACKUP, ["health"], { ZENITH_BACKUP_DIR: dir, ZENITH_BACKUP_INTERVAL_SECONDS: "900" }).code).toBe(1);
  });

  describe("restore.sh refusals (before any database is touched)", () => {
    let dir: string, name: string;
    beforeAll(() => {
      dir = freshDir("restore");
      expect(run(BACKUP, ["once"], { ZENITH_PLATFORM_DB_URL: url(), ZENITH_BACKUP_DIR: dir, ZENITH_BACKUP_AGE_RECIPIENTS: recipient }).code).toBe(0);
      name = dumps(dir)[0]!;
    });
    const target = "postgres://restorer:pw@127.0.0.1:1/never";

    it("needs an identity and a target", () => {
      expect(run(RESTORE, [path.join(dir, name)], { ZENITH_RESTORE_DB_URL: target }).out).toMatch(/ZENITH_BACKUP_AGE_IDENTITY_FILE/);
      expect(run(RESTORE, [path.join(dir, name)], { ZENITH_BACKUP_AGE_IDENTITY_FILE: identity }).out).toMatch(/ZENITH_RESTORE_DB_URL/);
    });

    it("refuses a damaged backup by its sha256", () => {
      const copy = freshDir("restore-damaged");
      const bytes = readFileSync(path.join(dir, name));
      bytes[bytes.length - 10] ^= 0xff;
      writeFileSync(path.join(copy, name), bytes);
      writeFileSync(path.join(copy, `${name}.sha256`), readFileSync(path.join(dir, `${name}.sha256`)));
      const r = run(RESTORE, [path.join(copy, name)], { ZENITH_BACKUP_AGE_IDENTITY_FILE: identity, ZENITH_RESTORE_DB_URL: target });
      expect(r.code).toBe(2);
      expect(r.out).toMatch(/sha256 mismatch/);
      rmSync(path.join(copy, `${name}.sha256`));
      expect(run(RESTORE, [path.join(copy, name)], { ZENITH_BACKUP_AGE_IDENTITY_FILE: identity, ZENITH_RESTORE_DB_URL: target }).out).toMatch(/sidecar .* is missing/);
    });

    it("refuses an identity that cannot decrypt it", () => {
      const wrong = path.join(work, "wrong.txt");
      spawnSync("age-keygen", ["-o", wrong]);
      const r = run(RESTORE, ["latest"], { ZENITH_BACKUP_DIR: dir, ZENITH_BACKUP_AGE_IDENTITY_FILE: wrong, ZENITH_RESTORE_DB_URL: target });
      expect(r.code).toBe(2);
      expect(r.out).toMatch(/Could not decrypt/);
      expect(r.out).not.toContain("pw@");
    });
  });
});
