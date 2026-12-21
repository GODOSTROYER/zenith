/**
 * The recovery runbook's platform pg_dump (src/lib/ops/recovery/backup.ts) encrypted with age: the policy (production
 * refuses plaintext unless explicitly overridden), the streamed pg_dump | age capture (a fake pg_dump, the real age),
 * and the restore side decrypting before pg_restore. Real PostgreSQL coverage is tests/ops/recovery-rehearsal.test.ts
 * and scripts/ops/backup-restore-drill.sh.
 */
import { spawnSync } from "node:child_process";
import { chmod, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PlatformDb } from "@/lib/controlplane/types";
import { captureBackup, type BackupOptions } from "@/lib/ops/recovery/backup";
import { encryptionPolicyFromEnv, resolveEncryption } from "@/lib/ops/recovery/encryption";
import { MANIFEST_FILE, verifyBackupDirectory } from "@/lib/ops/recovery/manifest";
import { execRunner, toolsFromEnv, type CommandRunner, type Tools } from "@/lib/ops/recovery/process";
import { runRestore } from "@/lib/ops/recovery/restore";

const hasAge = process.platform !== "win32" && spawnSync("sh", ["-c", "command -v age && command -v age-keygen"]).status === 0;
const PLAINTEXT = "PGDMP\u0001fake custom archive: CREATE TABLE platform.operations; canary-9d1e\n";
const PASSWORD = "pw-never-in-argv";

describe("encryption policy", () => {
  it("reads recipients (comma/space separated), the file, NODE_ENV and the explicit override", () => {
    expect(encryptionPolicyFromEnv({})).toEqual({ production: false, allowUnencrypted: false });
    expect(encryptionPolicyFromEnv({ ZENITH_BACKUP_AGE_RECIPIENTS: " age1aaaaaaaaaaaaaaaaaaaaaaaa, age1bbbbbbbbbbbbbbbbbbbbbbbb  age1cccccccccccccccccccccccc", NODE_ENV: "production" }))
      .toEqual({ encryption: { recipients: ["age1aaaaaaaaaaaaaaaaaaaaaaaa", "age1bbbbbbbbbbbbbbbbbbbbbbbb", "age1cccccccccccccccccccccccc"] }, production: true, allowUnencrypted: false });
    expect(encryptionPolicyFromEnv({ ZENITH_BACKUP_AGE_RECIPIENTS_FILE: "/run/secrets/recipients", ZENITH_BACKUP_ALLOW_UNENCRYPTED: "1" }))
      .toEqual({ encryption: { recipients: [], recipientsFile: "/run/secrets/recipients" }, production: false, allowUnencrypted: true });
  });

  it("production refuses a plaintext dump unless overridden; elsewhere plaintext stays the default", () => {
    expect(() => resolveEncryption({ production: true })).toThrow(/Refusing to write an unencrypted database dump in production/);
    expect(resolveEncryption({ production: true, allowUnencrypted: true })).toBeUndefined();
    expect(resolveEncryption({ production: false })).toBeUndefined();
  });

  it("rejects a private key, a non-age value or a relative recipients file", () => {
    expect(() => resolveEncryption({ encryption: { recipients: ["AGE-SECRET-KEY-1QQQQ"] } })).toThrow(/PRIVATE age key/);
    expect(() => resolveEncryption({ encryption: { recipients: ["ssh-ed25519"] } })).toThrow(/not an age public key/);
    expect(() => resolveEncryption({ encryption: { recipients: [], recipientsFile: "recipients.txt" } })).toThrow(/absolute/);
  });
});

