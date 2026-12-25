/**
 * system.addService / updateService / removeService. Split out of the
 * single-file module.
 */
import { z } from "zod";
import { createHash } from "node:crypto";
import {
  id,
  ServiceKind,
  ServiceSize,
  type Service,
  type ServiceSource,
} from "@/lib/domain/types";
import { checkHealthPath } from "@/lib/domain/health-path";
import { slugify, uniqueName } from "@/lib/importers/types";
import { repositoryConflict, repositoryIdentity } from "@/lib/view/setup-repository-rule";
import {
  clone,
  requireService,
} from "../_shared";
import { dropBindings, manifestAction, takenNames } from "./shared";
/* ------------------------------- services --------------------------------- */

// Blank is the legacy way to express an unset path. New callers send null
// when clearing a path. A parsed path never supplies a host or query string.
const HealthPath = z.string().superRefine((value, ctx) => {
  if (!value.trim()) return;
  const check = checkHealthPath(value);
  if (!check.ok) ctx.addIssue({ code: "custom", message: check.error });
});

const AddService = z.object({
  projectId: z.string().optional(),
  name: z.string().min(1),
  kind: ServiceKind.optional(),
  image: z.string().optional(),
  repo: z.string().optional(),
  ref: z.string().optional(),
  dockerfile: z.string().optional(),
  size: ServiceSize.optional(),
  replicas: z.number().int().min(0).max(10).optional(),
  port: z.number().int().min(1).max(65535).optional(),
  healthPath: HealthPath.optional(),
  schedule: z.string().optional(),
  /** Browser import intent only. The digest is a draft identity, never a provider credential or grant. */
  githubImport: z.object({
    bindingId: z.string().regex(/^[A-Za-z0-9_-]{1,100}$/),
    branch: z.string().min(1).max(250),
    root: z.string().max(200),
    proof: z.object({ contextDir: z.string().max(200), contextDigest: z.string().regex(/^[a-f0-9]{64}$/) }).strict().optional(),
    /** The reviewed draft service this import updates (another branch, commit or folder of the same repository). */
    replaces: z.object({ serviceId: z.string().min(1).max(100), ref: z.string().min(1).max(250) }).strict().optional(),
  }).strict().optional(),
});
type AddService = z.infer<typeof AddService>;

const PLACEHOLDER_IMAGE = "ghcr.io/zenith/hello-web:1";

