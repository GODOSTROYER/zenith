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

/** Path segments that mark a tutorial, course or example collection rather than parts of one system. */
const COLLECTION_SEGMENT =
  /^(?:examples?|samples?|demos?|starters?|templates?|tutorials?|lessons?|chapters?|exercises?|courses?|workshops?|steps?|solutions?|basics|final|finished|complete|completed)$|(?:^|[-_.])(?:example|sample|demo|starter|template|tutorial|lesson|chapter|exercise|step|final|solution|finished|complete|begin|start)(?:$|[-_.\d])/i;

/** The sentence `analyzeRepository` adds to `unknowns` for a multi-app repository; stripped again by `scopeRequirements`. */
export const MULTI_APP_UNKNOWN_PREFIX = "This repository holds ";

/** Roots that would deploy something of their own: a service built from the repository (not only a prebuilt image). */
function deployableRoots(req: AppRequirements): string[] {
  return [...new Set(req.services.filter((s) => !s.value.image && !s.value.inProcess).map((s) => s.value.root))].sort();
}

/**
 * True when the repository holds several independently deployable apps that are not wired
 * together, e.g. a course or examples monorepo (vercel/next-learn: `basics/*-starter`,
 * `dashboard/final-example` …), so callers offer a per-app choice instead of one combined proposal.
 *
 * Not multi-app: a docker-compose stack (it wires its services into one system), and an ordinary
 * monorepo (`apps/web` + `apps/worker` + `packages/*`), whose roots do not read as a collection.
 */
export function isMultiAppRepository(req: AppRequirements): boolean {
  const roots = deployableRoots(req).filter((r) => r !== "");
  if (roots.length < 3) return false;
  const composeStack = req.infrastructure.some((i) => i.value.kind === "docker-compose" && !(i.value.detail ?? "").startsWith("test/CI compose file"));
  if (composeStack) return false;
  // Most app roots read as members of a collection (starter / final / example / lesson …) ...
  const collection = roots.filter((r) => r.split("/").some((seg) => COLLECTION_SEGMENT.test(seg)));
  if (collection.length * 2 >= roots.length) return true;
  // ... or every root is a site of the same framework with no worker or scheduler beside it: several
  // copies of one kind of app (three Next.js apps), not the web/api/worker parts of one system.
  if (req.services.some((s) => roots.includes(s.value.root) && (s.value.kind === "worker" || s.value.kind === "cron"))) return false;
  const frameworkOf = (root: string): string | undefined => {
    const own = req.frameworks.filter((f) => f.value.root === root && f.value.role !== "worker").map((f) => f.value.name).sort();
    return own.length > 0 ? own.join("+") : undefined;
  };
  const frameworks = roots.map(frameworkOf);
  return frameworks.every((f) => f !== undefined && f === frameworks[0]);
}

/** The unknown that tells a caller to pick one app, or undefined when the repository is one system. */
export function multiAppUnknown(req: AppRequirements): string | undefined {
  if (!isMultiAppRepository(req)) return undefined;
  const roots = listApps(req).filter((a) => a.serviceCount > 0).map((a) => (a.root === "" ? "." : a.root));
  const shown = roots.slice(0, 6).join(", ");
  return `${MULTI_APP_UNKNOWN_PREFIX}${roots.length} independent apps (${shown}${roots.length > 6 ? `, +${roots.length - 6} more` : ""}); choose one to deploy rather than deploying them together as one system.`;
}

/**
 * Requirements restricted to one app root; repository-wide findings are kept. An item belongs to
 * the deepest app root that contains it, so scoping to `seo` does not pull in `seo/demo`, and
 * scoping to `""` in a multi-app repository keeps only what lives at the top level.
 */
export function scopeRequirements(req: AppRequirements, root: string): AppRequirements {
  const appRoots = [...new Set([...listApps(req).map((a) => a.root), root])];
  const mine = (dir: string): boolean => inside(root, dir) && ownerOf(appRoots, dir) === root;
  const keep = <T extends { root: string }>(items: Inference<T>[]) => items.filter((i) => mine(i.value.root));
  return {
    ...req,
    runtimes: keep(req.runtimes),
    frameworks: keep(req.frameworks),
    services: keep(req.services),
    builds: keep(req.builds),
    datastores: keep(req.datastores),
    migrations: keep(req.migrations),
    healthEndpoints: keep(req.healthEndpoints),
    envVars: req.envVars.filter((e) => e.value.roots.some(mine)),
    unknowns: req.unknowns.filter((u) => !u.startsWith(MULTI_APP_UNKNOWN_PREFIX)),
  };
}