describe.skipIf(!hasAge)("captureBackup with age (fake pg_dump, real age)", () => {
  let work: string, identity: string, recipient: string, tools: Tools;
  const queries: string[] = [];

  /** Enough of a PlatformDb for captureBackup: one schema, an exported snapshot, no counted tables. */
  const fakeDb = (): PlatformDb => {
    const query = async (sql: string): Promise<unknown[]> => {
      queries.push(sql);
      if (sql.includes("information_schema.schemata")) return [{ schema_name: "platform" }];
      if (sql.includes("pg_export_snapshot")) return [{ id: "00000003-0000001B-1", at: "2026-12-09T12:00:00.000Z" }];
      if (sql.includes("server_version")) return [{ v: "17.12" }];
      if (sql.includes("schema_migrations")) return [{ v: 63 }];
      if (sql.includes("current_recovery_epoch")) return [{ e: 0 }];
      if (sql.includes("to_regclass")) return [{ ok: false }];
      return [];
    };
    return { kind: "postgres", query, tx: async (fn: (tx: unknown) => unknown) => fn({ query }), close: async () => undefined } as unknown as PlatformDb;
  };

  const options = (outDir: string, over: Partial<BackupOptions> = {}): BackupOptions => ({
    outDir, platformUrl: `postgres://admin:${PASSWORD}@db.internal:5432/zenith`,
    product: { kind: "not_applicable", note: "test" }, hosted: { kind: "not_applicable", note: "test" }, keys: [], ...over,
  });

  beforeAll(async () => {
    work = await mkdtemp(path.join(os.tmpdir(), "zenith-dump-enc-"));
    identity = path.join(work, "identity.txt");
    expect(spawnSync("age-keygen", ["-o", identity]).status).toBe(0);
    recipient = spawnSync("age-keygen", ["-y", identity], { encoding: "utf8" }).stdout.trim();
    const fake = path.join(work, "pg_dump");
    // Writes to --file when given, else to stdout; records argv and whether a password reached it via the environment.
    await writeFile(fake, `#!/usr/bin/env bash
printf '%s\\n' "$@" > "${work}/pg_dump.args"
[ -n "$PGPASSWORD" ] && echo set > "${work}/pg_dump.pw"
[ -n "\${FAKE_FAIL:-}" ] && { echo "boom" >&2; exit 4; }
out=
while [ $# -gt 0 ]; do [ "$1" = --file ] && out=$2; shift; done
emit() { printf '${PLAINTEXT.replace("\u0001", "\\001").replace("\n", "\\n")}'; }
if [ -n "$out" ]; then emit > "$out"; else emit; fi
`);
    await chmod(fake, 0o755);
    tools = { ...toolsFromEnv({}), pgDump: fake };
  });
  afterAll(async () => { if (work) await rm(work, { recursive: true, force: true }); });

  it("streams the dump into age: database.dump.age only, ciphertext, decryptable, and the manifest verifies", async () => {
    const out = path.join(work, "enc");
    const manifest = await captureBackup({ db: fakeDb(), run: execRunner, tools }, options(out, { encryption: { recipients: [recipient] }, production: true }));
    expect((await readdir(out)).sort()).toEqual([MANIFEST_FILE, "database.dump.age"].sort());
    const bytes = await readFile(path.join(out, "database.dump.age"));
    expect(bytes.subarray(0, 21).toString()).toBe("age-encryption.org/v1");
    for (const needle of ["PGDMP", "platform.operations", "canary-9d1e"]) expect(bytes.includes(Buffer.from(needle)), needle).toBe(false);
    const plain = spawnSync("age", ["--decrypt", "--identity", identity, path.join(out, "database.dump.age")]);
    expect(plain.stdout.toString("latin1")).toBe(PLAINTEXT);

    const platform = manifest.components.find((c) => c.id === "platform")!;
    expect(platform.files.map((f) => f.path)).toEqual(["database.dump.age"]);
    expect(platform.facts).toMatchObject({ encryption: "age", ageRecipients: 1, schemas: "platform" });
    expect(platform.note).toMatch(/ZENITH_BACKUP_AGE_IDENTITY_FILE/);
    expect(await verifyBackupDirectory(out)).toMatchObject({ ok: true });

    const args = (await readFile(path.join(work, "pg_dump.args"), "utf8")).split("\n");
    expect(args).toContain("--format=custom");
    expect(args).toContain("--snapshot=00000003-0000001B-1");
    expect(args).not.toContain("--file");
    expect(args.join(" ")).not.toContain(PASSWORD);
    expect(await readFile(path.join(work, "pg_dump.pw"), "utf8")).toBe("set\n");
    expect(await readFile(path.join(out, MANIFEST_FILE), "utf8")).not.toContain(PASSWORD);
  });

  it("production refuses a plaintext dump before writing anything", async () => {
    const out = path.join(work, "refused");
    await expect(captureBackup({ db: fakeDb(), run: execRunner, tools }, options(out, { production: true }))).rejects.toMatchObject({ code: "refused" });
    await expect(readdir(out)).rejects.toThrow();
  });

  it("the explicit override writes a plaintext dump and says so in the manifest", async () => {
    const out = path.join(work, "override");
    const manifest = await captureBackup({ db: fakeDb(), run: execRunner, tools }, options(out, { production: true, allowUnencrypted: true }));
    expect((await readFile(path.join(out, "database.dump"), "latin1"))).toBe(PLAINTEXT);
    const platform = manifest.components.find((c) => c.id === "platform")!;
    expect(platform.facts.encryption).toBe("none");
    expect(platform.note).toMatch(/UNENCRYPTED/);
  });

  it("a failing pg_dump or a missing age leaves no ciphertext behind", async () => {
    const failing: Tools = { ...tools, pgDump: path.join(work, "pg_dump-failing") };
    await writeFile(failing.pgDump, `#!/usr/bin/env bash\nFAKE_FAIL=1 exec "${tools.pgDump}" "$@"\n`);
    await chmod(failing.pgDump, 0o755);
    const out = path.join(work, "dumpfail");
    await expect(captureBackup({ db: fakeDb(), run: execRunner, tools: failing }, options(out, { encryption: { recipients: [recipient] } }))).rejects.toMatchObject({ code: "tool_failed", message: expect.stringMatching(/pg_dump failed \(exit 4\)/) });
    expect(await readdir(out)).toEqual([]);
    const noAge = path.join(work, "noage");
    await expect(captureBackup({ db: fakeDb(), run: execRunner, tools: { ...tools, age: path.join(work, "missing-age") } }, options(noAge, { encryption: { recipients: [recipient] } }))).rejects.toMatchObject({ code: "tool_unavailable" });
    expect(await readdir(noAge)).toEqual([]);
  });

  describe("restore of an encrypted dump", () => {
    let backupDir: string;
    beforeAll(async () => {
      backupDir = path.join(work, "for-restore");
      await captureBackup({ db: fakeDb(), run: execRunner, tools }, options(backupDir, { encryption: { recipients: [recipient] } }));
    });
    const target = { query: async () => [], close: async () => undefined };
    const restoreOptions = (name: string) => ({
      backupDir, targetUrl: "postgres://u:pw@127.0.0.1:5432/target", runId: `enc-${name}`, actor: "operator:a", reason: "encrypted restore test",
      confirmCustomerState: true, keysAvailable: [], reportFile: path.join(work, `report-${name}.json`),
    });

    it("refuses without the age identity, before the target is opened", async () => {
      const report = await runRestore({ run: execRunner, tools, env: {}, openTarget: () => { throw new Error("must not open"); } }, restoreOptions("noid"));
      expect(report.ok).toBe(false);
      expect(report.steps.at(-1)).toMatchObject({ id: "keys", status: "refused", detail: expect.stringMatching(/ZENITH_BACKUP_AGE_IDENTITY_FILE/) });
    });

    it("decrypts with the identity into a private scratch file that pg_restore reads and that is removed afterwards", async () => {
      const seen: { list?: string; file?: string } = {};
      const run: CommandRunner = async (file, args, opts) => {
        if (args[0] === "--decrypt") return execRunner(file, args, opts);
        if (args[0] === "--list") { seen.file = args[1]; seen.list = await readFile(args[1]!, "latin1"); return { code: 0, stdout: "220; 1259 25093 TABLE platform t postgres", stderr: "" }; }
        return { code: 1, stdout: "", stderr: "stop here" };
      };
      const report = await runRestore({ run, tools, env: { ZENITH_BACKUP_AGE_IDENTITY_FILE: identity }, openTarget: async () => target as never }, restoreOptions("withid"));
      expect(seen.list).toBe(PLAINTEXT);
      expect(path.basename(seen.file!)).toBe("database.dump");
      expect(path.dirname(seen.file!)).not.toBe(backupDir);
      await expect(readFile(seen.file!)).rejects.toThrow();
      expect(report.ok).toBe(false); // the fake pg_restore stopped it; the point is what it was given
    });
  });
});
