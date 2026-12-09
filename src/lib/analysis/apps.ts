/**
 * Multi-app repositories (tutorial collections, example monorepos).
 *
 * A repository such as a course with fifteen independent example apps is not one system of
 * fifteen services. `listApps` groups the analysis by application root, and
 * `isMultiAppRepository` says when the roots look independent (no shared compose stack, more than
 * one deployable root), so callers offer a per-app choice instead of one combined proposal.
 * `scopeRequirements` narrows the requirements to one app root before `proposeArchitecture`.
 *
 * Deterministic, side-effect free; shared contract between detection and the Source page.
 */
import type { AppRequirements, Inference } from "./types";

export interface DetectedApp {
  /** Repository-relative root; `""` is the repository root. */
  root: string;
  /** Display name: the package name if known, else the directory name. */
  name: string;
  framework?: string;
  /** How the app would be built. */
  strategy?: "dockerfile" | "buildpack" | "static" | "unknown";
  serviceCount: number;
  datastores: string[];
}

const inside = (root: string, dir: string): boolean => root === "" || dir === root || dir.startsWith(`${root}/`);

/** Deepest app root that contains `dir`, so nested roots never swallow each other's items. */
function ownerOf(roots: string[], dir: string): string | undefined {
  let best: string | undefined;
  for (const r of roots) if (inside(r, dir) && (best === undefined || r.length > best.length)) best = r;
  return best;
}

/** Application roots: every root that has a build plan or a service. */
export function listApps(req: AppRequirements): DetectedApp[] {
  const roots = [...new Set([...req.builds.map(b => b.value.root), ...req.services.map(s => s.value.root)])].sort();
  const packageName = new Map((req.monorepo?.value.packages ?? []).map(p => [p.root, p.name] as const));
  return roots.map(root => {
    const own = <T extends { root: string }>(items: Inference<T>[]) => items.filter(i => ownerOf(roots, i.value.root) === root);
    const build = req.builds.find(b => b.value.root === root);
    const framework = own(req.frameworks).find(f => f.value.role !== "worker") ?? own(req.frameworks)[0];
    return {
      root,
      name: packageName.get(root) ?? (root === "" ? (req.source.repo?.split("/").filter(Boolean).pop() ?? "repository") : root.split("/").pop()!),
      ...(framework ? { framework: framework.value.name } : {}),
      ...(build ? { strategy: build.value.strategy } : {}),
      serviceCount: own(req.services).length,
      datastores: [...new Set(own(req.datastores).map(d => d.value.kind))],
    };
  });
}

/**
 * True when the repository holds several independently deployable apps that are not wired
 * together (no compose stack spanning them), e.g. a course or examples monorepo.
 */
export function isMultiAppRepository(req: AppRequirements): boolean {
  const apps = listApps(req).filter(a => a.root !== "");
  if (apps.length < 3) return false;
  const composeAtRoot = req.infrastructure.some(i => i.value.kind === "docker-compose");
  return !composeAtRoot;
}

/** Requirements restricted to one app root (and its children); repository-wide findings are kept. */
export function scopeRequirements(req: AppRequirements, root: string): AppRequirements {
  const keep = <T extends { root: string }>(items: Inference<T>[]) => items.filter(i => inside(root, i.value.root));
  return {
    ...req,
    runtimes: keep(req.runtimes),
    frameworks: keep(req.frameworks),
    services: keep(req.services),
    builds: keep(req.builds),
    datastores: keep(req.datastores),
    migrations: keep(req.migrations),
    healthEndpoints: keep(req.healthEndpoints),
    envVars: req.envVars.filter(e => e.value.roots.some(r => inside(root, r))),
  };
}
