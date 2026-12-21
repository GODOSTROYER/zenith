/** Operator CLI for reviewed compute discovery catalogs; never creates cloud resources. */
import { isAbsolute, relative, resolve, sep } from "node:path";
import { stat } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { z } from "zod";
import { fetchComputeArchive, importComputeArchiveParts, mergeComputeCatalogs, MAX_COMPUTE_JOIN_BYTES, MAX_RAW_COMPUTE_SNAPSHOT_BYTES } from "../../src/lib/compute-catalog/archive";
import type { ComputeCollectionRequest } from "../../src/lib/compute-catalog/collect";
import { loadAdmittedCatalog, productionComputeEvidenceRequired } from "../../src/lib/compute-catalog/admitted-catalog";
import { canonicalComputeAccount } from "../../src/lib/compute-catalog/account-identity";
import { readProductionAccountPricing } from "../../src/lib/compute-catalog/account-prices";
import { readAudienceObservations } from "../../src/lib/compute-catalog/latency";
import { GcpCustomWorkloadsSchema } from "../../src/lib/compute-catalog/gcp-custom-shapes";
import { normalizeComputeSnapshots } from "../../src/lib/compute-catalog/normalize";
import { PriceBookSchema } from "../../src/lib/compute-catalog/price-book";
import { ComputeLatencyMetricSchema, ComputeRecommendationRequestSchema, recommendCompute } from "../../src/lib/compute-catalog/recommend";
import { requireComputeCollectionScope } from "../../src/lib/compute-catalog/scope";
import { readComputeAccessToken, refreshComputeCatalog, refreshStatus } from "../../src/lib/compute-catalog/refresh";
import { canonicalPath } from "../../src/lib/compute-catalog/paths";
import { publishIndexedCatalog } from "../../src/lib/compute-catalog/indexed-store";
import { computeCatalogPath, loadComputeCatalog, parseRawComputeSnapshots, readBoundedJson, saveComputeCatalog } from "../../src/lib/compute-catalog/store";
import type { ComputeCatalog, ComputeProvider, RawComputeSnapshot } from "../../src/lib/compute-catalog/types";

const HELP = `Compute catalog commands:
  fetch --provider aws|gcp|azure (--regions r1,r2 | --all-regions) --out <new-directory>
        [--aws-inventory] [--gcp-project <id> --gcp-token-file <file> [--gcp-custom-machine <zone/type>]... [--gcp-custom-workloads <file.json>]]
        [--azure-subscription <id> --azure-token-file <file>]
  import (--snapshots <directory> | --input <envelope.json>)... --version <id> --out <catalog.json|catalog.sqlite>
         [--generated-at <ISO timestamp>]
  refresh --config <refresh.json> [--catalog <catalog.json|catalog.sqlite>]
  status [--catalog <catalog.json|catalog.sqlite>]
  inspect [--catalog <catalog.json|catalog.sqlite>]
  recommend --request <requirements.json> [--catalog <catalog.json|catalog.sqlite>] [--latency-file <observations.json>] [--price-book <book.json>] [--now <ISO timestamp>]

  For offline replay, add --offline outside a production deployment.
  Production recommend requires --workspace <id> --environment <id>, --aws-account <id> and/or
  --gcp-project <id> and/or --azure-subscription <id>, and ZENITH_COMPUTE_RECONCILIATION_DIR.
  Account pricing and registered audience observations are read from operator-published stores.

fetch requires ZENITH_LIVE_CATALOG_REFRESH=1 and an approved compute-catalog read grant
in the scope manifest selected by ZENITH_LIVE_SCOPE_FILE. AWS price-only uses public;
authenticated inventory uses aws, gcp, or azure. GCP/Azure --all-regions selects all regions approved for
the matching sandbox project/subscription. Their native inventory responses remain global.
AWS inventory verifies credentials against the approved account with STS before regional EC2 reads.
Offline commands require no live scope.
import accepts multiple archives or raw envelopes and atomically writes the explicit output.
The API reads ZENITH_COMPUTE_CATALOG_PATH or $ZENITH_DATA/compute-catalog/catalog.json.
See docs/platform/operations/COMPUTE-CATALOG.md for scope, permissions, and examples.`;

