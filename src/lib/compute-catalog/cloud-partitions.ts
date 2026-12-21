import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { gcpMachineResource } from "./gcp-machine";
import { normalizeComputeSnapshots, validatePagination } from "./normalize";
import { object, source, text, type ObjectValue } from "./normalize-common";
import { gcpMachineRows } from "./normalize-gcp";
import type { NormalizeComputeOptions, RawComputeSnapshot } from "./types";

type Page = Omit<RawComputeSnapshot, "data"> & { data: ObjectValue };
type Projection = { skeleton: Page; bodies: Map<string, ObjectValue>; singleton: boolean; unlocated: number };
function projectPage(snapshot: RawComputeSnapshot, selected: Set<string> | undefined): Projection {
  const raw = object(snapshot.data);
  if (raw.error || (Array.isArray(raw.unreachables) && raw.unreachables.length)) throw Error("Cloud inventory includes an error or unreachable scopes.");
  const isMachine = snapshot.kind === "gcp_machine_types";
  const field = isMachine ? "items" : snapshot.kind === "gcp_skus" ? "skus" : snapshot.kind === "azure_resource_skus" ? "value" : "Items";
  const key = snapshot.kind.startsWith("gcp_") ? "nextPageToken" : (field === "Items" ? "NextPageLink" : "nextLink");
  const empty: ObjectValue = { [field]: [], ...(raw[key] === undefined ? {} : { [key]: raw[key] }) };
  const skeleton = { ...snapshot, sha256: source(snapshot).sha256, data: empty };
  const bodies = new Map<string, ObjectValue>();
  let unlocated = 0;
  const include = (region: string) => (!selected || selected.has(region)) && (!snapshot.region || region === snapshot.region);
  const append = (region: string, row: ObjectValue) => {
    if (!include(region)) return;
    const body = bodies.get(region) ?? { ...empty, [field]: [] };
    (body[field] as ObjectValue[]).push(row);
    bodies.set(region, body);
  };
  if (isMachine) {
    const single = gcpMachineResource(snapshot.url, raw);
    for (const { machine, zone } of gcpMachineRows(snapshot)) {
      const region = zone?.match(/^(.+\d)-[a-z]$/)?.[1];
      if (!region) { unlocated++; continue; }
      if (snapshot.region && region !== snapshot.region) throw Error("GCP machine region does not match its snapshot scope.");
      if (single && include(region)) bodies.set(region, raw);
      else append(region, { ...machine, zone });
    }
    return { skeleton, bodies, singleton: !!single, unlocated };
  }
  const values = raw[field];
  if (!Array.isArray(values)) throw Error("Cloud snapshot is missing its native row collection.");
  for (const value of values) {
    const row = object(value);
    if (field === "Items") {
      const region = text(row.armRegionName);
      if (!region) { unlocated++; continue; }
      if (snapshot.region && region !== snapshot.region) throw Error("Azure retail region does not match its snapshot scope.");
      append(region, row);
    } else {
      const locationField = field === "value" ? "locations" : "serviceRegions";
      const locations = row[locationField];
      if (!Array.isArray(locations) || !locations.length) { unlocated++; continue; }
      for (const region of new Set(locations)) {
        if (typeof region === "string" && include(region)) append(region, { ...row, [locationField]: [region] });
      }
    }
  }
  return { skeleton, bodies, singleton: false, unlocated };
}

/** Verify every native page and original continuation chain, then normalize one regional projection at a time. */
export async function* importCloudRegions(pages: AsyncIterable<RawComputeSnapshot>, requested: string[] | undefined, options: NormalizeComputeOptions, joinLimit: number) {
  const directory = await mkdtemp(join(tmpdir(), "zenith-compute-partitions-"));
  let db: DatabaseSync | undefined;
  try {
    db = new DatabaseSync(join(directory, "regions.sqlite"));
    db.exec("PRAGMA journal_mode=OFF; PRAGMA synchronous=OFF; CREATE TABLE parts(region TEXT,page INTEGER,body TEXT,bytes INTEGER,PRIMARY KEY(region,page)) WITHOUT ROWID");
    const insert = db.prepare("INSERT INTO parts VALUES(?,?,?,?)");
    const selected = requested ? new Set(requested) : undefined;
    const regions = new Set(requested);
    const metadata: Page[] = [], singletons = new Set<number>();
    let unlocated = 0;
    for await (const snapshot of pages) {
      if (Date.parse(snapshot.retrievedAt) > Date.parse(options.generatedAt)) throw Error("Snapshot retrieval cannot be later than catalog generation.");
      const projected = projectPage(snapshot, selected);
      const page = metadata.push(projected.skeleton) - 1;
      if (projected.singleton) singletons.add(page);
      unlocated += projected.unlocated;
      for (const [region, body] of projected.bodies) {
        regions.add(region);
        if (regions.size > 1000) throw Error("Cloud archive exceeds the supported regional scope.");
        const data = JSON.stringify(body);
        insert.run(region, page, data, Buffer.byteLength(data));
      }
    }
    validatePagination(metadata);
    if (!regions.size) throw Error("Cloud archive has no regional inventory or price scopes.");
    const total = db.prepare("SELECT sum(bytes) AS bytes FROM parts WHERE region=?");
    const select = db.prepare("SELECT page,body FROM parts WHERE region=? ORDER BY page");
    for (const region of [...regions].sort()) {
      if (Number(total.get(region)?.bytes ?? 0) > joinLimit) throw Error("Cloud regional join exceeds the in-memory import limit.");
      const projected = new Map<number, ObjectValue>();
      for (const row of select.iterate(region)) projected.set(Number(row.page), object(JSON.parse(String(row.body))));
      // Empty native pages carry their original cursor and digest. Single-resource GETs have no cursor.
      const pages = metadata.flatMap((page, i) => {
        const body = projected.get(i);
        return body ? [{ ...page, data: body }] : singletons.has(i) ? [] : [page];
      });
      if (!pages.length) continue;
      const catalog = normalizeComputeSnapshots(pages, options);
      for (const scope of catalog.coverage) {
        scope.regions = scope.regions.filter(r => r === region);
        if (unlocated) scope.warnings.push(`${unlocated} native records had no usable region for the regional join.`);
      }
      yield catalog;
    }
  } finally { db?.close(); await rm(directory, { recursive: true, force: true }); }
}
