/**
 * Manual management mode: the exact OpenTofu workspace Zenith would apply,
 * compiled for the person to run themselves.
 *
 *   manifest ─buildDesiredState─▶ ResourceGraph ─findGraphProblems─▶ (refuse)
 *            ─compileGraph(platform drivers)─▶ fragments ─assembleWorkspace─▶ TofuWorkspace
 *
 * These are the execution plane's own functions (src/lib/execution/graph.ts,
 * src/lib/execution/compile.ts, src/lib/tofu/workspace.ts) with the same
 * driver lookup the worker uses (platformDriverLookup). Nothing here writes
 * HCL. Two deliberate differences from a Zenith-run apply, both because the
 * person runs it with their own shell credentials:
 *   - the state backend is LOCAL (`terraform.tfstate` next to the files) instead
 *     of the connection's bucket — there is no verified connection to name one;
 *   - no connection bootstrap context is passed to the drivers, so AWS IAM
 *     permission boundaries use the standard Zenith bootstrap policy names in
 *     the account the shell credentials belong to (the "standalone rendering"
 *     path drivers document).
 * No credentials and no secret values are ever part of the workspace: the
 * assembler refuses credential-shaped keys, and Zenith-delivered secret values
 * are written by the worker after apply, never compiled.
 */
import type { Environment } from "@/lib/domain/types";
import { buildDesiredState, findGraphProblems } from "@/lib/execution/graph";
import { compileGraph, providerSetFor } from "@/lib/execution/compile";
import { baseTags } from "@/lib/execution/session";
import type { ProductContext } from "@/lib/execution/ports";
import { platformDriverLookup } from "@/lib/platform/driver-lookup";
import { registerAwsDrivers } from "@/lib/providers/aws/drivers";
import { registerGcpDrivers } from "@/lib/providers/gcp";
import { registerAzureDrivers } from "@/lib/providers/azure";
import { registerOciDrivers } from "@/lib/providers/oci";
import type { ProviderKey, ResourceGraph } from "@/lib/resources/types";
import { assembleWorkspace, TofuWorkspaceError } from "@/lib/tofu/workspace";
import { TOFU_VERSION, type TofuWorkspace } from "@/lib/tofu/types";

/** Providers whose environments Zenith applies through OpenTofu (kubernetes/zenith use render + server-side apply). */
export const TOFU_TARGETS = ["aws", "gcp", "azure", "oci"] as const;
export type TofuTarget = (typeof TOFU_TARGETS)[number];
const isTofuTarget = (p: string): p is TofuTarget => (TOFU_TARGETS as readonly string[]).includes(p);

/** Local state file the workspace's backend names (relative to the workspace directory). */
export const LOCAL_STATE_PATH = "terraform.tfstate";
const DEFAULT_AWS_REGION = "us-east-1";
const AWS_REGION = /^[a-z]{2}(?:-gov|-iso[a-z]?)?-[a-z]+-\d$/;

/** A refusal the caller can show as-is: what is wrong and what to do. */
export class ManualExportError extends Error {
  readonly fix: string;
  readonly status: number;
  constructor(message: string, fix: string, status = 422) {
    super(message);
    this.name = "ManualExportError";
    this.fix = fix;
    this.status = status;
  }
}

export type ManualSource =
  | { kind: "revision"; revisionId: string; number: number }
  | { kind: "working" };

export interface ManualExportInput {
  workspace: { id: string; name: string; slug: string };
  project: { id: string; name: string; slug: string };
  environment: Environment;
  /** the environment's connection (product store), when it has one */
  connection?: { provider: string; region?: string };
  /** stored manifest (V1 or V2), unparsed */
  manifest: unknown;
  source: ManualSource;
}

export interface ManualTarget {
  provider: TofuTarget;
  region: string;
  /** how the target was chosen, one sentence, shown in the README */
  reason: string;
}

export interface ManualWorkspace {
  target: ManualTarget;
  graph: ResourceGraph;
  ws: TofuWorkspace;
  /** upgrade/expansion notes from the desired-state builder */
  notes: string[];
}

/** The environment's target cloud: its chosen target, else its connection; sandbox/localstack stand in for AWS. */
export function resolveManualTarget(env: Environment, connection?: { provider: string; region?: string }): ManualTarget {
  if (env.target) {
    const provider = env.target.provider;
    if (provider === "sandbox" || provider === "localstack") return awsStandIn(env, connection, `the environment's target is the ${provider} simulator`);
    if (!isTofuTarget(provider)) throw unsupported(provider);
    return { provider, region: env.target.region, reason: "the environment's chosen target" };
  }
  const provider = connection?.provider;
  if (!provider) {
    throw new ManualExportError(
      `Environment "${env.name}" has neither a target cloud nor a cloud connection, so there is no provider to compile for.`,
      "Choose a target cloud and region for this environment (Deploy → placement), then download again.",
      400,
    );
  }
  if (provider === "sandbox" || provider === "localstack") return awsStandIn(env, connection, `the environment runs on the ${provider} connection, which has no real cloud`);
  if (!isTofuTarget(provider)) throw unsupported(provider);
  return { provider, region: env.region, reason: `the environment's ${provider} connection` };
}

