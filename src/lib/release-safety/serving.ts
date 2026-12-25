/**
 * What a provider must show before Zenith says a revision is live, and what is kept so the revision
 * can be restored later. Provider-neutral types; the AWS reads are in `./aws`.
 *
 * `unknown` never collapses into another answer: a read that failed, was throttled, was incomplete or
 * changed while it was being taken is `unknown`, with a fixed reason code and short text that carries
 * no credential, environment value or response body.
 */
import type { DriverContext } from "@/lib/drivers/types";
import type { ResourceGraph, ResourceNode } from "@/lib/resources/types";
import type { RestoreFacts, RestoreTarget } from "./rollback-decision";

/** One environment variable a release reads from a secret store, pinned to the version its tasks started with. */
export interface SecretPin {
  env: string;
  secretArn: string;
  jsonKey?: string;
  /** the exact version; absent when it could not be established, and then `unpinned` says why */
  versionId?: string;
  unpinned?: "changed_since_start" | "unreadable" | "unsupported_reference" | "pending_deletion";
}

/**
 * The configuration a verified release was running with. It holds names, references and digests only:
 * plain environment VALUES stay in the provider's task definition and are covered by `configurationDigest`.
 */
export interface EffectiveRelease {
  format: "zenith.effective-release.v1";
  provider: "aws";
  serviceAddress: string;
  imageDigest: string;
  taskDefinitionArn: string;
  /** digest of the whole task definition without its image and without secret version selectors */
  configurationDigest: string;
  containerName: string;
  containerPorts: number[];
  environmentKeys: string[];
  secrets: SecretPin[];
  /** the HTTPS hostnames routed to the service when it was verified; empty for a service without one */
  hosts?: string[];
  observedAt: string;
}

export interface ServingReadback {
  supported: boolean;
  digest?: string;
  /** false when the rollout is not settled or the state could not be established */
  steady?: boolean;
  detail?: string;
  effective?: EffectiveRelease;
}

/* ----------------------------- proof for a host ---------------------------- */

export type ProofVerdict =
  /** every link held, twice, around an independent HTTPS request */
  | "proven"
  /** a link was read and says something else is served */
  | "contradicted"
  /** a link could not be established; says nothing about the application */
  | "unproven";

export interface ProofLink {
  step: "dns" | "load_balancer" | "listener" | "rule" | "target_group" | "targets" | "tasks" | "https";
  verdict: ProofVerdict;
  /** fixed code, e.g. `mixed_task_definitions` */
  code: string;
  detail: string;
}

export interface HostProofInput {
  graph: ResourceGraph;
  service: ResourceNode;
  host: string;
  /** the path requested over HTTPS (the health path of the route) */
  path: string;
  /** false when `path` is not a declared health path, so a 4xx there says nothing; default true */
  healthPath?: boolean;
  /** the path of the published URL; it must reach the same target group */
  urlPath: string;
  approvedDigest: string;
}

export interface HostProof {
  host: string;
  path: string;
  urlPath: string;
  verdict: ProofVerdict;
  links: ProofLink[];
  /** the digest the provider reports for every task that can receive a request */
  servedDigest?: string;
  https?: { address: string; status: number; certificateSerial: string; certificateExpiresAt?: string; redirect?: "same_host"; bodyDigest?: string; knownResponse: "not_configured" | "matched" | "different" };
  attempts: number;
  checkedAt: string;
}

/** The exact claim a `proven` verdict makes. Stored with the evidence so nobody has to infer it. */
export const PROOF_STATEMENT =
  "At the recorded time the provider reported that the hostname is an alias of this environment's load balancer with no other address record, that its HTTPS listener forwards the checked paths only to this service's target group, and that every target eligible for new requests is a running task whose image digest is the approved digest. Every address the hostname resolved to belonged to that load balancer. An independent HTTPS request to the hostname reached one of them, received the certificate attached to the listener, and got a successful response. It does not prove which single task answered that request, what other paths or hosts serve, what connections opened before the cutover still reach, or what is served later.";

export interface ServingProofPort {
  proveServing(ctx: DriverContext, input: HostProofInput): Promise<HostProof>;
}

/** An adapter that can put a recorded release back exactly. `supported` answers per provider. */
export interface ReleaseRestorePort {
  supported(ctx: DriverContext): boolean;
  readFacts(ctx: DriverContext, service: ResourceNode, input: { imageUri: string; release: EffectiveRelease }): Promise<RestoreFacts>;
  restore(ctx: DriverContext, service: ResourceNode, target: RestoreTarget): Promise<{ detail?: string }>;
}

export function restorePortOf(workloads: unknown): ReleaseRestorePort | undefined {
  const r = (workloads as { restore?: Partial<ReleaseRestorePort> } | undefined)?.restore;
  return typeof r?.supported === "function" && typeof r.readFacts === "function" && typeof r.restore === "function" ? (r as ReleaseRestorePort) : undefined;
}

/** Narrow a workloads adapter to one that can prove a hostname; adapters without it stay unproven. */
export function servingProofOf(workloads: unknown): ServingProofPort | undefined {
  const w = workloads as Partial<ServingProofPort> | undefined;
  return typeof w?.proveServing === "function" ? (w as ServingProofPort) : undefined;
}
