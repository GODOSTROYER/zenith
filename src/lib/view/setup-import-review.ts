/**
 * What an import will build and what Zenith is unsure about, as browser-safe data and pure rules.
 *
 * `ImportFindings` is what static inspection saw at one exact commit. `importReview` compares it with the
 * draft service that will be deployed and lists, in plain words, everything a person has to accept first:
 * values Zenith assumed, values that differ from the code, and things the code did not tell it.
 * Nothing here carries file content or an environment variable's value.
 */
import { toolLabel } from "@/components/sources/analysis-labels";
import { bindingEnv } from "@/lib/domain/graph";
import type { Manifest, Service } from "@/lib/domain/types";
import type { AnyManifest } from "@/lib/domain/types";
import type { GitSource } from "./github-build-draft";

export interface EvidenceRef { path: string; line?: number }
export interface ImportFact<T> { value: T; evidence: EvidenceRef[] }
export interface ImportFindings {
  format: "zenith.github-import.v1";
  port?: ImportFact<number>;
  healthPath?: ImportFact<string>;
  envVars: { name: string; classification: "secret" | "config"; evidence: EvidenceRef[] }[];
  datastores: { kind: string; engine?: string; supported: boolean; evidence: EvidenceRef[] }[];
  migrations: { tool: string; evidence: EvidenceRef[] }[];
  /** How the build folder was chosen: the Dockerfile's own COPY lines, a guess, or the person importing. */
  context: { basis: "copy_sources" | "convention" | "chosen"; evidence: EvidenceRef[] };
  risks: string[];
  unknowns: string[];
  truncated: boolean;
}

export const DEFAULT_WEB_PORT = 3000;

export type ImportQuestionKind = "assumption" | "mismatch" | "unknown" | "missing";
/** `names`: every variable the text stands for, when the text lists only the first ones. */
export interface ImportQuestion { id: string; kind: ImportQuestionKind; text: string; evidence: EvidenceRef[]; names?: string[] }

/** `apps/web/Dockerfile:12` */
export const evidenceLabel = (e: EvidenceRef): string => `${e.path}${e.line ? `:${e.line}` : ""}`;

const DATASTORE: Record<string, string> = {
  postgres: "PostgreSQL", redis: "Redis", object_store: "object storage", queue: "a queue", email: "email",
  mysql: "MySQL", mongodb: "MongoDB", rabbitmq: "RabbitMQ", kafka: "Kafka", sqlite: "SQLite",
};
export const datastoreName = (kind: string): string => DATASTORE[kind] ?? kind.replace(/_/g, " ");

/** Variable names the draft already supplies to a service: set by hand, by reference, or by a connection. */
export function suppliedEnv(manifest: Pick<AnyManifest, "services" | "resources" | "bindings">, service: Service): Set<string> {
  const out = new Set(service.env.map(e => e.key));
  for (const b of manifest.bindings) if (b.from === service.id) {
    // V1 and V2 bindings share this shape; a kind this helper can't expand supplies nothing it can vouch for.
    try { for (const e of bindingEnv(manifest as Manifest, b as Manifest["bindings"][number])) out.add(e.key); } catch { /* unknown binding */ }
  }
  return out;
}

