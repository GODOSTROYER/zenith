/** A versioned SQLite file built off-path and published by one rename. */
import { randomUUID } from "node:crypto";
import { mkdir, open, rename, rm } from "node:fs/promises";
import { dirname } from "node:path";
import { z } from "zod";
import { DatabaseSync } from "node:sqlite";
import { CoverageAccumulator, hasNativeListPrice, type CatalogHeader, type RefreshCoverage } from "./coverage";
import { MAX_INDEXED_OFFERS, parseIndexedComputeCatalog } from "./store";
import type { ComputeCatalog, ComputeOffer, ComputeProvider, NormalizeComputeOptions } from "./types";

const FORMAT_VERSION = 1;
interface StoredOffer extends Omit<ComputeOffer, "specSource" | "offeringSource" | "price"> {
  specSource: number;
  offeringSource?: number;
  price: (Omit<NonNullable<ComputeOffer["price"]>, "source"> & { source: number }) | null;
}

const count = z.number().int().min(0).max(MAX_INDEXED_OFFERS);
const timestamp = z.string().datetime({ offset: true });
const ReportSchema = z.object({
  version: z.string().min(1).max(256), generatedAt: timestamp,
  regions: z.array(z.object({
    provider: z.enum(["aws", "gcp", "azure"]), region: z.string().min(1).max(256),
    offers: count, priced: count, offered: count, offeredAndPriced: count,
    oldestPriceAt: timestamp.nullable(), newestPriceAt: timestamp.nullable(),
  }).strict()).max(3000),
}).strict();

/** Read coverage from the same atomic file as the rows, without materializing the offers. */
export function readIndexedCoverage(path: string): RefreshCoverage {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    db.exec("PRAGMA trusted_schema=OFF; PRAGMA query_only=ON");
    const meta = db.prepare("SELECT format, coverage FROM metadata").get();
    if (meta?.format !== FORMAT_VERSION || typeof meta.coverage !== "string") throw new Error("Unrecognized indexed compute catalog coverage.");
    return ReportSchema.parse(JSON.parse(meta.coverage));
  } finally { db.close(); }
}

function openCatalog(path: string): DatabaseSync {
  const db = new DatabaseSync(path, { readOnly: true });
  try { db.exec("PRAGMA trusted_schema=OFF; PRAGMA query_only=ON"); return db; }
  catch (error) { db.close(); throw error; }
}

function readHeader(db: DatabaseSync): CatalogHeader {
  const meta = db.prepare("SELECT format, header FROM metadata").get();
  if (meta?.format !== FORMAT_VERSION || typeof meta.header !== "string") throw new Error("Unrecognized indexed compute catalog.");
  const header = JSON.parse(meta.header) as CatalogHeader;
  if (!Array.isArray(header.sources) || header.sources.length > 100_000) throw new Error("Invalid indexed catalog evidence.");
  return header;
}

function readOffers(db: DatabaseSync, header: CatalogHeader, selection?: { provider: ComputeProvider; region: string }): ComputeOffer[] {
  const offers: ComputeOffer[] = [];
  const rows = selection
    ? db.prepare("SELECT data FROM offers WHERE provider=? AND region=? ORDER BY id").iterate(selection.provider, selection.region)
    : db.prepare("SELECT data FROM offers ORDER BY id").iterate();
  for (const row of rows) {
    if (offers.length >= MAX_INDEXED_OFFERS || typeof row.data !== "string") throw new Error("Invalid indexed offer data or count.");
    const value = JSON.parse(row.data) as StoredOffer;
    const { offeringSource, ...rest } = value;
    if (offeringSource !== undefined && (!Number.isInteger(offeringSource) || !header.sources[offeringSource])) throw Error("Invalid indexed offering source.");
    offers.push({ ...rest, ...(offeringSource === undefined ? {} : { offeringSource: header.sources[offeringSource]! }), specSource: header.sources[value.specSource]!,
      price: value.price ? { ...value.price, source: header.sources[value.price.source]! } : null });
  }
  return offers;
}

export function readIndexedCatalog(path: string): ComputeCatalog {
  const db = openCatalog(path);
  try {
    const header = readHeader(db);
    return parseIndexedComputeCatalog({ ...header, offers: readOffers(db, header) });
  } finally { db.close(); }
}

