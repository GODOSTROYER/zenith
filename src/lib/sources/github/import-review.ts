/**
 * The server's record of what an import will build and who accepted what Zenith could not determine.
 *
 * A record belongs to one service and one exact source (repository, commit, Dockerfile, build folder). Editing any of
 * them leaves the record behind, so a deployment can never rest on a review of something else. An acceptance is bound
 * to the source AND to the exact questions that were on screen.
 */
import { digest } from "@/lib/controlplane/digest";
import type { Sql } from "@/lib/controlplane/types";
import type { Project, Service } from "@/lib/domain/types";
import { githubBuildRepository, type GitSource } from "@/lib/view/github-build-draft";
import { importQuestions, importReviewBlock, sourceAccessBlock, suppliedEnv, type ImportFindings, type ImportReviewList, type ImportReviewService } from "@/lib/view/setup-import-review";
import { repositoryIdentity } from "@/lib/view/setup-repository-rule";
import { normalizeInspectionRoot, type SourceInspection, type SourceInspectionRequest } from "./inspect";
import { getProjectRepository } from "./project-source";
import { readGithubBindingChecks } from "./reconcile";
import { createGithubSourceStore, type GithubBindingState } from "./store";
import { GithubSourceError, identifier, repository } from "./types";

type DraftProject = Pick<Project, "id" | "workspaceId" | "workingManifest">;
type GitService = Service & { source: GitSource };
const SHA = /^[a-f0-9]{40}$/;
const BRANCH = /^[A-Za-z0-9._+@/-]{1,250}$/;

const gitServices = (project: DraftProject): GitService[] =>
  project.workingManifest.services.filter((s): s is GitService => s.ownership === "managed" && s.source.type === "git");

export function importSourceDigest(source: GitSource): string {
  return digest({
    format: "zenith.github-import-source.v1", repository: repositoryIdentity(source.repo), ref: source.ref,
    dockerfile: source.dockerfile ?? null, contextDir: source.contextDir && source.contextDir !== "." ? source.contextDir : "", contextDigest: source.contextDigest ?? null,
  });
}

/** The branch and app folder this service was last imported from. */
export async function latestImport(db: Sql, workspaceId: string, projectId: string, serviceId: string): Promise<{ branch: string; root: string } | null> {
  const [row] = await db.query<{ branch: string; root: string }>(`select branch, root from platform.github_import_reviews
    where workspace_id = $1 and project_id = $2 and service_id = $3 order by updated_at desc limit 1`, [identifier(workspaceId), identifier(projectId), identifier(serviceId)]);
  return row ? { branch: row.branch, root: row.root } : null;
}

async function binding(db: Sql, workspaceId: string, repo: string): Promise<GithubBindingState | undefined> {
  const name = githubBuildRepository(repo)?.split("/");
  if (!name) return undefined;
  return createGithubSourceStore(db).getState(workspaceId, repository(name[0], name[1]));
}

/** Every service the draft builds from a repository, with its record, its open questions and its source access. */
export async function listImportReviews(db: Sql, project: DraftProject): Promise<ImportReviewList> {
  const services = gitServices(project);
  if (!services.length) return { services: [] };
  const scope = [identifier(project.workspaceId), identifier(project.id)];
  const ids = JSON.stringify(services.map(s => identifier(s.id)));
  const records = await db.query<{ service_id: string; source_digest: string; branch: string; root: string; review: unknown }>(`select service_id, source_digest, branch, root, review
    from platform.github_import_reviews where workspace_id = $1 and project_id = $2 and service_id in (select jsonb_array_elements_text($3::text::jsonb))`, [...scope, ids]);
  const accepted = await db.query<{ service_id: string; acknowledgement_digest: string; actor_id: string; created_at: Date | string }>(`select service_id, acknowledgement_digest, actor_id, created_at
    from platform.github_import_acknowledgements where workspace_id = $1 and project_id = $2 and service_id in (select jsonb_array_elements_text($3::text::jsonb))`, [...scope, ids]);
  const bindings = new Map<string, GithubBindingState | undefined>();
  for (const s of services) {
    const key = repositoryIdentity(s.source.repo);
    if (!bindings.has(key)) bindings.set(key, await binding(db, project.workspaceId, s.source.repo));
  }
  const checks = await readGithubBindingChecks(db, project.workspaceId, [...bindings.values()].flatMap(b => b ? [b.bindingId] : []));
  return { services: services.map((service): ImportReviewService => {
    const sourceDigest = importSourceDigest(service.source);
    const record = records.find(r => r.service_id === service.id && r.source_digest === sourceDigest);
    const stored = record?.review as ImportFindings | undefined;
    const findings = stored?.format === "zenith.github-import.v1" ? stored : undefined;
    const questions = importQuestions(project.workingManifest, service, findings);
    const acknowledgementDigest = digest({ format: "zenith.github-import-acknowledgement.v1", sourceDigest, port: service.port ?? null, healthPath: service.healthPath ?? null, questions: questions.map(q => [q.id, q.text, ...(q.names ? [q.names] : [])]) });
    const ack = accepted.find(a => a.service_id === service.id && a.acknowledgement_digest === acknowledgementDigest);
    const state = bindings.get(repositoryIdentity(service.source.repo));
    const check = state ? checks.get(state.bindingId) : undefined;
    return {
      serviceId: service.id, name: service.name, repository: repositoryIdentity(service.source.repo), ref: service.source.ref,
      ...(SHA.test(service.source.ref) ? { commitSha: service.source.ref } : {}),
      ...(findings && record && record.branch !== service.source.ref ? { branch: record.branch } : {}), ...(findings && record ? { root: record.root } : {}),
      ...(service.source.dockerfile ? { dockerfile: service.source.dockerfile } : {}), contextDir: service.source.contextDir && service.source.contextDir !== "." ? service.source.contextDir : "",
      ...(service.port !== undefined ? { port: service.port } : {}), ...(service.healthPath ? { healthPath: service.healthPath } : {}),
      status: findings ? "inspected" : "missing", ...(findings ? { findings } : {}),
      suppliedEnv: [...suppliedEnv(project.workingManifest, service)].sort(), questions, acknowledgementDigest,
      ...(ack ? { acknowledged: { actorId: ack.actor_id, at: new Date(ack.created_at).toISOString() } } : {}),
      access: {
        state: !state ? "not_connected" : state.revoked ? "revoked" : "connected",
        ...(state?.revoked && state.revokedReason ? { revokedReason: state.revokedReason } : {}),
        ...(check ? { lastCheck: check.outcome, ...(check.confirmedAt ? { confirmedAt: check.confirmedAt } : {}) } : {}),
      },
    };
  }) };
}

