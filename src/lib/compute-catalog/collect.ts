/** Read-only provider collection. No resources are created and no credentials are persisted. */
import { createHash } from "node:crypto";
import {
  EC2Client, DescribeInstanceTypesCommand, DescribeInstanceTypeOfferingsCommand,
} from "@aws-sdk/client-ec2";
import type { ComputeSnapshotKind, LiveComputeProvider, RawComputeSnapshot } from "./types";
import { guardAwsAttempt, verifiedAwsCredentials, type AwsIdentityResolver } from "./aws-identity";
import { GCP_CUSTOM_MACHINE_TARGET, gcpMachineResource } from "./gcp-machine";
import { GcpCustomWorkloadsSchema, MAX_GCP_CUSTOM_TARGETS, planGcpCustomTargets, recordGcpCustomSeries, selectGcpCustomLookups, type GcpCustomAvailability, type GcpCustomWorkload } from "./gcp-custom-shapes";
import { gcpMachineRows } from "./normalize-gcp";
import { hasCredentialQuery } from "./source-url";
import { AwsPriceProjector, JsonStreamError, type AwsPriceStreamLimits } from "./json-stream";
import { assertComputeScopeRegions, isAwsInventoryRegion, requireComputeCollectionScope, resolveComputeCollectionRegions } from "./scope";

const AWS_PRICE_HOST = "pricing.us-east-1.amazonaws.com";
const GCP_COMPUTE_HOST = "compute.googleapis.com";
const GCP_BILLING_HOST = "cloudbilling.googleapis.com";
const AZURE_ARM_HOST = "management.azure.com";
const AZURE_PRICE_HOST = "prices.azure.com";
const COMPUTE_SERVICE = "6F81-5844-456A";
/** Buffered documents (indexes, paginated inventory/price pages) must stay well below V8's string limit. */
const MAX_RESPONSE_BYTES = 128 * 1024 * 1024;
/** Single-document AWS EC2 price files are streamed; this is a separate transfer bound, not a heap bound. */
const MAX_STREAMED_RESPONSE_BYTES = 2 * 1024 * 1024 * 1024;
const MAX_PAGES = 2000;
const REQUEST_TIMEOUT_MS = 60_000;
/** No response headers or body bytes for this long aborts the request. */
const IDLE_TIMEOUT_MS = 60_000;
/** Overall ceiling for one request including its whole body (a ~485 MB file at >= ~0.5 MB/s). */
const TOTAL_TIMEOUT_MS = 15 * 60_000;
const MAX_ATTEMPTS = 4;
/** Throttling and transient gateway/server failures; other statuses fail the run immediately. */
const RETRYABLE_STATUS = new Set([429, 500, 502, 503, 504]);

export interface ComputeCollectionRequest {
  provider: LiveComputeProvider;
  /** Requested output regions. GCP/Azure inventory APIs still return global inputs. */
  regions?: string[];
  /** AWS SDK credential chain is used only when this is explicitly enabled. */
  awsInventory?: boolean;
  gcpProject?: string;
  /** Additional native zonal custom machine names not enumerated by aggregatedList. */
  gcpCustomMachines?: string[];
  /** Planned candidates, including queued zonal targets. A 404 is a valid negative answer. */
  gcpOptionalCustomMachines?: string[];
  gcpCustomWorkloads?: GcpCustomWorkload[];
  azureSubscription?: string;
}

export interface ComputeCollectionDeps {
  /** Existing network opt-in and approved scope-manifest path; the CLI opens neither gate itself. */
  env: Readonly<Record<string, string | undefined>>;
  fetch: typeof fetch;
  now: () => string;
  /** Ephemeral tokens supplied by an operator; never included in a source URL. */
  /** Binds independent collection to the approval used to read its target account directory. */
  expectedScopeDigest?: string;
  gcpAccessToken?: string;
  azureAccessToken?: string;
  sleep?: (ms: number) => Promise<void>;
  awsIdentity?: AwsIdentityResolver;
  /** Injectable AWS SDK seam for offline pagination and failure tests. */
  awsInventoryPage?: (region: string, kind: "types" | "offerings", token?: string) => Promise<unknown>;
  /** Test seam: inactivity and overall request timeouts in milliseconds. */
  timeouts?: { idleMs?: number; totalMs?: number };
  /** Test seam: AWS price-file stream bounds. */
  awsPriceStreamLimits?: Partial<AwsPriceStreamLimits>;
}

