import { Readable } from "node:stream";
import { parse } from "csv-parse";

export type Provider = "aws" | "gcp" | "azure";
export interface Tariff {
  service: string;
  sku: string;
  regions: string[];
  source: string;
  retrievedAt: string;
  native: Record<string, unknown>;
}
export interface PriceSourceOptions {
  provider: Provider;
  service?: string;
  gcpProject?: string;
  gcpToken?: string;
}
type Row = Record<string, unknown>;
const object = (v: unknown): Row => {
  if (!v || typeof v !== "object" || Array.isArray(v)) throw Error("Invalid provider price record.");
  return v as Row;
};
const string = (v: unknown): string => {
  if (typeof v !== "string" || !v.trim()) throw Error("Missing required provider price field.");
  return v;
};
function array(v: unknown): unknown[] {
  if (!Array.isArray(v)) throw Error("Invalid provider page or missing rows.");
  return v;
}
const azureEndpoint = "https://prices.azure.com/api/retail/prices";
const awsIndex = "https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/index.json";
const gcpBase = "https://cloudbilling.googleapis.com/v1/services";

async function get(url: string, request: typeof fetch, headers?: Record<string, string>): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    const response = await request(url, { headers, redirect: "error", signal: AbortSignal.timeout(30 * 60_000) });
    if (response.ok) return response;
    await response.body?.cancel();
    if (attempt >= 3 || (response.status !== 429 && response.status < 500)) throw Error("Price service HTTP " + response.status + " at " + new URL(url).pathname);
    const retry = Number(response.headers.get("retry-after"));
    await new Promise(resolve => setTimeout(resolve, Math.min(30_000, Math.max(250 * 2 ** attempt, Number.isFinite(retry) ? retry * 1000 : 0))));
  }
}
export async function* awsPriceRows(response: Response, service: string, source: string, retrievedAt: string, savingsRegion?: string): AsyncGenerator<Tariff> {
  if (!response.body) throw Error("Missing AWS price file.");
  const stream = Readable.fromWeb(response.body as Parameters<typeof Readable.fromWeb>[0]);
  const parser = parse({ bom: true, relax_column_count: true, max_record_size: 4 * 1024 * 1024 });
  stream.on("error", error => parser.destroy(error));
  stream.pipe(parser);
  let header: string[] | undefined;
  let count = 0;
  try {
    for await (const row of parser as AsyncIterable<string[]>) {
      if (!header) {
        if (row[0] === "SKU" && row.includes(savingsRegion ? "DiscountedRate" : "PricePerUnit") && row.includes("Unit")) header = row;
        continue;
      }
      if (row.length !== header.length) throw Error("Incomplete AWS price row.");
      const native = Object.fromEntries(header.map((key, i) => [key, row[i]!]));
      // Inter-region data-transfer rates are directional. Their ordinary Region Code is often empty.
      const region = native.DiscountedRegionCode || savingsRegion || native["From Region Code"] || native["Region Code"] || native.regionCode ||
        (native.Location === "Global" ? "global" : undefined);
      yield { service, sku: string(native.SKU), source, retrievedAt, regions: region ? [region] : [], native };
      count++;
    }
    if (!count) throw Error("AWS service returned no recognizable rates: " + service);
  } finally { stream.destroy(); parser.destroy(); }
}

async function* googlePages(url: URL, field: string, headers: Record<string, string>, request: typeof fetch): AsyncGenerator<Row> {
  const seen = new Set<string>();
  for (;;) {
    const page = object(await (await get(url.href, request, headers)).json());
    for (const item of array(page[field] ?? [])) yield object(item);
    if (!page.nextPageToken) return;
    const token = string(page.nextPageToken);
    if (seen.has(token)) throw Error("Repeated GCP pagination token.");
    seen.add(token); url.searchParams.set("pageToken", token);
  }
}
function awsUrl(relative: unknown, pattern: RegExp): URL {
  const url = new URL(string(relative), awsIndex);
  if (url.origin !== new URL(awsIndex).origin || !pattern.test(url.pathname) || url.search || url.hash || url.username || url.password) {
    throw Error("Invalid AWS price file URL.");
  }
  return url;
}