/** Pin one immutable snapshot while composing tariffs one region at a time. */
export function* indexedProviderRegions(path: string, provider: ComputeProvider): Generator<{ region: string; offers: ComputeOffer[] }> {
  const db = openCatalog(path);
  try {
    const header = readHeader(db);
    const scope = header.coverage.find(c => c.provider === provider);
    for (const region of scope?.regions ?? []) {
      const offers = readOffers(db, header, { provider, region });
      const coverage = [{ ...scope, regions: [region], offerCount: offers.length, pricedOfferCount: offers.filter(hasNativeListPrice).length }];
      const catalog = parseIndexedComputeCatalog({ ...header, offers, coverage });
      yield { region, offers: catalog.offers };
    }
  } finally { db.close(); }
}

/** Keeps each validated import partition in memory only until its transaction writes its rows. */
export async function publishIndexedCatalog(
  parts: AsyncIterable<ComputeCatalog> | Iterable<ComputeCatalog>, path: string,
  options: NormalizeComputeOptions, checkCoverage?: (coverage: RefreshCoverage) => void,
): Promise<RefreshCoverage> {
  const candidate = path + "." + randomUUID() + ".tmp";
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  await (await open(candidate, "wx", 0o600)).close();
  let db: DatabaseSync | undefined;
  try {
    db = new DatabaseSync(candidate);
    db.exec(`PRAGMA trusted_schema=OFF; PRAGMA page_size=4096; PRAGMA max_page_count=524288;
      PRAGMA synchronous=FULL; PRAGMA journal_mode=DELETE;
      CREATE TABLE metadata(format INTEGER NOT NULL, header TEXT NOT NULL, coverage TEXT NOT NULL);
      CREATE TABLE offers(id TEXT PRIMARY KEY, provider TEXT NOT NULL, region TEXT NOT NULL,
        zone TEXT NOT NULL, kind TEXT NOT NULL, data TEXT NOT NULL, UNIQUE(provider,region,zone,kind)) WITHOUT ROWID;
      BEGIN IMMEDIATE`);
    const add = db.prepare("INSERT INTO offers(id,provider,region,zone,kind,data) VALUES(?,?,?,?,?,?)");
    const coverage = new CoverageAccumulator(options);
    let count = 0;
    for await (const part of parts) {
      const catalog = parseIndexedComputeCatalog(part);
      if (part.version !== options.version || part.generatedAt !== options.generatedAt) throw new Error("Indexed catalog partitions must belong to the same version.");
      coverage.add(catalog);
      count += catalog.offers.length;
      if (count > MAX_INDEXED_OFFERS) throw new Error("Indexed catalog exceeds the offer count limit.");
      for (const offer of catalog.offers) {
        const { offeringSource, ...rest } = offer;
        const compact: StoredOffer = { ...rest, ...(offeringSource ? { offeringSource: coverage.sourceId(offeringSource) } : {}), specSource: coverage.sourceId(offer.specSource),
          price: offer.price ? { ...offer.price, source: coverage.sourceId(offer.price.source) } : null };
        add.run(offer.id, offer.provider, offer.region, offer.zone ?? "", offer.instanceType, JSON.stringify(compact));
      }
    }
    const header = coverage.header();
    if (!header.sources.length || !header.coverage.length) throw new Error("Cannot publish an indexed catalog without provider evidence.");
    // Validate the merged header independently of the potentially large offer set.
    parseIndexedComputeCatalog({ ...header, coverage: header.coverage.map(c => ({ ...c, offerCount: 0, pricedOfferCount: 0 })), offers: [] });
    const report = coverage.report();
    db.prepare("INSERT INTO metadata VALUES (?,?,?)").run(FORMAT_VERSION, JSON.stringify(header), JSON.stringify(report));
    checkCoverage?.(report);
    db.exec("COMMIT");
    db.close();
    db = undefined;
    await rename(candidate, path);
    return report;
  } finally {
    try { db?.close(); }
    finally { await rm(candidate, { force: true }); await rm(candidate + "-journal", { force: true }); }
  }
}