type AuthorizedDeps = ComputeCollectionDeps & { checkScope: () => void };

export class ComputeCollectionError extends Error {
  constructor(message: string) { super(message); this.name = "ComputeCollectionError"; }
}

class ComputeHttpError extends ComputeCollectionError {
  constructor(readonly status: number, host: string) {
    super(host + " answered HTTP " + status + "; the previous catalog has not been replaced.");
  }
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new ComputeCollectionError("Provider response must be a JSON object.");
  return value as Record<string, unknown>;
}

function stringToken(value: unknown): string | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value !== "string") throw new ComputeCollectionError("Provider returned an invalid pagination token.");
  return value;
}

function checkedUrl(value: string, host: string, prefix: string): URL {
  let url: URL;
  try { url = new URL(value); }
  catch { throw new ComputeCollectionError("Provider returned an invalid continuation URL."); }
  if (url.protocol !== "https:" || url.hostname !== host || url.port || url.username || url.password || url.hash || !url.pathname.startsWith(prefix)) {
    throw new ComputeCollectionError("Provider continuation URL left its allowed endpoint.");
  }
  if (hasCredentialQuery(url)) {
    throw new ComputeCollectionError("Credential-bearing URLs cannot be captured as catalog evidence.");
  }
  return url;
}

/**
 * One in-flight provider request. The idle timer covers the wait for headers and every gap between
 * body chunks; the overall timer bounds the whole transfer. Both abort the fetch and the body reader,
 * so a provider (or a test double) that ignores the abort signal still cannot stall collection.
 */
class RequestDeadline {
  readonly controller = new AbortController();
  private idle?: ReturnType<typeof setTimeout>;
  private readonly total: ReturnType<typeof setTimeout>;
  private rejectExpired?: (error: Error) => void;
  /** Settles only with a timeout error; raced against every network wait. */
  readonly expired: Promise<never>;
  private error?: ComputeCollectionError;

  constructor(private readonly host: string, private readonly idleMs: number, totalMs: number) {
    this.expired = new Promise<never>((_, reject) => { this.rejectExpired = reject; });
    this.expired.catch(() => undefined);
    this.total = setTimeout(() => this.expire(`${host} did not complete within the collection time limit.`), totalMs);
    this.total.unref?.();
    this.touch();
  }

  private expire(message: string): void {
    this.error ??= new ComputeCollectionError(message);
    this.controller.abort(this.error);
    this.rejectExpired?.(this.error);
  }

  touch(): void {
    if (this.error) return;
    if (this.idle) clearTimeout(this.idle);
    this.idle = setTimeout(() => this.expire(`${this.host} stopped sending data for ${Math.round(this.idleMs / 1000)} s; the previous catalog has not been replaced.`), this.idleMs);
    this.idle.unref?.();
  }

  get timedOut(): ComputeCollectionError | undefined { return this.error; }

  race<T>(promise: Promise<T>): Promise<T> { return Promise.race([promise, this.expired]); }

  clear(): void {
    if (this.idle) clearTimeout(this.idle);
    clearTimeout(this.total);
  }
}

const defaultSleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

/** Opens a provider response with bounded retries for throttling and transient 5xx answers. */
async function openProviderResponse(url: URL, deps: AuthorizedDeps, token?: string): Promise<{ response: Response; deadline: RequestDeadline }> {
  const idleMs = deps.timeouts?.idleMs ?? IDLE_TIMEOUT_MS;
  const totalMs = deps.timeouts?.totalMs ?? TOTAL_TIMEOUT_MS;
  for (let attempt = 0; ; attempt++) {
    deps.checkScope();
    const deadline = new RequestDeadline(url.hostname, idleMs, totalMs);
    let response: Response;
    try {
      response = await deadline.race(deps.fetch(url.toString(), {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        redirect: "error", signal: deadline.controller.signal,
      }));
    } catch {
      deadline.clear();
      throw new ComputeCollectionError(`${url.hostname} could not be reached within the collection timeout.`);
    }
    if (response.ok) return { response, deadline };
    deadline.clear();
    await response.body?.cancel().catch(() => undefined);
    if (!RETRYABLE_STATUS.has(response.status) || attempt === MAX_ATTEMPTS - 1) throw new ComputeHttpError(response.status, url.hostname);
    const after = Number(response.headers.get("retry-after"));
    const delay = Math.min(Number.isFinite(after) && after > 0 ? after * 1000 : 1000 * 2 ** attempt, 30_000);
    await (deps.sleep ?? defaultSleep)(delay);
  }
}

