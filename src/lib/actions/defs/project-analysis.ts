/**
 * project.applyAnalysis — adopt the manifest the Source page proposed from a static analysis of
 * one GitHub commit, either as a new project (with its first sandbox environment, like
 * project.importCompose) or as the replacement working copy of an existing project.
 *
 * The manifest arrives from the browser, so it is validated as untrusted input with the same strict
 * rules as project.updateManifest: V1 only, unknown members refused, no inline credential and no
 * literal value on a secret-named key. Bare `vault:KEY` references are rescoped to this project and
 * service, and references an existing project already holds for the same service/key are kept.
 * Nothing is deployed.
 *
 * Registered via defs/index.ts.
 */
import { z } from "zod";
import { defineAction, type ActionContext } from "@/lib/actions/core";
import { db, save } from "@/lib/db/store";
import { validateManifest } from "@/lib/domain/graph";
import { emptyManifest, id, type AnyManifest, type Manifest, type Project } from "@/lib/domain/types";
import { slugify, uniqueName } from "@/lib/importers/types";
import { vaultRef } from "@/lib/secrets/refs";
import { parseEditableManifest } from "./_manifest";
import { buildEnvironment } from "./env";
import { clone, commit, manifestLossNote, planFromDiff, requireConnection, requireProject } from "./_shared";

const Source = z.object({
  owner: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/, "owner must be a GitHub account name"),
  repo: z.string().regex(/^[A-Za-z0-9._-]{1,100}$/, "repo must be a GitHub repository name"),
  commitSha: z.string().regex(/^[a-f0-9]{40}$/, "commitSha must be the inspected 40-character commit"),
  root: z.string().max(200).regex(/^(?:|[A-Za-z0-9._@+-]+(?:\/[A-Za-z0-9._@+-]+)*)$/, "root must be a repository-relative directory"),
}).strict();

const Input = z.object({
  projectId: z.string().min(1).optional(),
  name: z.string().trim().min(1).max(80).optional(),
  connectionId: z.string().min(1).optional(),
  manifest: z.unknown().superRefine((raw, ctx) => {
    // Refuse before runAction can audit caller-supplied invalid or secret text.
    if (!raw || typeof raw !== "object" || (raw as { version?: unknown }).version !== 1) {
      ctx.addIssue({ code: "custom", path: ["version"], message: "Apply a version 1 manifest proposed by source analysis." });
      return;
    }
    const parsed = parseEditableManifest(raw, false);
    if (!parsed.ok) for (const issue of parsed.errors.slice(0, 8))
      ctx.addIssue({ code: "custom", path: issue.path.split("."), message: issue.message });
  }),
  source: Source,
}).strict();
type Input = z.infer<typeof Input>;

const repoLabel = (s: Input["source"]) => `${s.owner}/${s.repo}${s.root ? ` (${s.root})` : ""} at ${s.commitSha.slice(0, 12)}`;

function manifestOf(input: Input): Manifest {
  const parsed = parseEditableManifest(input.manifest, false);
  if (!parsed.ok || parsed.manifest.version !== 1) throw new Error("The proposed manifest is not valid. Inspect the repository again, then apply the new proposal.");
  return clone(parsed.manifest);
}

/** Bare `vault:KEY` becomes this project's and service's reference; an existing project's reference for the same service/key wins. */
function scopeSecretRefs(manifest: Manifest, projectId: string, before?: AnyManifest): void {
  for (const service of manifest.services) {
    const previous = before?.services.find((s) => s.name === service.name);
    for (const entry of service.env) {
      if (!entry.secretRef) continue;
      const kept = previous?.env.find((e) => e.key === entry.key)?.secretRef;
      if (kept) entry.secretRef = kept;
      else if (entry.secretRef === `vault:${entry.key}`) entry.secretRef = vaultRef(projectId, service.id, entry.key);
    }
  }
}

function scopedProject(ctx: ActionContext, projectId?: string): Project | undefined {
  return projectId ? requireProject(ctx, projectId) : undefined;
}

