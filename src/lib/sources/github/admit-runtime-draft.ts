import {githubExecutionRequirements} from "./execution-requirements";
import type { NextRequest } from "next/server";
import { createHash } from "node:crypto";
import type { ActionRun } from "@/lib/actions/core";
import { githubImportIdentity } from "./import-identity";
import { githubBuildRepository, githubBuildServices } from "@/lib/view/github-build-draft";
import { retainStagedGithubSource } from "./release-source-witness";
import { z } from "zod";
import {safeImportHealthLabel} from "@/lib/view/import-health-label";
import { browserCaller, freshBrowserAdmin, safeFailure } from "@/app/api/platform/v1/github/_lib/admin";
import { platformDb } from "@/lib/controlplane/db/open";
import { ApiError } from "@/lib/server/errors";
import { scopedProject } from "@/lib/server/scope";
import { importRuntimeAdmission } from "@/lib/view/import-runtime-admission";
import { buildCheck, serviceNameFor } from "@/lib/view/setup-github";
import { createGithubSourceInspector, type SourceInspection } from "./inspect";
import { getProjectRepository, type ProjectRepositorySource } from "./project-source";

const id=z.string().regex(/^[A-Za-z0-9_-]{1,100}$/);
const epoch=z.number().int().min(1).max(Number.MAX_SAFE_INTEGER);
const body=z.object({
  projectId:id,name:z.string().min(1).max(100),kind:z.literal("web"),repo:z.string().regex(/^https:\/\/github\.com\/[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/),
  ref:z.string().regex(/^[a-f0-9]{40}$/),dockerfile:z.string().min(1).max(250),port:z.number().int().min(1).max(65535).optional(),healthPath:z.string().min(1).max(140).optional(),
  githubImport:z.object({bindingId:id,branch:z.string().min(1).max(250),root:z.string().max(200),bindingVersion:epoch,sourceVersion:epoch,
    proof:z.object({contextDir:z.string().max(200),contextDigest:z.string().regex(/^[a-f0-9]{64}$/)}).strict()}).strict(),
}).strict();
export type SubmittedRuntimeDraft = z.infer<typeof body>;
const stale=()=>new ApiError("The selected GitHub source, grant or draft settings changed. Inspect the app again before adding it.",409);
function matchesAttachment(input:SubmittedRuntimeDraft, saved:{version:number; source:ProjectRepositorySource|null}) {
  const a=saved.source, g=input.githubImport;
  return !!a && !a.revoked && a.projectId===input.projectId && a.bindingId===g.bindingId && a.root===g.root && a.ref===g.branch &&
    a.contextDir===g.proof.contextDir && a.version===g.sourceVersion && saved.version===g.sourceVersion && input.repo.toLowerCase()==="https://github.com/"+a.repository.toLowerCase();
}
export function verifyRuntimeDraft(input:SubmittedRuntimeDraft,saved:{version:number;source:ProjectRepositorySource|null},observed:SourceInspection):void {
  if(!matchesAttachment(input,saved)) throw stale();
  const g=input.githubImport, asset=observed.buildSource, candidate=buildCheck(observed).candidate;
  const repo=observed.owner+"/"+observed.repo;
  if(observed.execution!=="static_only" || !observed.viaBinding || observed.bindingId!==g.bindingId || observed.bindingVersion!==g.bindingVersion || observed.commitSha!==input.ref ||
    observed.repositoryId!==saved.source!.repositoryId || repo.toLowerCase()!==saved.source!.repository.toLowerCase() ||
    !candidate || candidate.root!==g.root || candidate.strategy!=="dockerfile" || candidate.needsDockerfile || candidate.dockerfile!==input.dockerfile ||
    !asset || asset.repo.toLowerCase()!==repo.toLowerCase() || asset.ref!==input.ref || asset.dockerfile!==input.dockerfile ||
    asset.contextDir!==g.proof.contextDir || asset.contextDigest!==g.proof.contextDigest ||
    input.name!==serviceNameFor(observed.repo,g.root)) throw stale();
  const admission=importRuntimeAdmission(observed,g.root,candidate.dockerfile);
  if(admission.issue) throw new ApiError(admission.issue,409);
  if(input.port!==undefined && input.port!==admission.detectedPort) throw stale();
  if(input.healthPath!==undefined){
    const web=observed.plan.services.filter(s=>s.root===g.root&&s.kind==='web');
    if(web.length!==1||safeImportHealthLabel(web[0].healthPath)!==input.healthPath)throw stale();
  }
}

/** Only the guided GitHub variant of system.addService uses this boundary.
 * Read the currently attached branch through its installation. Revalidate the current
 * grant + attachment together before invoking the separate draft store. No
 * build, cloud call, secret lookup, health test, or deploy takes place. */
export async function withGithubRuntimeDraft<T extends ActionRun>(req:NextRequest,scopeProject:string|undefined,input:unknown,run:()=>Promise<T>):Promise<T> {
  const parsed=body.safeParse(input);
  if(!parsed.success || scopeProject!==parsed.data.projectId) throw new ApiError("Reinspect one connected app to stage its current web runtime.",400);
  const draft=parsed.data,g=draft.githubImport;
  const caller=await browserCaller(req,true);
  const validateScope=async()=>{
    await freshBrowserAdmin(req,caller,true);
    const p=scopedProject(draft.projectId);
    if(p.id!==draft.projectId || p.workspaceId!==caller.workspaceId) throw stale();
  };
  await validateScope();
  const sql=await platformDb();
  const before=await getProjectRepository(sql,caller.workspaceId,draft.projectId);
  if(!matchesAttachment(draft,before)) throw stale();
  const [owner,repo]=before.source!.repository.split("/");
  let inspected:SourceInspection;
  try {
    inspected=await createGithubSourceInspector({db:platformDb})({workspaceId:caller.workspaceId,owner,repo,ref:g.branch,root:g.root||".",contextDir:g.proof.contextDir,accessKind:"installed",signal:req.signal});
  } catch(error){ return safeFailure(error); }
  verifyRuntimeDraft(draft,before,inspected);
  await validateScope();
  await sql.tx(async tx=>{
    const binding=await tx.query<{version:number;revoked_at:unknown}>("select version,revoked_at from platform.github_source_bindings where workspace_id=$1 and binding_id=$2 for share",[caller.workspaceId,g.bindingId]);
    if(binding.length!==1 || binding[0].revoked_at!=null || Number(binding[0].version)!==g.bindingVersion) throw stale();
    await tx.query("select version from platform.github_project_sources where workspace_id=$1 and project_id=$2 for share",[caller.workspaceId,draft.projectId]);
    const current=await getProjectRepository(tx,caller.workspaceId,draft.projectId);
    if(!matchesAttachment(draft,current) || current.source?.repositoryId!==inspected.repositoryId) throw stale();
    if(req.signal.aborted) throw stale();
  });
  // The control store may retry a transaction. Never perform logging or a
  // product-store mutation inside it. This is admission of this one reviewed
  // draft request, not a distributed transaction or future provider grant.
  if(req.signal.aborted) throw stale();
  const outcome=await run();
  // A plan, refusal or ambiguous write is not an approved source. No request
  // field can independently create this witness. A repeated explicit stage
  // may safely finish a receipt after a prior interrupted/ambiguous write.
  if(outcome.result?.ok!==true) return outcome;
  const serviceId="git-"+createHash("sha256").update(githubImportIdentity(draft.projectId,g.bindingId,g.branch,g.root)).digest("hex").slice(0,32);
  if(!outcome.result.data || typeof outcome.result.data!=="object" || !("serviceId" in outcome.result.data) || outcome.result.data.serviceId!==serviceId) throw stale();
  const recipe=inspected.buildSource!, canonicalRepo=githubBuildRepository(recipe.repo);
  const match=githubBuildServices(scopedProject(draft.projectId).workingManifest,recipe.repo).find(s=>s.id===serviceId);
  if(!canonicalRepo || !match || match.source.ref!==recipe.ref || match.source.dockerfile!==recipe.dockerfile || match.source.contextDir!==recipe.contextDir || match.source.contextDigest!==recipe.contextDigest) throw stale();
  try {
    await retainStagedGithubSource(sql,{workspaceId:caller.workspaceId,projectId:draft.projectId,serviceId,
      requirements:githubExecutionRequirements(inspected,g.root),bindingId:g.bindingId,bindingVersion:g.bindingVersion,sourceVersion:g.sourceVersion,repositoryId:before.source!.repositoryId,
      repository:canonicalRepo,branch:g.branch,root:g.root,commitSha:recipe.ref,dockerfile:recipe.dockerfile,contextDir:recipe.contextDir,contextDigest:recipe.contextDigest},validateScope);
  } catch(error) {
    if(error instanceof ApiError) throw error;
    throw new ApiError("The draft may have been saved, but its source review was not retained. Check the draft and review this source again; no deployment started.",409);
  }
  return outcome;
}
