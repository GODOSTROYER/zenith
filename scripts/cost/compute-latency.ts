/** Regional TCP sampling and coverage for operator-registered audiences. */
import { hostname } from "node:os";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { collectProbeSnapshot } from "../../src/lib/compute-catalog/probe";
import { publishProbeSnapshot, readProbeSnapshot } from "../../src/lib/compute-catalog/latency";
import { probeCoverage } from "../../src/lib/compute-catalog/probe-coverage";
import { ProbeConfigSchema, listProbeRegistrations, publishProbeRegistration, readProbeRegistration, verifyProbeOrigin } from "../../src/lib/compute-catalog/probe-registration";
import { loadComputeCatalog, readBoundedJson } from "../../src/lib/compute-catalog/store";

async function run() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: {
    config: { type: "string" }, help: { type: "boolean" }, catalog: { type: "string" }, "all-registered": { type: "boolean" }, "max-age-minutes": { type: "string" },
  } });
  if (values.help) {
    console.log("compute:latency [register|check|collect|status] --config <vantage.json>\nWith status use --config or --all-registered, and optional --catalog and --max-age-minutes. See deploy/compute-latency/README.md.");
    return;
  }
  const operation = positionals[0] ?? "collect";
  if (positionals.length > 1 || !["register", "check", "collect", "status"].includes(operation)) throw Error("Select register, check, collect or status.");
  if (operation !== "status" && (values.catalog !== undefined || values["max-age-minutes"] !== undefined || values["all-registered"])) throw Error("Catalog, registry scan and age options apply to status only.");
  if (values["all-registered"] && values.config) throw Error("Select a config or all registered audiences.");
  const maxAge = Number(values["max-age-minutes"] ?? 60);
  if (!Number.isFinite(maxAge) || maxAge <= 0 || maxAge > 1440) throw Error("Maximum age must be positive and at most 1440 minutes.");
  if (operation === "status" && values["all-registered"]) {
    const asOf = new Date();
    const catalog = values.catalog ? await loadComputeCatalog(values.catalog) : undefined;
    let audiences = 0, fresh = 0, excluded = 0;
    for await (const config of listProbeRegistrations()) {
      const report = probeCoverage(config, config, await readProbeSnapshot(config), catalog?.coverage ?? [], asOf, maxAge);
      console.log(JSON.stringify({ kind: "audience_coverage", ...report }));
      audiences++; fresh += report.fresh; excluded += report.excluded;
    }
    const complete = audiences > 0 && excluded === 0;
    console.log(JSON.stringify({ kind: "registry_summary", asOf: asOf.toISOString(), audiences, fresh, excluded, complete,
      catalogVersion: catalog?.version ?? null, scope: "registered_audiences",
      ...(audiences ? {} : { reason: "No registered audience configurations are visible in this registry. The intended audience and region coverage is unknown." }) }));
    if (!complete) process.exitCode = 2;
    return;
  }
  if (!values.config) throw Error("--config is required for this operation.");
  const config = ProbeConfigSchema.parse(await readBoundedJson(values.config, 512 * 1024));
  if (operation === "register") {
    console.log("Published audience registration to " + await publishProbeRegistration(config));
    return;
  }
  if (operation === "status") {
    const [snapshot, registration, catalog] = await Promise.all([
      readProbeSnapshot(config), readProbeRegistration(config), values.catalog ? loadComputeCatalog(values.catalog) : undefined,
    ]);
    const report = probeCoverage(config, registration, snapshot, catalog?.coverage ?? [], new Date(), maxAge);
    console.log(JSON.stringify(report, null, 2));
    if (!report.complete) process.exitCode = 2;
    return;
  }
  verifyProbeOrigin(config, hostname(), true);
  if (operation === "check") {
    console.log("Validated " + config.targets.length + " regional targets for this registered audience worker.");
    return;
  }
  const { snapshot, failedTargets } = await collectProbeSnapshot(config);
  await publishProbeSnapshot(snapshot);
  console.log(`Published ${snapshot.observations.length} regional p95s for ${snapshot.audienceId}.`);
  if (failedTargets.length) throw Error(`No verified observations for these targets: ${failedTargets.join(", ")}.`);
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  run().catch((error: unknown) => { console.error(error instanceof Error ? error.message : "Regional probe failed."); process.exitCode = 1; });
}