const OPTIONS = {
  provider: { type: "string" }, regions: { type: "string" }, "all-regions": { type: "boolean" },
  out: { type: "string" }, "aws-inventory": { type: "boolean" },
  "gcp-project": { type: "string" }, "gcp-token-file": { type: "string" }, "gcp-custom-machine": { type: "string", multiple: true }, "gcp-custom-workloads": { type: "string" },
  "azure-subscription": { type: "string" }, "azure-token-file": { type: "string" },
  snapshots: { type: "string", multiple: true }, input: { type: "string", multiple: true },
  version: { type: "string" }, "generated-at": { type: "string" },
  config: { type: "string" }, catalog: { type: "string" }, request: { type: "string" }, "latency-file": { type: "string" }, "price-book": { type: "string" }, now: { type: "string" },
  offline: { type: "boolean" }, workspace: { type: "string" }, environment: { type: "string" }, "aws-account": { type: "string" },
  help: { type: "boolean" },
} as const;
const ALLOWED: Record<string, readonly string[]> = {
  fetch: ["provider", "regions", "all-regions", "out", "aws-inventory", "gcp-project", "gcp-token-file", "gcp-custom-machine", "gcp-custom-workloads", "azure-subscription", "azure-token-file"],
  import: ["snapshots", "input", "version", "generated-at", "out"],
  refresh: ["config", "catalog"], status: ["catalog"],
  inspect: ["catalog"],
  recommend: ["catalog", "request", "offline", "latency-file", "price-book", "now", "workspace", "environment", "aws-account", "gcp-project", "azure-subscription"],
};
const LatencyFileSchema = z.array(z.object({
  provider: z.enum(["aws", "gcp", "azure"]), region: z.string().min(1).max(256), audienceId: z.string().min(1).max(256),
  metric: ComputeLatencyMetricSchema, valueMs: z.number().finite().nonnegative(), sampleCount: z.number().int().nonnegative(),
  observedAt: z.string().datetime({ offset: true }), source: z.string().min(1).max(4096),
}).strict()).max(100_000);

export interface ComputeCatalogCliRuntime {
  env: Readonly<Record<string, string | undefined>>;
  fetch: typeof fetch;
  now: () => string;
  write: (text: string) => void;
}

function isInside(path: string, directory: string): boolean {
  const child = relative(directory, path);
  return child === "" || (!isAbsolute(child) && child !== ".." && !child.startsWith(`..${sep}`));
}