manifestAction<AddService>({
  id: "system.addService",
  title: "Add service",
  risk: "low",
  input: AddService,
  build(project, input) {
    const next = clone(project.workingManifest);
    const kind = input.kind ?? "web";
    const name = uniqueName(slugify(input.name, "service"), takenNames(next));
    const details: string[] = [];
    const warnings: string[] = [];

    if (name !== input.name) details.push(`Named "${name}" — node names are lowercase letters, digits and dashes, and unique in a project.`);

    let source: ServiceSource;
    if (input.image) source = { type: "image", image: input.image };
    else if (input.repo) source = { type: "git", repo: input.repo, ref: input.ref ?? "main", dockerfile: input.dockerfile };
    else {
      source = { type: "image", image: PLACEHOLDER_IMAGE };
      warnings.push(`No image or repository given, so ${name} points at the Zenith sample image (${PLACEHOLDER_IMAGE}). Set a real source with system.updateService before deploying anything you care about.`);
    }

    if (source.type === "git") {
      const conflict = repositoryConflict(next, source.repo);
      if (conflict) return { next, what: "This project uses another repository", blocked: conflict };
    }

    let importId: string | undefined;
    if (input.githubImport) {
      const { bindingId, root, branch, proof, replaces } = input.githubImport;
      const refuse = (why: string) => ({ next, what: "GitHub import needs review", blocked: why });
      if (kind !== "web" || source.type !== "git" || !/^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(source.repo))
        return refuse("A GitHub import must name a GitHub repository and a web service.");
      // A branch name is never what gets built: without an exact commit and Dockerfile there is nothing to import.
      if (!proof || !source.dockerfile || !/^[a-f0-9]{40}$/.test(source.ref))
        return refuse("Inspect the exact commit and Dockerfile again before importing. An app without a Dockerfile can't be built yet: add one to the branch, then check again.");
      source = { ...source, ...proof };
      importId = "git-" + createHash("sha256").update(JSON.stringify([project.id, bindingId, branch, root])).digest("hex").slice(0,32);
      const existing = next.services.find(s => s.id === (replaces?.serviceId ?? importId));
      if (replaces && !existing) return refuse("The service this import updates is no longer in the draft. Refresh and review the import again.");
      if (existing) {
        const previous = existing.source;
        const same = existing.kind === kind && previous.type === "git" && repositoryIdentity(previous.repo) === repositoryIdentity(source.repo) && previous.ref === source.ref &&
          previous.dockerfile === source.dockerfile && previous.contextDir === source.contextDir && previous.contextDigest === source.contextDigest &&
          (input.port === undefined || existing.port === input.port) && (input.healthPath === undefined || (existing.healthPath ?? "") === input.healthPath.trim());
        if (same) return { next, what: `Keeps existing draft service "${existing.name}"`, data: { serviceId: existing.id, name: existing.name, alreadyImported: true } };
        if (!replaces)
          return refuse("A service for this GitHub import already exists with different source or build settings. Review the existing draft; nothing was overwritten.");
        if (existing.ownership !== "managed" || existing.kind !== kind || previous.type !== "git" || repositoryIdentity(previous.repo) !== repositoryIdentity(source.repo))
          return refuse(`"${existing.name}" is not a web service built from this repository, so this import can't update it.`);
        if (previous.ref !== replaces.ref)
          return refuse(`"${existing.name}" changed after this import was reviewed. Refresh and review the import again; nothing was overwritten.`);
        existing.source = source;
        if (input.port !== undefined) existing.port = input.port;
        if (input.healthPath !== undefined) existing.healthPath = input.healthPath.trim() || undefined;
        return {
          next, what: `Updates service "${existing.name}" to ${source.ref.slice(0, 7)} on ${branch}`,
          details: [`Was built from ${previous.ref.slice(0, 12)}. Its name, size, replicas, variables and connections stay as they are.`],
          data: { serviceId: existing.id, name: existing.name, updated: true },
        };
      }
      if (takenNames(next).includes(slugify(input.name, "service")))
        return refuse("A different draft item already uses this service name. Rename it or review the existing service before importing.");
    }

    let port = input.port;
    if (kind === "web" && port === undefined) {
      port = 3000;
      details.push("No port given, so 3000 was assumed. A wrong port fails the health check at deploy time — set it if your app listens elsewhere.");
    }
    let schedule = input.schedule;
    if (kind === "cron" && !schedule) {
      schedule = "0 * * * *";
      details.push("No schedule given, so hourly (0 * * * *) was assumed.");
    }

    const service: Service = {
      id: importId ?? id(),
      name,
      kind,
      source,
      size: input.size ?? "small",
      replicas: input.replicas ?? 1,
      port: kind === "static" ? undefined : port,
      healthPath: input.healthPath?.trim() || undefined,
      schedule,
      env: [],
      ownership: "managed",
    };
    next.services.push(service);
    return { next, what: `Adds ${kind} service "${name}"`, details, warnings, data: { serviceId: service.id, name } };
  },
});

// Do not accept a no-op "success" for unsupported build/autoscale/visibility
// fields. Those features have no provider contract yet.
const UpdateService = z.strictObject({
  projectId: z.string().optional(),
  serviceId: z.string().min(1),
  /** min(1): "" used to pass, then build() skipped it — an edit that did nothing */
  name: z.string().min(1, "give the service a name, or leave the field out to keep the current one").optional(),
  kind: ServiceKind.optional(),
  size: ServiceSize.optional(),
  replicas: z.number().int().min(0).max(10).optional(),
  /** absent = leave it alone; null = clear it (a worker does not need a port) */
  port: z.number().int().min(1).max(65535).nullable().optional(),
  /** Absent leaves it alone; null removes the custom path, not provider defaults. */
  healthPath: HealthPath.nullable().optional(),
  schedule: z.string().optional(),
  image: z.string().optional(),
  repo: z.string().optional(),
  /** Absent keeps the current ref when only the build recipe changes. */
  ref: z.string().optional(),
  /** Repository-relative. Absent keeps the current one while the repository stays the same; null clears it. */
  dockerfile: z.string().max(200).nullable().optional(),
  contextDir: z.string().max(200).nullable().optional(),
  /** Returned by source inspection for exactly this repository, commit, folder and Dockerfile. */
  contextDigest: z.string().regex(/^[a-f0-9]{64}$/).optional(),
});
type UpdateService = z.infer<typeof UpdateService>;