/** Reads the body chunk by chunk under the idle/overall deadline and a byte bound. */
async function consumeBody(response: Response, deadline: RequestDeadline, host: string, maxBytes: number, onChunk: (chunk: Uint8Array) => void): Promise<number> {
  const length = Number(response.headers.get("content-length"));
  if ((Number.isFinite(length) && length > maxBytes) || !response.body) {
    deadline.clear();
    await response.body?.cancel().catch(() => undefined);
    throw new ComputeCollectionError(response.body ? "Provider response exceeds the bounded snapshot size." : "Provider returned an empty response body.");
  }
  const reader = response.body.getReader();
  let total = 0;
  let finished = false;
  try {
    for (;;) {
      let result: ReadableStreamReadResult<Uint8Array>;
      try { result = await deadline.race(reader.read()); }
      catch (error) {
        if (deadline.timedOut) throw deadline.timedOut;
        if (error instanceof ComputeCollectionError) throw error;
        throw new ComputeCollectionError(`${host} closed the response before it completed.`);
      }
      if (result.done) break;
      deadline.touch();
      total += result.value.byteLength;
      if (total > maxBytes) throw new ComputeCollectionError("Provider response exceeds the bounded snapshot size.");
      onChunk(result.value);
    }
    finished = true;
  } finally {
    deadline.clear();
    // A stalled source may never settle its cancellation; do not let cleanup become the new stall.
    if (!finished) await Promise.race([reader.cancel().catch(() => undefined), new Promise<void>((done) => setTimeout(done, 1000).unref?.())]);
    try { reader.releaseLock(); } catch { /* a pending read keeps the lock on older runtimes */ }
  }
  return total;
}

export async function readProviderJson(url: URL, deps: AuthorizedDeps, token?: string) {
  const { response, deadline } = await openProviderResponse(url, deps, token);
  const chunks: Uint8Array[] = [];
  const total = await consumeBody(response, deadline, url.hostname, MAX_RESPONSE_BYTES, (chunk) => chunks.push(chunk));
  const bytes = Buffer.concat(chunks, total);
  let data: unknown;
  try { data = JSON.parse(bytes.toString("utf8")); }
  catch { throw new ComputeCollectionError(`${url.hostname} did not return valid JSON.`); }
  record(data);
  return { url: url.toString(), retrievedAt: deps.now(), sha256: createHash("sha256").update(bytes).digest("hex"), data };
}

/**
 * Streams a single-document AWS EC2 price file without ever holding the body or its text.
 * `sha256` covers the exact native bytes received; `data` is the projection the normalizer reads
 * (see AwsPriceProjector), so memory stays bounded regardless of the published file size.
 */
export async function readAwsPriceFile(url: URL, deps: AuthorizedDeps) {
  const { response, deadline } = await openProviderResponse(url, deps);
  const hash = createHash("sha256");
  const projector = new AwsPriceProjector({ maxTotalBytes: MAX_STREAMED_RESPONSE_BYTES, ...deps.awsPriceStreamLimits });
  let data: Record<string, unknown>;
  try {
    await consumeBody(response, deadline, url.hostname, MAX_STREAMED_RESPONSE_BYTES, (chunk) => {
      hash.update(chunk);
      projector.write(chunk);
    });
    data = projector.finish();
  } catch (error) {
    if (error instanceof JsonStreamError) throw new ComputeCollectionError(`${url.hostname} did not return a valid bounded EC2 price file: ${error.message}`);
    throw error;
  }
  return { url: url.toString(), retrievedAt: deps.now(), sha256: hash.digest("hex"), data };
}

async function fetchSnapshot(url: URL, kind: ComputeSnapshotKind, deps: AuthorizedDeps, region?: string, token?: string): Promise<RawComputeSnapshot> {
  return { kind, ...(region ? { region } : {}), ...await readProviderJson(url, deps, token) };
}

