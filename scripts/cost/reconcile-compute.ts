import { parseArgs } from "node:util";
import { reconcileProductionCatalog } from "../../src/lib/compute-catalog/production-reconciliation";
import { computeCatalogPath } from "../../src/lib/compute-catalog/store";

async function main() {
  const { values } = parseArgs({ options: {
    config: { type: "string" }, catalog: { type: "string" }, out: { type: "string" }, "gcp-token-file": { type: "string" },
    "azure-token-file": { type: "string" }, "max-age-hours": { type: "string", default: "24" },
  } });
  if (!values.out) throw Error("Supply --out NEW_PRIVATE_DIRECTORY to retain account evidence and the coverage report.");
  const report = await reconcileProductionCatalog({ config: values.config, catalog: values.catalog ?? computeCatalogPath(), out: values.out,
    maxAgeHours: Number(values["max-age-hours"]), gcpTokenFile: values["gcp-token-file"], azureTokenFile: values["azure-token-file"] },
    { env: process.env, fetch, now: () => new Date().toISOString() });
  console.log(JSON.stringify({ state: report.state, assessedAt: report.assessedAt, verifiedInventory: report.admissions.rows,
    exclusions: report.exclusions.rows, coverage: "coverage.json" }));
  if (report.state !== "verified") process.exitCode = 2;
}
main().catch(error => {
  console.error(error instanceof Error ? error.message : "Reconciliation failed.");
  process.exitCode = 1;
});