manifestAction<UpdateService>({
  id: "system.updateService",
  title: "Update service",
  risk: "low",
  input: UpdateService,
  build(project, input) {
    const next = clone(project.workingManifest);
    const service = requireService(next, input.serviceId);
    const warnings: string[] = [];

    if (input.name && input.name !== service.name) {
      const name = uniqueName(slugify(input.name, service.name), takenNames(next).filter((n) => n !== service.name));
      warnings.push(`Renaming ${service.name} to ${name} changes the environment variables injected into everything bound to it. Redeploy dependents after this.`);
      service.name = name;
    }
    if (input.kind) service.kind = input.kind;
    if (input.size) service.size = input.size;
    if (input.replicas !== undefined) service.replicas = input.replicas;
    // Absent leaves the port alone; an explicit null clears it. Without the
    // distinction there was no way to un-set a port at all.
    if (input.port !== undefined) {
      if (input.port === null && service.port !== undefined && service.kind === "web")
        warnings.push(`Clearing the port on web service ${service.name} makes the system invalid — a web service must say what it listens on. Set a port, or change the kind to worker.`);
      service.port = input.port ?? undefined;
    }
    if (input.healthPath !== undefined) {
      const nextPath = input.healthPath?.trim() || undefined;
      if (service.ownership !== "managed" || (nextPath && service.kind !== "web" && service.kind !== "worker"))
        return { next: project.workingManifest, what: "Custom health path is unavailable", blocked: "Only Zenith-managed web services and workers can set a custom health path." };
      if (nextPath && service.kind === "worker" && !service.port)
        return { next: project.workingManifest, what: "Custom health path is unavailable", blocked: "Set a port before configuring a custom health path on a worker." };
      if (!nextPath && service.healthPath) {
        warnings.push("Clearing a custom health path uses the provider's default probe after deployment; it does not turn off health checks.");
      }
      service.healthPath = nextPath;
    }
    if (input.schedule !== undefined) service.schedule = input.schedule;
    if (input.image) service.source = { type: "image", image: input.image };
    else if (input.repo || input.ref !== undefined || input.dockerfile !== undefined || input.contextDir !== undefined || input.contextDigest !== undefined) {
      const previous = service.source.type === "git" ? service.source : undefined;
      const repo = input.repo ?? previous?.repo;
      if (!repo) return { next: project.workingManifest, what: "This service has no repository", blocked: "Choose a repository before changing its branch, Dockerfile or build folder." };
      const conflict = repositoryConflict(next, repo, service.id);
      if (conflict) return { next: project.workingManifest, what: "This project uses another repository", blocked: conflict };
      // The build recipe belongs to the repository: it carries over to another ref and is dropped with the repository.
      const kept = previous && repositoryIdentity(previous.repo) === repositoryIdentity(repo) ? previous : undefined;
      const ref = input.ref ?? kept?.ref ?? "main";
      const dockerfile = input.dockerfile === undefined ? kept?.dockerfile : input.dockerfile?.trim() || undefined;
      const contextDir = input.contextDir === undefined ? kept?.contextDir : input.contextDir?.trim() || undefined;
      // The digest proves one exact commit, folder and Dockerfile. It survives only when none of them moved.
      const unmoved = kept && ref === kept.ref && dockerfile === kept.dockerfile && (contextDir ?? "") === (kept.contextDir ?? "");
      const contextDigest = input.contextDigest ?? (unmoved ? kept.contextDigest : undefined);
      if (previous && !kept && (previous.dockerfile || previous.contextDir))
        warnings.push(`${service.name} now builds from another repository, so its previous Dockerfile and build folder were not carried over. Check them before deploying.`);
      if (kept?.contextDigest && !contextDigest)
        warnings.push(`${service.name} keeps its Dockerfile and build folder, but they have not been checked at ${ref}. Check the tracked commit in Repository before deploying.`);
      service.source = { type: "git", repo, ref, ...(dockerfile ? { dockerfile } : {}), ...(contextDir ? { contextDir } : {}), ...(contextDigest ? { contextDigest } : {}) };
    }

    if (service.replicas === 0)
      warnings.push(`${service.name} is scaled to 0 replicas — it will stop serving traffic when this is deployed.`);

    return { next, what: `Updates service "${service.name}"`, warnings, data: { serviceId: service.id } };
  },
});

const RemoveService = z.object({
  projectId: z.string().optional(),
  serviceId: z.string().min(1),
});
type RemoveService = z.infer<typeof RemoveService>;

manifestAction<RemoveService>({
  id: "system.removeService",
  title: "Remove service",
  risk: "medium",
  input: RemoveService,
  build(project, input) {
    const next = clone(project.workingManifest);
    const service = requireService(next, input.serviceId);
    const dropped = dropBindings(next, service.id);
    next.services = next.services.filter((s) => s.id !== service.id);
    return {
      next,
      what: `Removes service "${service.name}"`,
      details: dropped.length ? [`Also removes ${dropped.length} connection(s): ${dropped.join(", ")}.`] : [],
      warnings: dropped.length ? [`Anything that depended on ${service.name} loses it. Check the map before deploying.`] : [],
      data: { serviceId: service.id },
    };
  },
});
