import {githubExecutionRequirements} from "./execution-requirements";
/**
 * Review an immutable GitHub source revision, then stage ONLY that source on
 * the selected draft web service. Nothing here constructs or dispatches a build.
 */
import { digest } from "@/lib/controlplane/digest";
import { contentHash, type AnyManifest, type Project } from "@/lib/domain/types";
import {
  githubBuildRepository, githubBuildServices, type GithubBuildPreview,
} from "@/lib/view/github-build-draft";
import { importRuntimeAdmission } from "@/lib/view/import-runtime-admission";
import type { InspectedStagedGithubSource } from "./release-source-witness";
import type { SourceInspection, SourceInspectionRequest } from "./inspect";
import type { ProjectRepositorySource } from "./project-source";
import { GithubSourceError, repository } from "./types";

interface ActiveAttachment {
  source: ProjectRepositorySource;
  bindingVersion: number;
}
interface Scope { workspaceId: string; projectId: string; serviceId: string }
interface DraftEdit { projectId: string; manifest: AnyManifest; expectedHash: string; sourceWitness?: InspectedStagedGithubSource; metadataOnly?: boolean }
interface ReadPorts {
  readProject: (workspaceId: string, projectId: string) => Project | undefined;
  readAttachment: (workspaceId: string, projectId: string) => Promise<ActiveAttachment | null>;
  inspect: (input: SourceInspectionRequest) => Promise<SourceInspection>;
  /** Enables trusted installed-source review even for a legacy unchanged SHA. */
  hasStagedWitness?: (source:InspectedStagedGithubSource)=>Promise<boolean>;
}