/**
 * Re-inspect the service's own pinned source and keep the findings. The browser names the branch and app folder it
 * imported from; the commit, Dockerfile, build folder and digest come from the draft and have to match what GitHub serves.
 */
export async function recordImportReview(db: Sql, input: { project: DraftProject; serviceId: string; branch?: string; root?: string; actorId: string; signal?: AbortSignal }, inspect: (request: SourceInspectionRequest) => Promise<SourceInspection>): Promise<void> {
  const { project } = input;
  const service = gitServices(project).find(s => s.id === input.serviceId);
  const name = service && githubBuildRepository(service.source.repo)?.split("/");
  if (!service || !name) throw new GithubSourceError("refused", "Select a service built from GitHub.");
  const { source } = service;
  if (!SHA.test(source.ref)) throw new GithubSourceError("refused", `${service.name} follows "${source.ref}". Import it again to pin an exact commit.`);
  if (!source.dockerfile) throw new GithubSourceError("refused", `${service.name} has no Dockerfile. Import it again and choose one.`);
  const before = await latestImport(db, project.workspaceId, project.id, service.id);
  const attached = before ? null : (await getProjectRepository(db, project.workspaceId, project.id)).source;
  const branch = input.branch ?? before?.branch ?? attached?.ref ?? source.ref;
  const root = normalizeInspectionRoot(input.root ?? before?.root ?? attached?.root);
  if (!BRANCH.test(branch)) throw new GithubSourceError("invalid");
  const contextDir = source.contextDir && source.contextDir !== "." ? source.contextDir : "";
  const seen = await inspect({ workspaceId: project.workspaceId, ...repository(name[0], name[1]), ref: source.ref, root, dockerfile: source.dockerfile, contextDir, detail: true, accessKind: "installed", signal: input.signal });
  const proof = seen.buildSource;
  if (!seen.viaBinding || !seen.bindingId || seen.commitSha !== source.ref || !proof || proof.dockerfile !== source.dockerfile || proof.contextDir !== contextDir || !seen.importFindings ||
    (source.contextDigest !== undefined && source.contextDigest !== proof.contextDigest))
    throw new GithubSourceError("conflict", `The draft source of ${service.name} does not match what GitHub returns for that commit. Import it again.`);
  const review = JSON.stringify(seen.importFindings);
  await db.query(`insert into platform.github_import_reviews (workspace_id, project_id, service_id, source_digest, binding_id, commit_sha, branch, root, review, review_digest, created_by)
    values ($1, $2, $3, $4, $5, $6, $7, $8, $9::text::jsonb, $10, $11)
    on conflict (workspace_id, project_id, service_id, source_digest) do update set binding_id = excluded.binding_id, branch = excluded.branch, root = excluded.root,
      review = excluded.review, review_digest = excluded.review_digest, updated_at = clock_timestamp()`,
  [identifier(project.workspaceId), identifier(project.id), identifier(service.id), importSourceDigest(source), seen.bindingId, source.ref, branch, seen.selected?.root ?? root, review, digest(seen.importFindings), identifier(input.actorId)]);
}

/** Accept exactly the questions that were shown. A draft, source or finding that moved since needs a new look. */
export async function acknowledgeImport(db: Sql, input: { project: DraftProject; serviceId: string; digest: string; actorId: string }): Promise<void> {
  const service = (await listImportReviews(db, input.project)).services.find(s => s.serviceId === input.serviceId);
  if (!service || service.acknowledgementDigest !== input.digest) throw new GithubSourceError("conflict", "The draft or its source changed. Read the current list before confirming it.");
  await db.query(`insert into platform.github_import_acknowledgements (workspace_id, project_id, service_id, acknowledgement_digest, actor_id)
    values ($1, $2, $3, $4, $5) on conflict do nothing`, [identifier(input.project.workspaceId), identifier(input.project.id), identifier(input.serviceId), input.digest, identifier(input.actorId)]);
}

/**
 * For deployment planning and admission (`deploy-gate.ts`): why this draft may not deploy from its sources yet, or undefined.
 * `serviceIds` are the services the deployment changes: their open questions must be accepted. Access must stand for every
 * repository, because a deployment builds all of them. Nothing here reads GitHub.
 */
export async function importDeployBlock(db: Sql, project: DraftProject, serviceIds: readonly string[]): Promise<string | undefined> {
  const { services } = await listImportReviews(db, project);
  return services.map(sourceAccessBlock).find(Boolean) ?? importReviewBlock(services.filter(s => serviceIds.includes(s.serviceId)));
}