function summaryOf(m: AnyManifest): string {
  const bits = [
    m.services.length && `${m.services.length} service${m.services.length === 1 ? "" : "s"}`,
    m.resources.length && `${m.resources.length} resource${m.resources.length === 1 ? "" : "s"}`,
    m.routes.length && `${m.routes.length} route${m.routes.length === 1 ? "" : "s"}`,
  ].filter(Boolean);
  return bits.length ? bits.join(", ") : "nothing";
}

const originOf = (s: Input["source"]): Project["origin"] => ({
  type: "import", source: "github-analysis", repository: `${s.owner}/${s.repo}`, commitSha: s.commitSha, root: s.root,
});

defineAction<Input>({
  id: "project.applyAnalysis",
  title: "Apply source analysis",
  category: "project",
  risk: "medium",
  requiredRole: "editor",
  mutates: true,
  input: Input,
  plan(ctx, input) {
    const existing = scopedProject(ctx, input.projectId);
    if (!existing && input.connectionId) requireConnection(ctx, input.connectionId);
    const manifest = manifestOf(input);
    scopeSecretRefs(manifest, existing?.id ?? "new-project", existing?.workingManifest);
    const before = existing?.workingManifest ?? emptyManifest();
    const warnings: string[] = [];
    if (existing && (before.services.length || before.resources.length))
      warnings.push(`This replaces the working copy of ${existing.name} (${summaryOf(before)}). Edits made there since the last deploy are lost.`);
    const loss = existing ? manifestLossNote(before, manifest).trim() : "";
    if (loss) warnings.push(loss);
    // Applied as-is (the working copy is editable); deploy refuses these until they are fixed.
    for (const issue of validateManifest(manifest).filter((i) => i.level === "error").slice(0, 5))
      warnings.push(`Fix before deploying: ${issue.message}${issue.fix ? ` ${issue.fix}` : ""}`);
    const secrets = manifest.services.reduce((n, s) => n + s.env.filter((e) => e.secretRef).length, 0);
    const details = [
      `From ${repoLabel(input.source)}: ${summaryOf(manifest)}.`,
      ...(secrets ? [`${secrets} secret reference(s) are added without values. Set them before deploying.`] : []),
      ...(existing ? [] : [`Creates the project "${input.name ?? input.source.repo}" with a sandbox environment.`]),
    ];
    return planFromDiff(
      before,
      manifest,
      existing ? `Replace the working copy of ${existing.name} with the analysed plan.` : `Create a project from ${input.source.owner}/${input.source.repo}.`,
      { details, warnings }
    );
  },
  execute(ctx, input) {
    const existing = scopedProject(ctx, input.projectId);
    const projectId = existing?.id ?? id();
    const manifest = manifestOf(input);
    scopeSecretRefs(manifest, projectId, existing?.workingManifest);
    const origin = originOf(input.source);
    if (existing) {
      const loss = manifestLossNote(existing.workingManifest, manifest);
      existing.origin = origin;
      commit(existing, manifest);
      return {
        ok: true,
        summary: `Applied the analysed plan from ${repoLabel(input.source)} to ${existing.name}: ${summaryOf(manifest)}. Deploy to apply it.${loss}`,
        data: { projectId: existing.id, slug: existing.slug },
      };
    }
    const name = (input.name ?? input.source.repo).trim();
    const taken = db().projects.filter((p) => p.workspaceId === ctx.workspaceId).map((p) => p.slug);
    const project: Project = {
      id: projectId, workspaceId: ctx.workspaceId, name, slug: uniqueName(slugify(name, "project"), taken),
      workingManifest: manifest, createdAt: new Date().toISOString(), origin,
    };
    // Connection first, then the writes: a refused id creates nothing at all.
    const { env } = buildEnvironment(project, { connectionId: input.connectionId }, ctx);
    db().projects.push(project);
    db().environments.push(env);
    save();
    return {
      ok: true,
      summary: `Created "${project.name}" from ${repoLabel(input.source)}: ${summaryOf(manifest)}. Nothing is deployed yet.`,
      data: { projectId: project.id, slug: project.slug, environmentId: env.id },
    };
  },
});