async function* awsTariffs(serviceFilter: string | undefined, request: typeof fetch, now: () => string): AsyncGenerator<Tariff> {
  const offers = object(object(await (await get(awsIndex, request)).json()).offers);
  const plans = new Map<string, URL>();
  for (const entry of Object.values(offers)) {
    const relative = object(entry).currentSavingsPlanIndexUrl;
    if (!relative) continue;
    const url = awsUrl(relative, /^\/savingsPlan\/v1\.0\/aws\/[A-Za-z0-9_-]+\/current\/region_index\.json$/);
    plans.set(url.pathname.split("/")[4]!, url);
  }
  if (serviceFilter && !Object.hasOwn(offers, serviceFilter) && !plans.has(serviceFilter)) throw Error("Unknown AWS service or Savings Plan code.");
  for (const service of Object.keys(offers).sort()) {
    if (serviceFilter && serviceFilter !== service) continue;
    const url = awsUrl(object(offers[service]).currentVersionUrl, /^\/offers\/v1\.0\/aws\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+\/index\.json$/);
    if (url.pathname.split("/")[4] !== service) throw Error("AWS price file belongs to another service.");
    url.pathname = url.pathname.replace(/\.json$/, ".csv");
    yield* awsPriceRows(await get(url.href, request), service, url.href, now());
  }
  // Several services advertise the same plan. Ingest each regional rate file once.
  for (const [plan, index] of plans) {
    if (serviceFilter && serviceFilter !== plan) continue;
    const regions = array(object(await (await get(index.href, request)).json()).regions);
    if (!regions.length) throw Error("AWS Savings Plan has no regional index entries.");
    const seen = new Set<string>();
    for (const row of regions.map(object)) {
      const region = string(row.regionCode);
      const url = awsUrl(row.versionUrl, /^\/savingsPlan\/v1\.0\/aws\/[A-Za-z0-9_-]+\/[0-9]+\/[A-Za-z0-9_-]+\/index\.json$/);
      const path = url.pathname.split("/");
      if (path[4] !== plan || path[6] !== region || seen.has(region)) throw Error("Mismatched or repeated AWS Savings Plan region.");
      seen.add(region);
      url.pathname = url.pathname.replace(/\.json$/, ".csv");
      yield* awsPriceRows(await get(url.href, request), plan, url.href, now(), region);
    }
  }
}

/** Provider-native rows retain dimensions, units, tiers, term details and currency. */
export async function* collectTariffs(options: PriceSourceOptions, request: typeof fetch, now = () => new Date().toISOString()): AsyncGenerator<Tariff> {
  if (options.provider === "aws") {
    yield* awsTariffs(options.service, request, now);
    return;
  }
  if (options.provider === "gcp") {
    if (!options.gcpToken || !options.gcpProject) throw Error("GCP billing project and access token are required.");
    const headers = { Authorization: "Bearer " + options.gcpToken, "x-goog-user-project": options.gcpProject };
    for await (const svc of googlePages(new URL(gcpBase), "services", headers, request)) {
      const id = string(svc.serviceId);
      if (!/^[a-zA-Z0-9-]+$/.test(id)) throw Error("Invalid GCP service ID.");
      if (options.service && options.service !== id) continue;
      const url = new URL(gcpBase + "/" + id + "/skus?currencyCode=USD&pageSize=5000");
      const source = url.origin + url.pathname;
      for await (const sku of googlePages(url, "skus", headers, request)) {
        const geo = sku.geoTaxonomy ? object(sku.geoTaxonomy) : {};
        const regions = geo.type === "GLOBAL" ? ["global"] :
          [...new Set([...array(sku.serviceRegions ?? []), ...array(geo.regions ?? [])].map(string))];
        yield { service: id, sku: string(sku.skuId), regions, source, retrievedAt: now(), native: { ...sku, serviceDisplayName: svc.displayName } };
      }
    }
    return;
  }
  let url = new URL(azureEndpoint + "?api-version=2023-01-01-preview");
  if (options.service) url.searchParams.set("$filter", "serviceId eq '" + options.service.replaceAll("'", "''") + "'");
  const seen = new Set<string>();
  for (;;) {
    if (seen.has(url.href)) throw Error("Repeated Azure pricing page.");
    seen.add(url.href);
    const page = object(await (await get(url.href, request)).json());
    const retrievedAt = now();
    for (const v of array(page.Items)) {
      const item = object(v);
      yield { service: string(item.serviceId), sku: string(item.skuId), regions: item.armRegionName ? [string(item.armRegionName)] : item.location === "Global" ? ["global"] : [], source: azureEndpoint, retrievedAt, native: item };
    }
    if (!page.NextPageLink) return;
    url = new URL(string(page.NextPageLink));
    if (url.origin + url.pathname !== azureEndpoint || url.username || url.password || url.hash) throw Error("Invalid Azure pagination URL.");
  }
}
