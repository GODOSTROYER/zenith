import { stat } from "node:fs/promises";
import { indexedProviderRegions } from "../../../src/lib/compute-catalog/indexed-store";
import { loadComputeCatalog, MAX_INDEXED_BYTES } from "../../../src/lib/compute-catalog/store";
import type { ComputeProvider } from "../../../src/lib/compute-catalog/types";

export async function* providerRegions(file: string, provider: ComputeProvider) {
  if (file.endsWith(".sqlite")) {
    const info = await stat(file);
    if (!info.isFile() || info.size > MAX_INDEXED_BYTES) throw new Error("Invalid indexed hardware catalog file or size.");
    yield* indexedProviderRegions(file, provider);
  } else {
    const catalog = await loadComputeCatalog(file);
    const scope = catalog.coverage.find(s => s.provider === provider);
    for (const region of scope?.regions ?? []) yield { region, offers: catalog.offers.filter(o => o.provider === provider && o.region === region) };
  }
}
