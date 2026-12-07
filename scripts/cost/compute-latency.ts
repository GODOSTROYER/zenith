/** Run at an operator-registered audience location. */
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { collectProbeSnapshot } from "../../src/lib/compute-catalog/probe";
import { publishProbeSnapshot } from "../../src/lib/compute-catalog/latency";
import { readBoundedJson } from "../../src/lib/compute-catalog/store";

async function run() {
  const { values } = parseArgs({ options: { config: { type: "string" }, help: { type: "boolean" } } });
  if (values.help) {
    console.log("compute:latency --config <vantage.json>\nRun from the registered audience vantage. See deploy/compute-latency/README.md.");
    return;
  }
  if (!values.config) throw new Error("--config is required.");
  const { snapshot, failedTargets } = await collectProbeSnapshot(await readBoundedJson(values.config, 512 * 1024));
  await publishProbeSnapshot(snapshot);
  console.log(`Published ${snapshot.observations.length} regional p95s for ${snapshot.audienceId}.`);
  if (failedTargets.length) throw new Error(`No verified observations for these targets: ${failedTargets.join(", ")}.`);
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  run().catch((error: unknown) => { console.error(error instanceof Error ? error.message : "Regional probe failed."); process.exitCode = 1; });
}
