/**
 * Catalogue stubs — slice S7 (12 Add service, 39 Service setup).
 *
 * The catalogue itself (cards, categories, copy, which kinds exist) is static
 * product copy that S7 writes beside its panel; every "add" maps to an existing
 * action (`system.addService`, `system.addResource`, `system.addRoute`). What
 * has no backend: an environment-priced "+$8/mo" per card before anything is
 * staged, and adding a template without replacing the draft.
 */
import { readStub, writeStub } from "./define";
import { seeded } from "./example";

export interface CatalogEstimate {
  itemId: string;
  /** est. monthly USD of the item at its default size, priced for the environment; null when billed elsewhere */
  monthlyUsd: number | null;
  /** external / referenced items cost Zenith nothing ("Billed separately") */
  billedSeparately: boolean;
  basis: "catalog" | "flat_fallback";
  simulated: boolean;
}

/** The design's card prices (12), keyed by the catalogue item id S7 uses. */
const DESIGN_USD: Record<string, number | null> = {
  "github-repository": 8,
  "docker-image": 8,
  "web-service": 12,
  "private-api": 8,
  "background-worker": 5,
  "scheduled-task": 4,
  postgresql: 18,
  mysql: 16,
  mongodb: 16,
  redis: 6,
  "object-storage": 3,
  "persistent-volume": 3,
  supabase: null,
  "external-database": null,
  "template-web-app-database": 26,
  "template-worker-queue": 11,
};

const estimate = readStub(
  {
    id: "catalog.estimate",
    kind: "read",
    summary:
      "Price one catalogue item at its default size for an environment's provider and region before it is staged (est. monthly USD, or billed separately for external/referenced items), with basis and simulated flags. Equivalent to planning the item's add action against a probe manifest; one call per card or one batched call per category.",
    screens: ["12", "39"],
    replaceWith: "planAction(\"system.addService\" | \"system.addResource\") → costDeltaUsd; estimateManifestCost (src/lib/cost/estimate.ts)",
    label: "Example prices — estimates for this environment aren't available here yet",
  },
  (environmentId: string, itemId: string): CatalogEstimate => {
    const known = DESIGN_USD[itemId];
    const monthlyUsd = known !== undefined ? known : seeded("catalog.estimate", environmentId, itemId).int(3, 24);
    return { itemId, monthlyUsd, billedSeparately: monthlyUsd === null, basis: "flat_fallback", simulated: false };
  }
);

const addTemplate = writeStub<[projectId: string, environmentId: string, templateId: string]>({
  id: "catalog.addTemplate",
  kind: "write",
  summary:
    "Add a template's services, resources and bindings to the existing draft (additive merge, names de-duplicated), plan-first with the cost delta. `project.applyBlueprint` replaces the whole working copy instead. Old name: project.mergeBlueprint.",
  screens: ["12"],
  replaceWith: "project.applyBlueprint (src/lib/actions/defs/project.ts — replaces the draft)",
  label: "Adding a template to an existing draft isn't available yet",
});

export const catalog = { estimate, addTemplate } as const;
