/**
 * Plan stubs — slice S4 (35b Infrastructure plan, 48 Release draft: edit
 * service sizes).
 *
 * The changeset, its cost and the deploy plan are real. Missing: a node →
 * infrastructure-address map, a Terraform export of the *working copy* once a
 * revision is deployed, and environment-priced size options for one node. The
 * deployment checks (downtime / destructive / permissions) are a pure selector
 * over the changeset (`src/lib/view`), not a stub.
 */
import type { ServiceSize } from "@/lib/domain/types";
import { readStub } from "./define";
import { nameKey } from "./example";
import type { NodeRef } from "./shared";

/** node id → infrastructure address ("zenith_bucket.files") */
export type ResourceAddresses = Record<string, string>;

export interface TerraformPreview {
  /** what the files describe */
  source: "working" | "deployed";
  files: { path: string; content: string }[];
}

export interface SizePrice {
  size: ServiceSize;
  /** est. monthly USD for this node at this size, priced for the environment */
  monthlyUsd: number;
  basis: "catalog" | "flat_fallback";
  simulated: boolean;
}

const ADDRESS_TYPE: Record<string, string> = {
  object_store: "zenith_bucket",
  postgres: "zenith_postgres",
  redis: "zenith_redis",
  queue: "zenith_queue",
  email: "zenith_email",
  web: "zenith_service",
  worker: "zenith_worker",
  cron: "zenith_schedule",
  static: "zenith_site",
};

const addressFor = (node: NodeRef): string => {
  const type = ADDRESS_TYPE[node.kind ?? ""] ?? "zenith_service";
  const local = node.kind === "object_store" ? "files" : nameKey(node.name) || "node";
  return `${type}.${local}`;
};

const resourceAddresses = readStub(
  {
    id: "plan.resourceAddresses",
    kind: "read",
    summary:
      "Map each manifest node of an environment's plan to the infrastructure address the provider will create (`zenith_bucket.files`, `aws_s3_bucket.files`), from the provider plan steps or the export bundle's resource names. Unknown nodes are omitted, never guessed.",
    screens: ["35b"],
    replaceWith: "POST /api/environments/[id]/plan-steps (ProviderPlanStep) / GET /api/environments/[id]/export resource names",
    label: "Example resource names",
  },
  (_environmentId: string, opts: { nodes: NodeRef[] }): ResourceAddresses =>
    Object.fromEntries(opts.nodes.map((n) => [n.id, addressFor(n)]))
);

const terraformPreview = readStub(
  {
    id: "plan.terraformPreview",
    kind: "read",
    summary:
      "Terraform files for the environment's working copy (the draft), even after a first deploy — today the export route exports the deployed revision once one exists. Add `?source=working` to GET /api/environments/[id]/export.",
    screens: ["35b"],
    replaceWith: "GET /api/environments/[id]/export (src/app/api/environments/[id]/export/route.ts)",
    label: "Example Terraform — exports show the deployed revision today",
  },
  (_environmentId: string, opts: { source: "working"; nodes: NodeRef[] }): TerraformPreview => ({
    source: opts.source,
    files: [
      {
        path: "main.tf",
        content: opts.nodes
          .map((n) => {
            const [type, local] = addressFor(n).split(".");
            return `resource "${type}" "${local}" {\n  name = "${n.name}"\n}\n`;
          })
          .join("\n"),
      },
    ],
  })
);

/** Flat per-size monthly figures in the same proportion as the price table (small $7, standard $14). */
const SIZE_USD: Record<ServiceSize, number> = { nano: 4, small: 7, standard: 14, performance: 28 };

const nodeSizePrices = readStub(
  {
    id: "plan.nodeSizePrices",
    kind: "read",
    summary:
      "Price one node at each candidate size for an environment's provider and region (est. monthly USD, with basis and simulated flags), so a size picker can show a price per option. Server-side because the environment pricer (`pricerFor`) is not client-safe. Old name: cost.priceNodeVariants.",
    screens: ["48", "19", "39"],
    replaceWith: "pricerFor (src/lib/cost/estimate.ts) + nodeMonthlyCostUsd (src/lib/cost/pricing.ts)",
    label: "Example prices — estimates for this environment aren't available here yet",
  },
  (_environmentId: string, _nodeId: string, opts: { sizes: ServiceSize[]; replicas?: number }): SizePrice[] =>
    opts.sizes.map((size) => ({ size, monthlyUsd: SIZE_USD[size] * (opts.replicas ?? 1), basis: "flat_fallback", simulated: false }))
);

export const plan = { resourceAddresses, terraformPreview, nodeSizePrices } as const;
