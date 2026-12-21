/**
 * `summarizeForSource`: AppRequirements -> a browser-safe deploy plan for the Source page.
 *
 * What it carries: detected apps, services (ports, health paths, start commands, images),
 * datastores, environment variable NAMES with their classification, build plans, migration
 * candidates, risks/unknowns and, when one coherent system was found, the proposed V1 manifest.
 *
 * What it never carries:
 *  - an environment variable value or default (names and "secret"/"config" only);
 *  - a literal env value inside the proposed manifest. Secret-named keys stay `vault:` references;
 *    config entries whose only value is a default visible in code are dropped, because the app
 *    applies that default itself when the variable is unset;
 *  - evidence paths or file content.
 *
 * A multi-app repository (independent example apps, no shared compose stack) with no chosen root
 * is NOT proposed as one system: the result lists the apps with `needsAppChoice: true` and no
 * manifest. With a root, the requirements are scoped to that app before proposing.
 *
 * Pure and deterministic.
 */
import { bindingEnv } from "@/lib/domain/graph";
import { looksSecretKey } from "@/lib/resources/secrets";
import type { Manifest } from "@/lib/domain/types";
import { isMultiAppRepository, listApps, scopeRequirements, type DetectedApp } from "./apps";
import { proposeArchitecture } from "./propose";
import type { AppRequirements, BuildPlan, Confidence, DatastoreKind } from "./types";

export interface SourcePlanService {
  name: string;
  kind: string;
  root: string;
  port?: number;
  healthPath?: string;
  startCommand?: string;
  image?: string;
  confidence: Confidence;
}
export interface SourcePlanDatastore { kind: DatastoreKind; supportedInV1: boolean; engine?: string; root: string }
export interface SourcePlanEnvVar { name: string; classification: "secret" | "config"; roots: string[] }
export interface SourcePlanBuild {
  root: string;
  strategy: BuildPlan["strategy"];
  dockerfile?: string;
  language?: string;
  installCommand?: string;
  buildCommand?: string;
  outputDir?: string;
  needsDockerfile: boolean;
}
export interface SourcePlanMigration { root: string; tool: string; command: string }
export interface SourcePlanProposal {
  manifest: Manifest;
  unresolved: string[];
  explanations: string[];
  confidence: Confidence;
}
export interface SourcePlan {
  apps: DetectedApp[];
  /** Several independent apps were found. */
  multiApp: boolean;
  /** Multi-app repository and no root chosen: pick an app before a manifest is proposed. */
  needsAppChoice: boolean;
  /** The app root the details are scoped to (`""` = repository root); absent when not scoped. */
  root?: string;
  services: SourcePlanService[];
  datastores: SourcePlanDatastore[];
  envVars: SourcePlanEnvVar[];
  builds: SourcePlanBuild[];
  migrations: SourcePlanMigration[];
  risks: string[];
  unknowns: string[];
  /** Absent when an app must be chosen first. */
  proposal?: SourcePlanProposal;
}

export interface SummarizeOptions {
  /** Repository-relative app root; `""` scopes to the repository root app explicitly. */
  root?: string;
  environmentClass?: "sandbox";
}

/**
 * No literal env values in a manifest that leaves the server for the browser. Keys a binding already
 * injects (DATABASE_URL from a postgres binding, say) are dropped too: setting them by hand as well
 * is a validation error, and the binding is the one that will hold the real value.
 */
function stripEnvValues(manifest: Manifest): Manifest {
  return {
    ...manifest,
    services: manifest.services.map((svc) => {
      const injected = new Set(manifest.bindings.filter((b) => b.from === svc.id).flatMap((b) => bindingEnv(manifest, b).map((e) => e.key)));
      return {
        ...svc,
        env: svc.env.flatMap((e) => {
          if (injected.has(e.key)) return [];
          if (e.secretRef) return [{ key: e.key, secretRef: e.secretRef }];
          // A secret-looking key never travels with a value; give it a reference instead.
          if (looksSecretKey(e.key)) return [{ key: e.key, secretRef: `vault:${e.key}` }];
          return [];
        }),
      };
    }),
  };
}

export function summarizeForSource(req: AppRequirements, opts: SummarizeOptions = {}): SourcePlan {
  const apps = listApps(req);
  const multiApp = isMultiAppRepository(req);
  const needsAppChoice = multiApp && opts.root === undefined;
  const risks = [...req.risks];
  if (needsAppChoice) {
    return {
      apps, multiApp, needsAppChoice, services: [], datastores: [], envVars: [], builds: [], migrations: [],
      risks, unknowns: [...req.unknowns],
    };
  }
  const scoped = opts.root !== undefined && opts.root !== "" ? scopeRequirements(req, opts.root) : req;
  const proposal = proposeArchitecture(scoped, { environmentClass: opts.environmentClass ?? "sandbox" });
  return {
    apps, multiApp, needsAppChoice,
    ...(opts.root !== undefined ? { root: opts.root } : {}),
    services: scoped.services.map(({ value: s, confidence }) => ({
      name: s.name, kind: s.kind, root: s.root, confidence,
      ...(s.port ? { port: s.port.value } : {}),
      ...(s.healthPath ? { healthPath: s.healthPath.value } : {}),
      ...(s.startCommand ? { startCommand: s.startCommand.value } : {}),
      ...(s.image ? { image: s.image } : {}),
    })),
    datastores: scoped.datastores.map(({ value: d }) => ({ kind: d.kind, supportedInV1: d.supportedInV1, root: d.root, ...(d.engine ? { engine: d.engine } : {}) })),
    // Names and classification only: `defaultValue` is deliberately never copied.
    envVars: scoped.envVars.map(({ value: e }) => ({ name: e.name, classification: e.classification, roots: [...e.roots] })),
    builds: scoped.builds.map(({ value: b }) => ({
      root: b.root, strategy: b.strategy, needsDockerfile: b.needsDockerfile,
      ...(b.dockerfile ? { dockerfile: b.dockerfile } : {}),
      ...(b.language ? { language: b.language } : {}),
      ...(b.installCommand ? { installCommand: b.installCommand } : {}),
      ...(b.buildCommand ? { buildCommand: b.buildCommand } : {}),
      ...(b.outputDir ? { outputDir: b.outputDir } : {}),
    })),
    migrations: scoped.migrations.map(({ value: m }) => ({ root: m.root, tool: m.tool, command: m.command })),
    risks,
    unknowns: [...scoped.unknowns],
    proposal: {
      manifest: stripEnvValues(proposal.manifest),
      unresolved: proposal.unresolved,
      explanations: proposal.explanations,
      confidence: proposal.confidence,
    },
  };
}
