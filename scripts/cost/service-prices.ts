import { parseArgs } from "node:util";
import { readBoundedBytes } from "../../src/lib/compute-catalog/store";
import { canonicalPath } from "../../src/lib/compute-catalog/paths";
import { defaultManifestPath, requireScope } from "../release/scope";
import { collectTariffs } from "./service-prices/native";
import { publishTariffs, queryTariffs } from "./service-prices/database";

async function main() {
  const { values: v, positionals } = parseArgs({ allowPositionals: true, options: {
    db: { type: "string" }, provider: { type: "string" }, service: { type: "string" }, region: { type: "string" },
    sku: { type: "string" }, limit: { type: "string" }, "after-id": { type: "string" },
    "gcp-project": { type: "string" }, "gcp-token-file": { type: "string" },
  } });
  if (positionals.length !== 1 || !v.db) throw Error("Use sync or query with --db PATH. Use a separate database for each provider and service filter.");
  if (positionals[0] === "query") return queryTariffs(v.db, { service: v.service, region: v.region, sku: v.sku, limit: v.limit ? Number(v.limit) : undefined, afterId: v["after-id"] ? Number(v["after-id"]) : undefined });
  const provider = v.provider;
  if (positionals[0] !== "sync" || (provider !== "aws" && provider !== "gcp" && provider !== "azure")) throw Error("For sync specify --provider aws, gcp or azure.");
  if (process.env.ZENITH_LIVE_SERVICE_PRICES !== "1") throw Error("Set ZENITH_LIVE_SERVICE_PRICES=1 for provider collection.");
  const scope = requireScope("service-prices", provider === "gcp" ? "gcp" : "public");
  const destination = await canonicalPath(v.db);
  const inputs = await Promise.all([defaultManifestPath(), ...(v["gcp-token-file"] ? [v["gcp-token-file"]] : [])].map(canonicalPath));
  if ([destination, destination + ".sync-lock.sqlite"].some(path => inputs.includes(path))) throw Error("The database path overlaps a protected input.");
  let gcpToken: string | undefined;
  if (provider === "gcp") {
    if (!v["gcp-project"] || v["gcp-project"] !== scope.manifest.sandboxes.gcp.projectId || !v["gcp-token-file"]) throw Error("GCP requires the approved billing project and --gcp-token-file.");
    gcpToken = (await readBoundedBytes(v["gcp-token-file"], 16_384)).toString("utf8").trim();
    if (!gcpToken || /\s/.test(gcpToken)) throw Error("Invalid token file.");
  }
  const authorizedFetch: typeof fetch = (url, init) => {
    const current = requireScope("service-prices", provider === "gcp" ? "gcp" : "public");
    if (current.digest !== scope.digest) throw Error("The approved scope changed during collection.");
    return fetch(url, init);
  };
  const rows = collectTariffs({ provider, service: v.service, gcpProject: v["gcp-project"], gcpToken }, authorizedFetch);
  return publishTariffs(destination, provider, v.service, rows);
}
main().then(result => console.log(JSON.stringify(result, null, 2))).catch(error => {
  console.error(error instanceof Error ? error.message : "Price catalog operation failed."); process.exitCode = 1;
});