async function* collectAws(request: ComputeCollectionRequest, deps: AuthorizedDeps, scope: ReturnType<typeof requireComputeCollectionScope>): AsyncGenerator<RawComputeSnapshot> {
  const indexUrl = checkedUrl(`https://${AWS_PRICE_HOST}/offers/v1.0/aws/AmazonEC2/current/region_index.json`, AWS_PRICE_HOST, "/offers/v1.0/aws/AmazonEC2/");
  const index = record((await fetchSnapshot(indexUrl, "aws_ec2_prices", deps)).data);
  const regions = record(index.regions);
  const approved = new Set(scope.manifest.sandboxes.aws.regions);
  const requested = request.regions ?? Object.keys(regions).filter(region => !request.awsInventory || approved.has(region)).sort();
  if (!requested.length) throw new ComputeCollectionError("No published AWS price location matches the requested collection scope.");
  // Preflight the entire discovered region set before the first regional SDK call.
  if (request.awsInventory) assertComputeScopeRegions(scope, "aws", requested.filter(isAwsInventoryRegion));
  const firstInventoryRegion = request.awsInventory ? requested.find(isAwsInventoryRegion) : undefined;
  if (firstInventoryRegion) deps.checkScope();
  const credentials = firstInventoryRegion
    ? await verifiedAwsCredentials(firstInventoryRegion, scope.manifest.sandboxes.aws.accountId!, deps.awsIdentity, deps.checkScope) : undefined;
  for (const region of requested) {
    const entry = record(regions[region]);
    if (typeof entry.currentVersionUrl !== "string") throw new ComputeCollectionError(`AWS has no public EC2 price file for ${region}.`);
    const url = checkedUrl(new URL(entry.currentVersionUrl, indexUrl).toString(), AWS_PRICE_HOST, "/offers/v1.0/aws/AmazonEC2/");
    yield { kind: "aws_ec2_prices", region, ...await readAwsPriceFile(url, deps) };
    // The price index can contain Local/Wavelength Zone locations. They are not
    // EC2 region endpoints and must remain separate price-only evidence.
    if (!request.awsInventory || !isAwsInventoryRegion(region)) continue;
    const client = deps.awsInventoryPage ? undefined : new EC2Client({ region, credentials, maxAttempts: 3, ignoreConfiguredEndpointUrls: true });
    client?.middlewareStack.addRelativeTo(guardAwsAttempt(deps.checkScope), { name: "checkComputeInventoryScope", relation: "after", toMiddleware: "retryMiddleware" });
    try {
      for (const kind of ["types", "offerings"] as const) {
        let next: string | undefined;
        const seen = new Set<string>();
        for (let page = 0; page < MAX_PAGES; page++) {
          let data: unknown;
          deps.checkScope();
          try {
            data = deps.awsInventoryPage
              ? await deps.awsInventoryPage(region, kind, next)
              : kind === "types"
                ? await client!.send(new DescribeInstanceTypesCommand({ MaxResults: 100, NextToken: next }), { abortSignal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) })
                : await client!.send(new DescribeInstanceTypeOfferingsCommand({ LocationType: "availability-zone-id", MaxResults: 1000, NextToken: next }), { abortSignal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
          } catch { throw new ComputeCollectionError(`AWS ${kind} inventory failed in ${region}; verify read permissions and enabled regions.`); }
          const raw = record(data);
          if (!Array.isArray(raw[kind === "types" ? "InstanceTypes" : "InstanceTypeOfferings"])) throw new ComputeCollectionError(`AWS returned invalid ${kind} inventory.`);
          // SDK transport metadata has no role in the persisted resource evidence.
          const { $metadata: _metadata, ...payload } = raw;
          const bytes = JSON.stringify(payload);
          yield {
            kind: kind === "types" ? "aws_instance_types" : "aws_instance_offerings",
            url: `https://ec2.${region}.amazonaws.com${region.startsWith("cn-") ? ".cn" : ""}/?Action=${kind === "types" ? "DescribeInstanceTypes" : "DescribeInstanceTypeOfferings"}${next ? `&NextToken=${encodeURIComponent(next)}` : ""}`,
            region, retrievedAt: deps.now(), sha256: createHash("sha256").update(bytes).digest("hex"), data: payload,
          };
          next = stringToken(raw.NextToken);
          if (!next) break;
          if (seen.has(next) || page === MAX_PAGES - 1) throw new ComputeCollectionError("AWS inventory pagination did not complete.");
          seen.add(next);
        }
      }
    } finally { client?.destroy(); }
  }
}

function checkGcpCustomHardware(name: string, machine: Record<string, unknown>) {
  const numeric = /(?:^|-)custom-(\d+)-(\d+)(?:-ext)?$/.exec(name);
  if (numeric && (machine.guestCpus !== Number(numeric[1]) || machine.memoryMb !== Number(numeric[2]))) {
    throw new ComputeCollectionError("GCP custom machine hardware disagrees with its exact native name.");
  }
}

async function* collectGcp(request: ComputeCollectionRequest, deps: AuthorizedDeps, deferred: string[]): AsyncGenerator<RawComputeSnapshot> {
  if (!request.gcpProject || !deps.gcpAccessToken?.trim()) throw new ComputeCollectionError("GCP collection requires an explicit project and access token with Compute inventory and Billing Catalog read access.");
  const availability: GcpCustomAvailability = new Map();
  const known = new Set<string>();
  const scopedRegions = new Set(request.regions);
  const customDiscovery = request.gcpCustomWorkloads || request.gcpOptionalCustomMachines || request.gcpCustomMachines;
  for (const kind of ["gcp_machine_types", "gcp_skus"] as const) {
    const host = kind === "gcp_machine_types" ? GCP_COMPUTE_HOST : GCP_BILLING_HOST;
    const prefix = kind === "gcp_machine_types" ? `/compute/v1/projects/${encodeURIComponent(request.gcpProject)}/aggregated/machineTypes` : `/v1/services/${COMPUTE_SERVICE}/skus`;
    const url = checkedUrl(`https://${host}${prefix}`, host, prefix);
    if (kind === "gcp_machine_types") { url.searchParams.set("maxResults", "500"); url.searchParams.set("returnPartialSuccess", "true"); }
    else { url.searchParams.set("pageSize", "5000"); url.searchParams.set("currencyCode", "USD"); }
    const seen = new Set<string>();
    for (let page = 0; page < MAX_PAGES; page++) {
      const snapshot = await fetchSnapshot(url, kind, deps, undefined, deps.gcpAccessToken);
      const raw = record(snapshot.data);
      if (raw.error || (Array.isArray(raw.unreachables) && raw.unreachables.length) || (raw.warning && record(raw.warning).code !== "NO_RESULTS_ON_PAGE")) throw new ComputeCollectionError("GCP returned incomplete inventory; no catalog was published.");
      if (kind === "gcp_machine_types") {
        const items = record(raw.items ?? {});
        for (const scope of Object.values(items)) {
          const scoped = record(scope);
          if (scoped.warning && record(scoped.warning).code !== "NO_RESULTS_ON_PAGE") throw new ComputeCollectionError("GCP reported an inventory scope warning; no catalog was published.");
        }
        if (customDiscovery) {
          for (const { machine, zone } of gcpMachineRows(snapshot)) {
            if (!zone || !scopedRegions.has(zone.slice(0, -2)) || typeof machine.name !== "string") continue;
            const target = zone + "/" + machine.name;
            if (GCP_CUSTOM_MACHINE_TARGET.test(target)) {
              checkGcpCustomHardware(machine.name, machine);
              known.add(target);
            }
            if (request.gcpCustomWorkloads) recordGcpCustomSeries(availability, zone, machine.name);
          }
        }
      } else if (!Array.isArray(raw.skus)) throw new ComputeCollectionError("GCP returned an invalid SKU page.");
      yield snapshot;
      const next = stringToken(raw.nextPageToken);
      if (!next) break;
      if (seen.has(next) || page === MAX_PAGES - 1) throw new ComputeCollectionError("GCP pagination did not complete.");
      seen.add(next);
      url.searchParams.set("pageToken", next);
    }
  }
  const required = new Set(request.gcpCustomMachines);
  const planned = planGcpCustomTargets(availability, request.gcpCustomWorkloads ?? [], { exclude: known });
  if (planned.truncated) {
    throw new ComputeCollectionError("GCP custom discovery exceeds 1,000 zonal lookups. Narrow the workload CPU bounds, zones or series.");
  }
  const lookups = selectGcpCustomLookups(known, [...required], planned.targets, request.gcpOptionalCustomMachines ?? []);
  deferred.push(...lookups.deferred);
  for (const target of lookups.targets) {
    const [zone, type] = target.split("/");
    const path = `/compute/v1/projects/${encodeURIComponent(request.gcpProject)}/zones/${zone}/machineTypes/${type}`;
    const url = checkedUrl(`https://${GCP_COMPUTE_HOST}${path}`, GCP_COMPUTE_HOST, path);
    let snapshot: RawComputeSnapshot;
    try { snapshot = await fetchSnapshot(url, "gcp_machine_types", deps, undefined, deps.gcpAccessToken); }
    catch (error) {
      if (!required.has(target) && error instanceof ComputeHttpError && error.status === 404) continue;
      throw error;
    }
    const resource = gcpMachineResource(snapshot.url, snapshot.data);
    if (!resource) throw new ComputeCollectionError("GCP returned an invalid machineTypes.get response.");
    checkGcpCustomHardware(type!, resource.machine);
    yield snapshot;
  }
}

async function* collectAzure(request: ComputeCollectionRequest, deps: AuthorizedDeps): AsyncGenerator<RawComputeSnapshot> {
  if (!request.azureSubscription || !deps.azureAccessToken?.trim()) throw new ComputeCollectionError("Azure collection requires an explicit subscription and access token with Resource SKUs read access.");
  // Retail uses an OData URL filter. Keep even long approved location names well below
  // the provider and evidence-URL size bounds. Each batch paginates independently.
  const queries: { kind: "azure_resource_skus" | "azure_retail_prices"; regions: string[] }[] = [{ kind: "azure_resource_skus", regions: [] }];
  const regions = request.regions!;
  for (let start = 0; start < regions.length; start += 20) queries.push({ kind: "azure_retail_prices", regions: regions.slice(start, start + 20) });
  for (const { kind, regions } of queries) {
    const host = kind === "azure_resource_skus" ? AZURE_ARM_HOST : AZURE_PRICE_HOST;
    const prefix = kind === "azure_resource_skus" ? `/subscriptions/${encodeURIComponent(request.azureSubscription)}/providers/Microsoft.Compute/skus` : "/api/retail/prices";
    let url = checkedUrl(`https://${host}${prefix}`, host, prefix);
    url.searchParams.set("api-version", kind === "azure_resource_skus" ? "2021-07-01" : "2023-01-01-preview");
    if (kind === "azure_retail_prices") {
      url.searchParams.set("currencyCode", "USD");
      const regionFilter = regions.map(region => `armRegionName eq '${region}'`).join(" or ");
      url.searchParams.set("$filter", `serviceName eq 'Virtual Machines' and (${regionFilter})`);
    }
    const seen = new Set<string>();
    for (let page = 0; page < MAX_PAGES; page++) {
      if (seen.has(url.toString())) throw new ComputeCollectionError("Azure pagination repeated a page.");
      seen.add(url.toString());
      const snapshot = await fetchSnapshot(url, kind, deps, undefined, kind === "azure_resource_skus" ? deps.azureAccessToken : undefined);
      const raw = record(snapshot.data);
      if (!Array.isArray(raw[kind === "azure_resource_skus" ? "value" : "Items"])) throw new ComputeCollectionError("Azure returned an invalid inventory or price page.");
      yield snapshot;
      const next = stringToken(raw[kind === "azure_resource_skus" ? "nextLink" : "NextPageLink"]);
      if (!next) break;
      if (page === MAX_PAGES - 1) throw new ComputeCollectionError("Azure pagination exceeded the collection bound.");
      url = checkedUrl(next, host, prefix);
    }
  }
}

function validateRegionNames(regions: string[]): void {
  if (!regions.length || regions.length > 1000 || regions.some(region => !/^[a-z][a-z0-9-]{1,63}$/.test(region)) || new Set(regions).size !== regions.length) {
    throw new ComputeCollectionError("Regions must be unique native region identifiers.");
  }
}

/** Resolve the approved output scope once, shared by the stream and its archive manifest. */
export function prepareComputeCollection(input: ComputeCollectionRequest, deps: ComputeCollectionDeps): { request: ComputeCollectionRequest; snapshots: AsyncGenerator<RawComputeSnapshot>; deferredGcpCustomMachines?: string[] } {
  if (deps.env.ZENITH_LIVE_CATALOG_REFRESH !== "1") throw new ComputeCollectionError("Set ZENITH_LIVE_CATALOG_REFRESH=1 to allow read-only official API collection.");
  if (input.regions) validateRegionNames(input.regions);
  if (input.gcpProject && !/^[a-z0-9][a-z0-9-]{1,127}$/.test(input.gcpProject)) throw new ComputeCollectionError("Invalid GCP project identifier.");
  if (input.azureSubscription && !/^[a-f0-9-]{1,64}$/i.test(input.azureSubscription)) throw new ComputeCollectionError("Invalid Azure subscription identifier.");
  const scope = requireComputeCollectionScope(input, deps.env, deps.now);
  if (deps.expectedScopeDigest && deps.expectedScopeDigest !== scope.digest) {
    throw new ComputeCollectionError("The account scope changed after region discovery.");
  }
  const request = resolveComputeCollectionRegions(input, scope);
  if (!input.regions && request.regions) validateRegionNames(request.regions);
  if (request.gcpCustomWorkloads !== undefined) {
    const parsed = GcpCustomWorkloadsSchema.safeParse(request.gcpCustomWorkloads);
    if (!parsed.success || request.provider !== "gcp") throw new ComputeCollectionError("Invalid GCP custom workloads.");
    if (parsed.data.some(w => w.zones?.some(zone => !request.regions?.includes(zone.slice(0, -2))))) {
      throw new ComputeCollectionError("GCP custom workload zones must be within the requested and approved regions.");
    }
  }
  for (const targets of [request.gcpCustomMachines, request.gcpOptionalCustomMachines]) {
    if (targets === undefined) continue;
    if (request.provider !== "gcp" || !targets.length || targets.length > MAX_GCP_CUSTOM_TARGETS || new Set(targets).size !== targets.length ||
        targets.some(target => target.length > 160 || !request.regions?.includes(GCP_CUSTOM_MACHINE_TARGET.exec(target)?.[1] ?? ""))) {
      throw new ComputeCollectionError("GCP custom machines must be unique native zone/type names within the requested and approved regions.");
    }
  }
  const authorized: AuthorizedDeps = { ...deps, checkScope: () => {
    if (deps.env.ZENITH_LIVE_CATALOG_REFRESH !== "1") throw new ComputeCollectionError("Live catalog refresh is no longer enabled.");
    const current = requireComputeCollectionScope(request, deps.env, deps.now);
    if (current.manifest.approval.approvedDigest !== scope.manifest.approval.approvedDigest) {
      throw new ComputeCollectionError("Compute collection scope changed during collection. Start a new snapshot.");
    }
  } };
  switch (request.provider) {
    case "aws": return { request, snapshots: collectAws(request, authorized, scope) };
    case "gcp": {
      const deferredGcpCustomMachines: string[] = [];
      return { request, snapshots: collectGcp(request, authorized, deferredGcpCustomMachines), deferredGcpCustomMachines };
    }
    case "azure": return { request, snapshots: collectAzure(request, authorized) };
    default: throw new ComputeCollectionError("Unsupported compute provider.");
  }
}

/** Stream into a staging archive. Consumers must only publish after iteration completes. */
export async function* iterateComputeSnapshots(request: ComputeCollectionRequest, deps: ComputeCollectionDeps): AsyncGenerator<RawComputeSnapshot> {
  yield* prepareComputeCollection(request, deps).snapshots;
}

/** Convenience for bounded collections. Errors never return a partial result. */
export async function collectComputeSnapshots(request: ComputeCollectionRequest, deps: ComputeCollectionDeps): Promise<RawComputeSnapshot[]> {
  const snapshots: RawComputeSnapshot[] = [];
  for await (const snapshot of iterateComputeSnapshots(request, deps)) snapshots.push(snapshot);
  return snapshots;
}
