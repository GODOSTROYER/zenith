import { createHash } from "node:crypto";
import { closeSync, lstatSync, mkdirSync, openSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { GCP_CUSTOM_MACHINE_TARGET } from "./gcp-machine";
import type { CustomShapeTarget } from "./custom-discovery";

// One operator-owned queue per catalog deployment. A request cannot choose its path or project.
const TTL_MS = 7 * 24 * 3_600_000;
const MAX_PER_PROJECT = 256;
const MAX_PER_SCOPE = 128;
const MAX_ROWS = 8192;
const hash = (parts: string[]) => createHash("sha256").update(JSON.stringify(parts)).digest("hex");

export const customQueuePath = (dir: string) => resolve(dir, "custom-requests.sqlite");

function openQueue(path: string) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  try { closeSync(openSync(path, "wx", 0o600)); }
  catch (err) { if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err; }
  if (!lstatSync(path).isFile()) throw Error("Invalid custom queue file.");
  const db = new DatabaseSync(path);
  try {
    db.exec("PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=750; BEGIN IMMEDIATE");
    const application = db.prepare("PRAGMA application_id").get()?.application_id;
    if (application !== 0x5a435151 && (application !== 0 || db.prepare("SELECT 1 FROM sqlite_master LIMIT 1").get())) {
      throw Error("Configured custom queue is a different database.");
    }
    if (application === 0) db.exec(`CREATE TABLE custom_interest(
        scope TEXT NOT NULL, project TEXT NOT NULL, region TEXT NOT NULL, target TEXT NOT NULL,
        expires INTEGER NOT NULL, PRIMARY KEY(scope,project,target)
      ) WITHOUT ROWID;
      CREATE INDEX custom_interest_by_region ON custom_interest(project,region,expires);
      PRAGMA application_id=1514361169;`);
    db.exec("COMMIT");
    return db;
  } catch (error) { db.close(); throw error; }
}

/** Idempotent, bounded and local. Cloud credentials belong to the scheduled collector. */
export function queueCustomShapes(path: string, workspace: string, environment: string, targets: readonly CustomShapeTarget[], now: number): number {
  if (!Number.isFinite(now) || targets.length > 128) throw Error("Invalid custom discovery batch.");
  if (!targets.length) return 0;
  const scope = hash([workspace, environment]);
  const db = openQueue(path);
  try {
    db.exec("BEGIN IMMEDIATE");
    db.prepare("DELETE FROM custom_interest WHERE expires <= ?").run(now);
    const exists = db.prepare("SELECT 1 FROM custom_interest WHERE scope=? AND project=? AND target=?");
    const put = db.prepare("INSERT INTO custom_interest VALUES (?,?,?,?,?) ON CONFLICT(scope,project,target) DO UPDATE SET expires=excluded.expires");
    let total = Number(db.prepare("SELECT count(*) AS n FROM custom_interest").get()?.n);
    let owned = Number(db.prepare("SELECT count(*) AS n FROM custom_interest WHERE scope=?").get(scope)?.n);
    const counts = new Map<string, number>();
    const hasTarget = db.prepare("SELECT 1 FROM custom_interest WHERE project=? AND target=? LIMIT 1");
    let accepted = 0;
    for (const { project, zone, instanceType } of targets) {
      const target = zone + "/" + instanceType;
      const region = GCP_CUSTOM_MACHINE_TARGET.exec(target)?.[1];
      if (!region || !/^[a-z0-9][a-z0-9-]{1,127}$/.test(project)) throw Error("Invalid native custom lookup.");
      if (!exists.get(scope, project, target)) {
        if (total >= MAX_ROWS || owned >= MAX_PER_SCOPE) continue;
        const count = counts.get(project) ?? Number(db.prepare("SELECT count(DISTINCT target) AS n FROM custom_interest WHERE project=?").get(project)?.n);
        const known = !!hasTarget.get(project, target);
        if (!known && count >= MAX_PER_PROJECT) continue;
        counts.set(project, count + (known ? 0 : 1));
        total++; owned++;
      }
      put.run(scope, project, region, target, now + TTL_MS);
      accepted++;
    }
    db.exec("COMMIT");
    return accepted;
  } finally { db.close(); }
}

export function desiredCustomShapes(path: string, project: string, regions: readonly string[], now: number): string[] {
  const db = openQueue(path);
  try {
    const approved = new Set(regions);
    const rows = db.prepare("SELECT DISTINCT region,target FROM custom_interest WHERE project=? AND expires>? ORDER BY region,target").iterate(project, now);
    const targets: string[] = [];
    for (const row of rows) {
      if (typeof row.region !== "string" || !approved.has(row.region)) continue;
      if (typeof row.target !== "string" || GCP_CUSTOM_MACHINE_TARGET.exec(row.target)?.[1] !== row.region) throw Error("Invalid queued custom target.");
      targets.push(row.target);
      if (targets.length > MAX_PER_PROJECT) throw Error("Custom queue exceeds project capacity.");
    }
    return targets;
  } finally { db.close(); }
}