export async function runComputeCatalogCli(argv: string[], runtime: ComputeCatalogCliRuntime): Promise<void> {
  const [command, ...args] = argv;
  if (!command || command === "help" || command === "--help") { runtime.write(HELP); return; }
  if (!Object.hasOwn(ALLOWED, command)) throw new Error("Unknown compute catalog command. Use --help.");
  let values: Record<string, string | boolean | string[] | undefined>;
  try { values = parseArgs({ args, options: OPTIONS, strict: true, allowPositionals: false }).values; }
  catch { throw new Error("Invalid command arguments. Use --help; tokens must be provided through files."); }
  if (values.help) { runtime.write(HELP); return; }
  if (Object.keys(values).some(key => !ALLOWED[command]!.includes(key))) throw new Error("An option is not supported by this command. Use --help.");
  const need = (name: string): string => {
    const value = values[name];
    if (typeof value !== "string" || !value.trim()) throw new Error(`--${name} is required.`);
    return value;
  };
  const path = () => typeof values.catalog === "string" ? resolve(values.catalog) : computeCatalogPath(runtime.env);
  if (command === "refresh" || command === "status") {
    const report = command === "refresh"
      ? await refreshComputeCatalog(resolve(need("config")), path(), runtime)
      : await refreshStatus(path(), runtime.now());
    runtime.write(JSON.stringify(report, null, 2));
    return;
  }
  if (command === "fetch") {
    // Check permission before opening operator credential files.
    if (runtime.env.ZENITH_LIVE_CATALOG_REFRESH !== "1") throw new Error("Set ZENITH_LIVE_CATALOG_REFRESH=1 to allow read-only official API collection.");
    const provider = z.enum(["aws", "gcp", "azure"]).parse(need("provider"));
    if ((typeof values.regions === "string") === (values["all-regions"] === true)) throw new Error("Choose exactly one of --regions or --all-regions.");
    const providerOptions = provider === "aws" ? ["aws-inventory"] : provider === "gcp" ? ["gcp-project", "gcp-token-file", "gcp-custom-machine", "gcp-custom-workloads"] : ["azure-subscription", "azure-token-file"];
    if (["aws-inventory", "gcp-project", "gcp-token-file", "gcp-custom-machine", "gcp-custom-workloads", "azure-subscription", "azure-token-file"].some(key => values[key] !== undefined && !providerOptions.includes(key))) throw new Error("Credential and inventory options must match the selected provider.");
    const request: ComputeCollectionRequest = {
      provider,
      ...(typeof values.regions === "string" ? { regions: values.regions.split(",").map(region => region.trim()) } : {}),
      ...(provider === "aws" ? { awsInventory: values["aws-inventory"] === true } : {}),
      ...(provider === "gcp" ? { gcpProject: need("gcp-project"), gcpCustomMachines: Array.isArray(values["gcp-custom-machine"]) ? values["gcp-custom-machine"] : undefined } : {}),
      ...(provider === "azure" ? { azureSubscription: need("azure-subscription") } : {}),
    };
    // Scope must be approved before reading an operator's token file. The collector
    // independently checks again so callers of the library have the same boundary.
    requireComputeCollectionScope(request, runtime.env, runtime.now);
    if (typeof values["gcp-custom-workloads"] === "string") {
      request.gcpCustomWorkloads = GcpCustomWorkloadsSchema.parse(await readBoundedJson(resolve(values["gcp-custom-workloads"]), 256 * 1024));
    }
    const output = resolve(need("out"));
    const manifest = await fetchComputeArchive(request, {
      env: runtime.env, fetch: runtime.fetch, now: runtime.now,
      ...(provider === "gcp" ? { gcpAccessToken: await readComputeAccessToken(need("gcp-token-file")) } : {}),
      ...(provider === "azure" ? { azureAccessToken: await readComputeAccessToken(need("azure-token-file")) } : {}),
    }, output);
    runtime.write(JSON.stringify({ archive: output, snapshots: manifest.files.length, provider, collectedAt: manifest.collectedAt }, null, 2));
    return;
  }
  if (command === "import") {
    const archives = Array.isArray(values.snapshots) ? values.snapshots : [];
    const inputs = Array.isArray(values.input) ? values.input : [];
    if (!archives.length && !inputs.length) throw new Error("Provide at least one --snapshots directory or --input envelope.");
    const options = { version: need("version"), generatedAt: typeof values["generated-at"] === "string" ? values["generated-at"] : runtime.now() };
    const output = resolve(need("out"));
    const canonicalOutput = await canonicalPath(output);
    for (const input of inputs) if (await canonicalPath(input) === canonicalOutput) throw new Error("Catalog output must not overwrite a raw snapshot input.");
    for (const archive of archives) {
      if (isInside(canonicalOutput, await canonicalPath(archive))) throw new Error("Catalog output must be outside its source archive.");
    }
    let inputBytes = 0;
    for (const input of inputs) {
      inputBytes += (await stat(resolve(input))).size;
      if (inputBytes > MAX_COMPUTE_JOIN_BYTES) throw new Error("Raw inputs exceed the 512 MiB in-memory join limit. Use snapshot archives for regional AWS imports.");
    }
    async function* parts() {
      for (const archive of archives) yield* importComputeArchiveParts(archive, options);
      const raw: RawComputeSnapshot[] = [];
      for (const input of inputs) raw.push(...parseRawComputeSnapshots(await readBoundedJson(resolve(input), MAX_RAW_COMPUTE_SNAPSHOT_BYTES)));
      if (raw.length) yield normalizeComputeSnapshots(raw, options);
    }
    if (output.endsWith(".sqlite")) {
      const coverage = await publishIndexedCatalog(parts(), output, options);
      runtime.write(JSON.stringify({ catalog: output, ...coverage }, null, 2));
      return;
    }
    const catalogs: ComputeCatalog[] = [];
    for await (const part of parts()) catalogs.push(part);
    const catalog = await saveComputeCatalog(mergeComputeCatalogs(catalogs, options), output);
    runtime.write(JSON.stringify({ catalog: output, version: catalog.version, generatedAt: catalog.generatedAt, coverage: catalog.coverage }, null, 2));
    return;
  }
  if (command === "inspect") {
    const catalog = await loadComputeCatalog(path());
    runtime.write(JSON.stringify({ version: catalog.version, generatedAt: catalog.generatedAt, coverage: catalog.coverage, warnings: catalog.warnings }, null, 2));
    return;
  }
  const request = await readBoundedJson(resolve(need("request")), 256 * 1024);
  if (values.offline && productionComputeEvidenceRequired(runtime.env)) throw Error("Offline replay is disabled for production reconciliation.");
  if (!values.offline) {
    if (values["latency-file"] || values["price-book"] || values.now) throw Error("Reconciled recommendations require current service time and operator-published evidence.");
    const workspaceId = need("workspace"), environmentId = need("environment");
    const targets = {
      aws: z.string().regex(/^\d{12}$/).optional().parse(values["aws-account"]),
      gcp: z.string().min(1).max(128).optional().parse(values["gcp-project"]),
      azure: z.string().uuid().toLowerCase().optional().parse(values["azure-subscription"]),
    };
    if (!Object.values(targets).some(Boolean)) throw Error("Supply a target AWS account, GCP project or Azure subscription for production reconciliation.");
    const requirements = ComputeRecommendationRequestSchema.parse(request);
    const now = runtime.now();
    const catalog = await loadAdmittedCatalog(path(), runtime.env.ZENITH_COMPUTE_RECONCILIATION_DIR, targets, Date.parse(now));
    const accountPricing = await readProductionAccountPricing(workspaceId, environmentId, targets, runtime.env.ZENITH_COMPUTE_PRICE_BOOK_DIR);
    const latencyObservations = (await Promise.all(requirements.audience.map(a => readAudienceObservations({ workspaceId, environmentId, audienceId: a.id })))).flat();
    let connectedProviders: ComputeProvider[] | undefined;
    if (requirements.selectionMode === "connected_offerings") {
      const { placementReads } = await import("../../src/lib/placement/recommend");
      const connections = await placementReads.connections(workspaceId);
      connectedProviders = (["aws", "gcp", "azure"] as const).filter(provider => {
        const target = canonicalComputeAccount(provider, targets[provider]);
        return target !== undefined && connections.some(c => c.workspaceId === workspaceId && c.verified &&
          c.provider === provider && canonicalComputeAccount(provider, c.accountId) === target);
      });
    }
    const result = recommendCompute(catalog, { ...requirements, latencyMetric: requirements.latencyMetric ?? "tcp_connect_p95_ms" },
      { now, accountPricing, latencyObservations, connectedProviders });
    runtime.write(JSON.stringify(result, null, 2));
    return;
  }
  if (["aws-account", "gcp-project", "azure-subscription", "workspace", "environment"].some(k => values[k])) throw Error("Set ZENITH_COMPUTE_RECONCILIATION_DIR to request verified account-specific recommendations.");
  const catalog = await loadComputeCatalog(path());
  const latencyObservations = typeof values["latency-file"] === "string" ? LatencyFileSchema.parse(await readBoundedJson(resolve(values["latency-file"]))) : undefined;
  const priceBook = typeof values["price-book"] === "string" ? PriceBookSchema.parse(await readBoundedJson(resolve(values["price-book"]), 128 * 1024 * 1024)) : undefined;
  const result = recommendCompute(catalog, request, { now: typeof values.now === "string" ? values.now : runtime.now(), latencyObservations, priceBook });
  runtime.write(JSON.stringify(result, null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  runComputeCatalogCli(process.argv.slice(2), { env: process.env, fetch, now: () => new Date().toISOString(), write: text => process.stdout.write(`${text}\n`) }).catch((error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.message : "Compute catalog command failed."}\n`);
    process.exitCode = 1;
  });
}
