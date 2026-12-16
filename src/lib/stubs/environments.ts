/**
 * Environment stubs — slice S9 (25 Create environment, 26 Compare), also
 * Wave 0's environment switcher (24).
 *
 * Environments, `env.create` and `env.clone` are real. The working manifest is
 * project-wide: environments differ only by the revision they run, so a
 * per-environment service subset or reduced capacity needs a manifest overlay
 * (an architectural change). There is no lifetime/expiry, `env.clone` keeps the
 * source's class (cloning Production makes another production environment),
 * and the create plan prices nothing.
 */
import type { EnvironmentClass } from "@/lib/domain/types";
import { readStub, writeStub } from "./define";
import { EXAMPLE_NOW, nameKey, seeded, shiftMinutes } from "./example";
import type { NodeRef } from "./shared";

export interface EnvironmentDraft {
  /** "Copy Production" source; absent for Blank */
  sourceEnvironmentId?: string;
  connectionId?: string;
  region?: string;
  /** subset of manifest node ids to run; absent = all */
  serviceIds?: string[];
  capacity?: "same" | "reduced";
}

export interface EnvironmentEstimate {
  /** node id → est. monthly USD in the new environment ("$8") */
  perNodeMonthlyUsd: Record<string, number>;
  /** "Additional cost $24/mo" */
  totalMonthlyUsd: number;
  basis: "catalog" | "flat_fallback";
  simulated: boolean;
}

export type EnvironmentLifetime = { kind: "persistent" } | { kind: "expires"; expiresAt: string };

export interface EnvironmentOverlay {
  environmentId: string;
  /** node ids this environment runs ("Services · 5 selected") */
  serviceIds: string[];
  capacity: "same" | "reduced";
}

/** The design's reduced-capacity staging prices (25): total $24. */
const DESIGN_USD: Record<string, number> = { api: 8, postgres: 7, web: 5, worker: 2, redis: 2 };

const estimate = readStub(
  {
    id: "environments.estimate",
    kind: "read",
    summary:
      "Price a proposed environment before it exists: per node and total est. monthly USD for the chosen hosting, region, service subset and capacity, with basis and simulated flags. The create/clone plan returns costDeltaUsd 0 today; estimateForEnvironment is server-only.",
    screens: ["25", "24"],
    replaceWith: "estimateForEnvironment (src/lib/cost/environment.ts); env.create plan (src/lib/actions/defs/env.ts)",
    label: "Example estimate — the new environment isn't priced yet",
  },
  (projectId: string, draft: EnvironmentDraft, hints: { nodes: NodeRef[] }): EnvironmentEstimate => {
    const chosen = draft.serviceIds ? hints.nodes.filter((n) => draft.serviceIds!.includes(n.id)) : hints.nodes;
    const perNodeMonthlyUsd = Object.fromEntries(
      chosen.map((n) => [n.id, DESIGN_USD[nameKey(n.name)] ?? seeded("environments.estimate", projectId, n.id).int(2, 9)])
    );
    return {
      perNodeMonthlyUsd,
      totalMonthlyUsd: Object.values(perNodeMonthlyUsd).reduce((s, v) => s + v, 0),
      basis: "flat_fallback",
      simulated: false,
    };
  }
);

const createFrom = writeStub<[sourceEnvironmentId: string, input: { name: string; class: EnvironmentClass }]>({
  id: "environments.createFrom",
  kind: "write",
  summary:
    "Copy an environment's hosting, region, budget and policy into a new environment of a chosen class ({ environmentId }) — `env.clone` plus a `class` override so \"Copy Production\" makes a staging environment. Data and secrets are never copied.",
  screens: ["25"],
  replaceWith: "env.clone (src/lib/actions/defs/env.ts) — keeps the source's class",
  label: "Copying Production into a non-production environment isn't available yet — start blank",
});

const lifetime = readStub(
  {
    id: "environments.lifetime",
    kind: "read",
    summary:
      "Whether an environment is persistent or expires (preview environments: \"24h left\"), with the expiry time. Needs a TTL on Environment, an expiry job and an `env.setLifetime` action.",
    screens: ["24", "25"],
    replaceWith: "none — Environment has no expiry (src/lib/domain/types.ts)",
    label: "Every environment is persistent today",
  },
  (_environmentId: string, hints: { name?: string; now?: string } = {}): EnvironmentLifetime =>
    /preview/i.test(hints.name ?? "")
      ? { kind: "expires", expiresAt: shiftMinutes(hints.now ?? EXAMPLE_NOW, 24 * 60) }
      : { kind: "persistent" }
);

const setLifetime = writeStub<[environmentId: string, lifetime: { kind: "persistent" } | { kind: "expires"; hours: number }]>({
  id: "environments.setLifetime",
  kind: "write",
  summary: "Make an environment persistent or set it to expire after N hours (env.setLifetime); expiry tears it down through the normal plan.",
  screens: ["25"],
  replaceWith: "none",
  label: "Expiring environments aren't available yet",
});

const overlay = readStub(
  {
    id: "environments.overlay",
    kind: "read",
    summary:
      "Which manifest nodes an environment runs and at what capacity (same / reduced). Needs a per-environment overlay on the project-wide manifest — an architectural change (project-views map, open question 5). Old names: environments.serviceSelection, environments.capacityProfile.",
    screens: ["25"],
    replaceWith: "none — the working manifest is project-wide",
    label: "Every environment runs all services at the same capacity today",
  },
  (environmentId: string, hints: { nodes: NodeRef[] }): EnvironmentOverlay => ({
    environmentId,
    serviceIds: hints.nodes.map((n) => n.id),
    capacity: "same",
  })
);

const setOverlay = writeStub<[environmentId: string, input: { serviceIds: string[]; capacity: "same" | "reduced" }]>({
  id: "environments.setOverlay",
  kind: "write",
  summary: "Store an environment's service subset and capacity profile in its overlay; the next plan for that environment applies it.",
  screens: ["25"],
  replaceWith: "none",
  label: "Choosing services or capacity per environment isn't available yet",
});

export const environments = { estimate, createFrom, lifetime, setLifetime, overlay, setOverlay } as const;