function awsStandIn(env: Environment, connection: { region?: string } | undefined, why: string): ManualTarget {
  const candidate = env.target?.region ?? env.region ?? connection?.region;
  const region = candidate && AWS_REGION.test(candidate) ? candidate : DEFAULT_AWS_REGION;
  return {
    provider: "aws",
    region,
    reason: `${why}; Zenith compiled the AWS workspace instead${region === candidate ? "" : ` in ${DEFAULT_AWS_REGION} (the environment's region "${candidate ?? "none"}" is not an AWS region)`}. Choose a target cloud for this environment to compile for another provider or region`,
  };
}

function unsupported(provider: string): ManualExportError {
  const how = provider === "kubernetes" || provider === "zenith"
    ? "Zenith realizes it by rendering manifests and applying them server-side, not through OpenTofu, so there is no OpenTofu workspace to download"
    : "Zenith has no OpenTofu drivers for it";
  return new ManualExportError(
    `Manual mode cannot export an OpenTofu workspace for provider "${String(provider).slice(0, 40)}": ${how}.`,
    `Pick a target on ${TOFU_TARGETS.join(", ")} for this environment, or use a Zenith-managed mode.`,
  );
}

let registered = false;
function ensureDrivers(): void {
  if (registered) return;
  // The OpenTofu provider drivers only; registration is idempotent and performs no I/O.
  registerAwsDrivers();
  registerGcpDrivers();
  registerAzureDrivers();
  registerOciDrivers();
  registered = true;
}

const message = (err: unknown): string => (err instanceof Error ? err.message : String(err)).slice(0, 600);

/** Compile the environment's manifest into the workspace Zenith would apply, with a local state backend. */
export function compileManualWorkspace(input: ManualExportInput): ManualWorkspace {
  const target = resolveManualTarget(input.environment, input.connection);
  ensureDrivers();
  const env = input.environment;
  const product: ProductContext = {
    workspace: input.workspace,
    project: input.project,
    environment: {
      id: env.id, name: env.name, class: env.class,
      provider: target.provider as ProviderKey, region: target.region,
      baseDomain: env.baseDomain, connectionId: env.connectionId, policies: env.policies,
      ...(env.deployedRevisionId ? { deployedRevisionId: env.deployedRevisionId } : {}),
    },
    revision: {
      id: input.source.kind === "revision" ? input.source.revisionId : "working-copy",
      number: input.source.kind === "revision" ? input.source.number : 0,
      manifest: input.manifest,
    },
  };

  const desired = buildDesiredState(product);
  if (!desired.graph) {
    throw new ManualExportError(
      `The ${input.source.kind === "revision" ? `revision ${input.source.number}` : "working copy"} manifest cannot be compiled for ${target.provider}: ${desired.problems.join(" ")}`,
      "Fix the manifest in the project editor, then download again.",
    );
  }
  const graph = desired.graph;
  const problems = findGraphProblems(graph, target.provider, platformDriverLookup);
  if (problems.length) {
    throw new ManualExportError(
      `Zenith would refuse to apply this environment on ${target.provider}, so it will not hand you a workspace for it: ${problems.slice(0, 5).join(" ")}${problems.length > 5 ? ` (+${problems.length - 5} more)` : ""}`,
      "Change the listed services/resources (e.g. replace blueprint sources with a container image or git source), save, then download again.",
    );
  }

  const tags = baseTags({ workspaceId: input.workspace.id, environmentId: env.id, product });
  try {
    const { fragments } = compileGraph({ graph, environmentId: env.id, region: target.region, tags, drivers: platformDriverLookup });
    const ws = assembleWorkspace({
      graph, fragments, providerSet: providerSetFor(target.provider), region: target.region, tags,
      backend: { kind: "local", path: LOCAL_STATE_PATH },
    });
    return { target, graph, ws, notes: desired.notes };
  } catch (err) {
    if (err instanceof ManualExportError) throw err;
    const refused = err instanceof TofuWorkspaceError ? `The infrastructure configuration was refused: ${message(err)}` : message(err);
    throw new ManualExportError(
      `Zenith could not compile the OpenTofu workspace for ${target.provider}/${target.region}: ${refused}`,
      "This is the same refusal a Zenith-run deploy would hit; fix the named service or resource in the manifest and download again.",
    );
  }
}

export { TOFU_VERSION };