const SHA = /^[a-f0-9]{40}$/;
const HASH = /^[a-f0-9]{64}$/;
const localPath = (s: string) => s.length <= 200 && /^(?!.*\.\.)[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*$/.test(s) &&
  s.split("/").every(part => part !== ".");
const context = (dir: string | undefined) => !dir || dir === "." ? "" : dir;
const stale = (detail = "This build review is out of date. Check the tracked commit again before staging.") => new GithubSourceError("conflict", detail);
const blocked = (reason: string) => ({ kind: "blocked" as const, reason });

function usableAttachment(row: ActiveAttachment | null, projectId: string): row is ActiveAttachment {
  return !!row && !row.source.revoked && row.source.projectId === projectId &&
    Number.isSafeInteger(row.source.version) && row.source.version > 0 &&
    Number.isSafeInteger(row.bindingVersion) && row.bindingVersion > 0;
}

export function createGithubBuildDraftReview(deps: ReadPorts) {
  function draft(scope: Scope) {
    const project = deps.readProject(scope.workspaceId, scope.projectId);
    if (!project || project.id !== scope.projectId || project.workspaceId !== scope.workspaceId)
      throw new GithubSourceError("refused", "Select an accessible project before checking its build source.");
    return project.workingManifest;
  }
  async function prepare(
    scope: Scope, signal?: AbortSignal, expectedDraftDigest?: string,
  ): Promise<{ preview: GithubBuildPreview; attachmentDigest?: string; sourceWitness?: InspectedStagedGithubSource; metadataOnly?:boolean }> {
    const working = draft(scope);
    const draftDigest = digest(working);
    if (expectedDraftDigest && expectedDraftDigest !== draftDigest) throw stale("The project draft changed. Check the tracked commit again before staging.");
    const attached = await deps.readAttachment(scope.workspaceId, scope.projectId);
    if (!usableAttachment(attached, scope.projectId)) return { preview: blocked("Attach an active GitHub repository to this project first.") };
    const { source } = attached;
    const attachmentDigest = digest(attached);
    const service = githubBuildServices(working, source.repository).find(s => s.id === scope.serviceId);
    if (!service) return { preview: blocked("Select a draft web service already using this GitHub repository.") };
    const [owner, repo] = source.repository.split("/");
    const identity = repository(owner, repo);
    const root = context(source.root), contextDir = context(source.contextDir);
    if ((root && !localPath(root)) || (contextDir && !localPath(contextDir))) {
      return { preview: blocked("The attached app folder or build context is not supported by this Dockerfile build path.") };
    }
    if (context(service.source.contextDir) !== contextDir) {
      return { preview: blocked("This service uses a different build context. Review its source configuration before refreshing the commit.") };
    }
    if (signal?.aborted) throw new GithubSourceError("unavailable");
    const inspection = await deps.inspect({
      ...identity, workspaceId: scope.workspaceId, ref: source.ref, root, contextDir, accessKind: "installed", signal,
    });
    if (signal?.aborted) throw new GithubSourceError("unavailable");
    if (
      inspection.execution !== "static_only" || !inspection.viaBinding ||
      inspection.bindingId !== source.bindingId || inspection.bindingVersion !== attached.bindingVersion ||
      inspection.repositoryId !== source.repositoryId ||
      githubBuildRepository(`${inspection.owner}/${inspection.repo}`) !== githubBuildRepository(source.repository) ||
      digest(await deps.readAttachment(scope.workspaceId, scope.projectId)) !== attachmentDigest
    ) throw stale("The repository attachment or its access changed. Refresh Source and check the commit again.");
    if (digest(draft(scope)) !== draftDigest) throw stale("The project draft changed while checking GitHub. Check the tracked commit again.");
    const chosen = inspection.selected;
    const proof = inspection.buildSource;
    if (!chosen || chosen.root !== root || chosen.strategy !== "dockerfile" || chosen.needsDockerfile || !chosen.dockerfile || !proof) {
      return { preview: blocked("No supported Dockerfile was found for the attached app folder. Add one or choose a different folder in Repository.") };
    }
    if (
      !localPath(proof.dockerfile) || (root && !proof.dockerfile.startsWith(`${root}/`)) || proof.dockerfile !== chosen.dockerfile ||
      !SHA.test(proof.ref) || proof.ref !== inspection.commitSha || !HASH.test(proof.contextDigest) ||
      proof.contextDir !== contextDir || githubBuildRepository(proof.repo) !== githubBuildRepository(source.repository)
    ) throw new GithubSourceError("refused", "The Dockerfile proof does not match the inspected commit and build context.");
    if (service.source.dockerfile && service.source.dockerfile !== proof.dockerfile) {
      return { preview: blocked("The detected Dockerfile differs from the service’s current one. Review the build recipe before changing it.") };
    }
    const pinned = { ref: proof.ref, dockerfile: proof.dockerfile, contextDir, contextDigest: proof.contextDigest };
    const same = service.source.ref === pinned.ref && service.source.dockerfile === pinned.dockerfile &&
      context(service.source.contextDir) === pinned.contextDir && service.source.contextDigest === pinned.contextDigest;
    if(deps.hasStagedWitness && (!inspection.plan || !Array.isArray(inspection.plan.services) || importRuntimeAdmission(inspection,root,proof.dockerfile).issue))
      return {preview:blocked("Inspect a single supported web process at this app root before reviewing its build source.")};
    const sourceWitness:InspectedStagedGithubSource={...scope,requirements:githubExecutionRequirements(inspection,root),bindingId:source.bindingId,bindingVersion:attached.bindingVersion,
      repositoryId:source.repositoryId,sourceVersion:source.version,repository:`${identity.owner}/${identity.repo}`,branch:source.ref,
      root,commitSha:pinned.ref,dockerfile:pinned.dockerfile,contextDir:pinned.contextDir,contextDigest:pinned.contextDigest};
    const current=same && (!deps.hasStagedWitness || await deps.hasStagedWitness(sourceWitness));
    return { attachmentDigest,sourceWitness,metadataOnly:same, preview: {
      kind: current ? "current" : "review",
      serviceId: service.id, repository: source.repository, trackedRef: source.ref, appRoot: root,
      before: { ref: service.source.ref, dockerfile: service.source.dockerfile, contextDir: service.source.contextDir },
      pinned, draftDigest,
      reviewDigest: digest({ format: "zenith.github-build-draft.v1", ...scope, draftDigest, attachmentDigest, pinned,requirements:sourceWitness.requirements }),
    } };
  }
  return {
    async preview(scope: Scope, signal?: AbortSignal): Promise<GithubBuildPreview> {
      return (await prepare(scope, signal)).preview;
    },
    /**
     * The review digest isn't a token or a permission. Recompute it from fresh
     * authorized facts. A moved branch, changed draft or changed GitHub binding
     * requires new human review. Recheck the actor after GitHub I/O.
     */
    async stage<T>(
      scope: Scope, review: { draftDigest: string; reviewDigest: string },
      authorize: () => Promise<void>, writeDraft: (edit: DraftEdit) => Promise<T>, signal?: AbortSignal,
    ): Promise<T> {
      const { preview, attachmentDigest,sourceWitness,metadataOnly } = await prepare(scope, signal, review.draftDigest);
      if (preview.kind !== "review" || preview.reviewDigest !== review.reviewDigest) throw stale();
      await authorize();
      if (signal?.aborted) throw new GithubSourceError("unavailable");
      if (digest(await deps.readAttachment(scope.workspaceId, scope.projectId)) !== attachmentDigest)
        throw stale("The repository attachment or its access changed. Refresh Source and check the commit again.");
      if (signal?.aborted) throw new GithubSourceError("unavailable");
      const before = draft(scope);
      if (digest(before) !== preview.draftDigest) throw stale("The project draft changed. Check the tracked commit again before staging.");
      const service = githubBuildServices(before, preview.repository).find(s => s.id === scope.serviceId);
      if (!service) throw stale();
      // Do not round-trip a browser manifest or modify any other fields. The
      // product's existing validator, stale-write check and audit own the save.
      const manifest: AnyManifest = { ...before, services: before.services.map(s => s.id === service.id ? {
        ...s, source: { ...service.source, ...preview.pinned },
      } : s) };
      return writeDraft({ projectId: scope.projectId, manifest, expectedHash: contentHash(before), ...(deps.hasStagedWitness?{sourceWitness,metadataOnly}:{}) });
    },
  };
}
