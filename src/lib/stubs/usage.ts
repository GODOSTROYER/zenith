/**
 * Usage stubs — slice S1 (01 cards, 06 Usage, 42 Usage & billing).
 *
 * Every figure here already exists server-side: `overview/page.tsx` prices each
 * environment's changeset. What is missing is a reusable workspace-level read
 * the Usage pages can call. Infrastructure estimates only — never an invoice.
 */
import { readStub } from "./define";
import { nameKey, seeded } from "./example";

export interface ProjectCostRow {
  projectId: string;
  name: string;
  /** provider display name for the project's production (or first) environment: "Zenith", "AWS", "Sandbox" */
  provider: string;
  /** true when that environment runs on Sandbox/LocalStack — "Simulated: not billed" must show */
  simulated: boolean;
  /** services + resources Zenith manages in the deployed manifest (working manifest when never deployed) */
  serviceCount: number;
  /** est. monthly USD of what is deployed (working copy when never deployed) */
  monthlyUsd: number;
  basis: "deployed" | "working";
  /** referenced/external resources billed outside Zenith ("Orbit's external PostgreSQL database…") */
  billedSeparately: string[];
}

export interface WorkspaceEstimate {
  totalUsd: number;
  /** part of the total that is simulated (Sandbox/LocalStack) */
  simulatedUsd: number;
  /** flat-rate fallback provenance labels, deduplicated (`FLAT_FALLBACK_LABEL` chips) */
  fallbackLabels: string[];
  projects: ProjectCostRow[];
}

const DESIGN: Record<string, Omit<ProjectCostRow, "projectId" | "name">> = {
  atlas: { provider: "Zenith", simulated: false, serviceCount: 5, monthlyUsd: 65, basis: "deployed", billedSeparately: [] },
  orbit: { provider: "AWS", simulated: false, serviceCount: 3, monthlyUsd: 36, basis: "deployed", billedSeparately: ["PostgreSQL database"] },
  meridian: { provider: "Zenith", simulated: false, serviceCount: 0, monthlyUsd: 0, basis: "working", billedSeparately: [] },
};

const workspaceEstimate = readStub(
  {
    id: "usage.workspaceEstimate",
    kind: "read",
    summary:
      "Derivable today: lift the per-project, per-environment pricing in `overview/page.tsx` (diffManifests with `environmentPricer`) into a shared server module and expose it as one workspace read — total, simulated share, flat-fallback labels, and one row per project with provider, node count, deployed (or working) est. $/mo and the referenced resources billed elsewhere.",
    screens: ["01", "06", "42"],
    replaceWith: "src/app/(product)/overview/page.tsx (workspaceWorking / workspaceDeployed derivation) → shared server module",
    label: "Example costs — not this workspace's estimate",
  },
  (workspaceId: string, opts: { projects: { id: string; name: string }[] }): WorkspaceEstimate => {
    const rows = opts.projects.map((p): ProjectCostRow => {
      const known = DESIGN[nameKey(p.name)];
      if (known) return { projectId: p.id, name: p.name, ...known };
      const r = seeded("usage.workspaceEstimate", workspaceId, p.id);
      const serviceCount = r.int(1, 6);
      return {
        projectId: p.id,
        name: p.name,
        provider: r.pick(["Zenith", "AWS"]),
        simulated: false,
        serviceCount,
        monthlyUsd: serviceCount * r.int(6, 16),
        basis: "deployed",
        billedSeparately: [],
      };
    });
    return {
      totalUsd: rows.reduce((s, r) => s + r.monthlyUsd, 0),
      simulatedUsd: rows.filter((r) => r.simulated).reduce((s, r) => s + r.monthlyUsd, 0),
      fallbackLabels: [],
      projects: rows,
    };
  }
);

export const usage = { workspaceEstimate } as const;
