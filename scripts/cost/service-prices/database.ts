import { randomUUID } from "node:crypto";
import { mkdir, open, rename, rm, stat } from "node:fs/promises";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Provider, Tariff } from "./native";

/** One immutable provider/service snapshot per path. Publish only a complete scan. */
export async function publishTariffs(path: string, provider: Provider, service: string | undefined, rows: AsyncIterable<Tariff>) {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const lock = new DatabaseSync(path + ".sync-lock.sqlite");
  const tmp = path + "." + randomUUID() + ".tmp";
  let db: DatabaseSync | undefined;
  let count = 0;
  try {
    lock.exec("BEGIN IMMEDIATE");
    const prior = await stat(path).catch(error => {
      if (error.code === "ENOENT") return null;
      throw error;
    });
    if (prior) {
      const existing = new DatabaseSync(path, { readOnly: true });
      try {
        const source = existing.prepare("SELECT provider, service_filter FROM snapshot").get();
        if (source?.provider !== provider || source?.service_filter !== (service ?? null)) throw Error("Existing database belongs to another provider or service scope.");
      } finally { existing.close(); }
    }
    await (await open(tmp, "wx", 0o600)).close();
    db = new DatabaseSync(tmp);
    db.exec("PRAGMA journal_mode=DELETE; CREATE TABLE snapshot(provider TEXT NOT NULL, service_filter TEXT, completed_at TEXT, rate_count INTEGER); CREATE TABLE rates(id INTEGER PRIMARY KEY, service TEXT NOT NULL, sku TEXT NOT NULL, source TEXT NOT NULL, retrieved_at TEXT NOT NULL, regions TEXT NOT NULL, native TEXT NOT NULL); CREATE TABLE locations(region TEXT NOT NULL, rate INTEGER NOT NULL, PRIMARY KEY(region,rate)) WITHOUT ROWID; BEGIN;");
    const add = db.prepare("INSERT INTO rates(service,sku,source,retrieved_at,regions,native) VALUES(?,?,?,?,?,?)");
    const location = db.prepare("INSERT INTO locations VALUES(?,?)");
    for await (const row of rows) {
      if (service && service !== row.service) throw Error("Price source returned a different service.");
      const { lastInsertRowid } = add.run(row.service, row.sku, row.source, row.retrievedAt, JSON.stringify(row.regions), JSON.stringify(row.native));
      for (const region of new Set(row.regions)) location.run(region, lastInsertRowid);
      if (++count % 10_000 === 0) db.exec("COMMIT; BEGIN;");
    }
    if (!count) throw Error("Price source returned no rows.");
    db.exec("COMMIT; CREATE INDEX rates_service_sku ON rates(service,sku); CREATE INDEX rates_sku ON rates(sku);");
    const completedAt = new Date().toISOString();
    db.prepare("INSERT INTO snapshot VALUES(?,?,?,?)").run(provider, service ?? null, completedAt, count);
    db.close(); db = undefined;
    await rename(tmp, path);
    return { provider, service: service ?? null, completedAt, rates: count };
  } finally {
    db?.close();
    lock.close();
    await rm(tmp, { force: true });
    await rm(tmp + "-journal", { force: true });
  }
}
export function queryTariffs(path: string, filter: { service?: string; sku?: string; region?: string; limit?: number; afterId?: number }) {
  const limit = filter.limit ?? 50;
  const after = filter.afterId ?? 0;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 500 || !Number.isSafeInteger(after) || after < 0) throw Error("Invalid query limit or cursor.");
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const snapshot = db.prepare("SELECT * FROM snapshot").get();
    const where = ["r.id > ?"];
    const args: (string | number)[] = [after];
    if (filter.region) { where.push("r.id IN (SELECT rate FROM locations WHERE region=?)"); args.push(filter.region); }
    if (filter.service) { where.push("r.service=?"); args.push(filter.service); }
    if (filter.sku) { where.push("r.sku=?"); args.push(filter.sku); }
    const results = db.prepare("SELECT r.* FROM rates r WHERE " + where.join(" AND ") + " ORDER BY r.id LIMIT ?").all(...args, limit + 1);
    const rows = results.slice(0, limit).map(r => ({ id: Number(r.id), service: String(r.service), sku: String(r.sku), source: String(r.source), retrieved_at: String(r.retrieved_at), regions: JSON.parse(String(r.regions)) as string[], native: JSON.parse(String(r.native)) as Record<string, unknown> }));
    return { snapshot, rows, nextAfterId: results.length > limit ? Number(results[limit - 1]!.id) : null };
  } finally { db.close(); }
}