/** The questions a person must accept before this draft service deploys from this commit. */
export function importQuestions(manifest: Pick<AnyManifest, "services" | "resources" | "bindings">, service: Service & { source: GitSource }, findings: ImportFindings | undefined): ImportQuestion[] {
  const out: ImportQuestion[] = [];
  const add = (id: string, kind: ImportQuestionKind, text: string, evidence: EvidenceRef[] = []) => out.push({ id, kind, text, evidence });
  if (!/^[a-f0-9]{40}$/.test(service.source.ref))
    add("ref", "unknown", `The draft follows "${service.source.ref}", which can move. The build uses whichever commit it points to when the plan is made.`);
  if (!findings) {
    add("not-inspected", "unknown", "Zenith has not inspected this commit, so its port, variables and data stores are not known.");
    return out;
  }
  if (service.kind === "web") {
    if (findings.port && service.port !== undefined && findings.port.value !== service.port)
      add("port", "mismatch", `The draft uses port ${service.port}, but the code points to port ${findings.port.value}.`, findings.port.evidence);
    else if (!findings.port)
      add("port", "assumption", service.port === undefined ? "No port is set and none was found in the code." : service.port === DEFAULT_WEB_PORT
        ? `Port ${DEFAULT_WEB_PORT} is a default. No port was found in the code, and the wrong port fails the health check.`
        : `Port ${service.port} was entered by hand. No port was found in the code to confirm it.`);
    if (findings.healthPath && findings.healthPath.value !== (service.healthPath ?? ""))
      add("health", "mismatch", service.healthPath
        ? `The draft checks ${service.healthPath}, but the code has a health endpoint at ${findings.healthPath.value}.`
        : `The code has a health endpoint at ${findings.healthPath.value}, but the draft does not use it.`, findings.healthPath.evidence);
    else if (!findings.healthPath)
      add("health", "assumption", service.healthPath
        ? `${service.healthPath} was entered by hand. No health endpoint was found in the code to confirm it.`
        : "No health endpoint was found, so the hosting provider's default check is used.");
  }
  if (findings.context.basis === "convention")
    add("context", "assumption", `The build folder is assumed to be ${service.source.contextDir || "the repository root"}. The Dockerfile does not settle it.`, findings.context.evidence);
  const supplied = suppliedEnv(manifest, service);
  const missing = findings.envVars.filter(v => !supplied.has(v.name));
  if (missing.length) {
    add("env", "missing", `${missing.length === 1 ? "1 variable the code reads has" : `${missing.length} variables the code reads have`} no value in the draft: ${missing.slice(0, 12).map(v => v.name).join(", ")}${missing.length > 12 ? ` and ${missing.length - 12} more` : ""}.`, missing.flatMap(v => v.evidence.slice(0, 1)).slice(0, 12));
    if (missing.length > 12) out[out.length - 1].names = missing.map(v => v.name);
  }
  const connected = new Set<string>();
  for (const b of manifest.bindings) if (b.from === service.id) { const r = manifest.resources.find(x => x.id === b.to); if (r) connected.add(r.kind); }
  for (const d of findings.datastores) if (!connected.has(d.kind))
    add(`data:${d.kind}`, "missing", d.supported
      ? `The code uses ${datastoreName(d.kind)}, but nothing in the draft provides it.`
      : `The code uses ${datastoreName(d.kind)}. Zenith does not create it: supply your own.`, d.evidence);
  if (findings.migrations.length)
    add("migrations", "unknown", `The code has ${[...new Set(findings.migrations.map(m => toolLabel(m.tool)))].join(", ")} migrations. Zenith does not run them.`, findings.migrations.flatMap(m => m.evidence).slice(0, 4));
  if (findings.truncated) add("truncated", "unknown", "The repository is larger than one inspection reads, so some folders were not checked.");
  // Analysis states the port and health gaps in its own words too; the lines above already ask about them.
  const covered = (text: string) => /^The listening port of |^No health endpoint found for /.test(text);
  findings.unknowns.filter(u => !covered(u)).forEach((text, i) => add(`unknown:${i}`, "unknown", text));
  return out;
}

export interface ImportReviewService {
  serviceId: string;
  name: string;
  repository: string;
  commitSha?: string;
  ref: string;
  branch?: string;
  root?: string;
  dockerfile?: string;
  contextDir: string;
  port?: number;
  healthPath?: string;
  /** "missing": nobody inspected this exact source. */
  status: "inspected" | "missing";
  findings?: ImportFindings;
  /** Names the draft already supplies, so the screen can mark each detected variable. */
  suppliedEnv: string[];
  questions: ImportQuestion[];
  /** Binds an acceptance to exactly this source and these questions. */
  acknowledgementDigest: string;
  acknowledged?: { actorId: string; at: string };
  access: {
    state: "connected" | "revoked" | "not_connected";
    revokedReason?: "user_unbind" | "installation_deleted" | "installation_suspended" | "repositories_removed";
    /** Last time GitHub confirmed the grant. Absent: not confirmed since it was connected. */
    confirmedAt?: string;
    lastCheck?: "connected" | "revoked" | "unconfirmed";
  };
}
export interface ImportReviewList { services: ImportReviewService[] }

const REVOKED: Record<NonNullable<ImportReviewService["access"]["revokedReason"]>, string> = {
  user_unbind: "a workspace admin stopped access",
  installation_deleted: "the GitHub App was uninstalled",
  installation_suspended: "the GitHub App installation is suspended",
  repositories_removed: "the repository was removed from the GitHub App",
};

export const REVOKE_STOPS = "New checks, builds and deployments from this repository stop.";
export const REVOKE_KEEPS = "Apps that are already running keep running. Source already uploaded to your cloud account for earlier builds stays there until you delete it.";

/** Why this service can't deploy from its source right now, or undefined. */
export function sourceAccessBlock(service: ImportReviewService): string | undefined {
  if (service.access.state !== "revoked") return undefined;
  return `Zenith can no longer read ${service.repository}${service.access.revokedReason ? `: ${REVOKED[service.access.revokedReason]}` : ""}. Reconnect it before deploying ${service.name}.`;
}

/** Why Deploy stays off for the services this deployment changes, or undefined when nothing is outstanding. The server decides the same in `deploy-gate.ts`. */
export function importReviewBlock(services: readonly ImportReviewService[]): string | undefined {
  for (const s of services) { const revoked = sourceAccessBlock(s); if (revoked) return revoked; }
  const open = services.filter(s => s.questions.length > 0 && !s.acknowledged);
  if (!open.length) return undefined;
  return `Review what Zenith is unsure about in ${open.map(s => s.name).join(", ")} and confirm it.`;
}
