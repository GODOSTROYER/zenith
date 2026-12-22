/** Server-owned approval of the exact source staged by an explicit GitHub import or refresh.
 * A digest is a comparison key, never a grant. Nothing in this module contacts GitHub
 * or grants deployment authority. Consumers lock/verify the live local grant in their
 * own product+platform transaction, and the isolated fetcher separately verifies GitHub. */
import { z } from "zod";
import {requirementsSchema} from "./execution-requirements";
import { digest } from "@/lib/controlplane/digest";
import type { Sql } from "@/lib/controlplane/types";
import { githubBuildRepository } from "@/lib/view/github-build-draft";
import { GithubSourceError } from "./types";

const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,159}$/);
const epoch = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const sha = z.string().regex(/^[a-f0-9]{40}$/), hash = z.string().regex(/^[a-f0-9]{64}$/);
const path = z.string().min(1).max(250).refine(s=>!s.startsWith('/') && !s.split('/').some(p=>!p||p==='.'||p==='..') && /^[A-Za-z0-9_.\-/]+$/.test(s));
const dir = z.union([z.literal(''),path]);
const ref = z.string().min(1).max(250).regex(/^[a-zA-Z0-9._+@/-]+$/).refine(s=>!s.includes('..')&&!s.startsWith('/')&&!s.endsWith('/')&&!s.includes('//'));
const scope = {workspaceId:id,projectId:id,serviceId:id};
const repository = z.string().min(3).max(140).refine(s=>githubBuildRepository(s)===s);
const recipe = z.object({...scope,repository,commitSha:sha,dockerfile:path,contextDir:dir,contextDigest:hash});
const observed = recipe.extend({bindingId:id,bindingVersion:epoch,sourceVersion:epoch,repositoryId:epoch,branch:ref,root:dir,requirements:requirementsSchema.optional()});
const witnessSchema = observed.extend({ format:z.literal('zenith.staged-github-source.v1'), appId:id,installationId:epoch }).strict();
export type StagedGithubSourceWitness=z.infer<typeof witnessSchema>;
export type InspectedStagedGithubSource=z.infer<typeof observed>;
export type ReleaseSourceScope=Pick<InspectedStagedGithubSource,"workspaceId"|"projectId"|"serviceId">;
export type ReviewedGithubSourceRead={ ok:true; witness:StagedGithubSourceWitness; digest:string }|{ok:false;reason:'not-reviewed'|'changed'|'unavailable'|'unsupported'};
export interface DraftGitSource { type?: string; repo?:string; ref?:string; dockerfile?:string; contextDir?:string; contextDigest?:string }
const stale=()=>new GithubSourceError('conflict','This repository, its access, or its pinned source changed. Review the source again.');

/** Only call with server-inspected private App facts after an explicit successful draft action.
 * We never hold these locks while running GitHub, or while writing the separate product manifest.
 * If the product write was ambiguous we issue no witness; consumers must also match its current persisted manifest. */
export async function retainStagedGithubSource(sql:Sql,input:InspectedStagedGithubSource,authorize:()=>Promise<void>):Promise<void> {
  const parsed=observed.safeParse(input); if(!parsed.success) throw stale(); const v=parsed.data;
  await sql.tx(async tx=>{
    const rows=await tx.query<{app_id:string;installation_id:number|string}>(`select b.app_id,b.installation_id
      from platform.github_source_bindings b join platform.github_project_sources a on a.workspace_id=b.workspace_id and a.binding_id=b.binding_id
      where b.workspace_id=$1 and a.project_id=$2 and b.binding_id=$3 and b.version=$4 and a.version=$5 and b.repository_id=$6
        and lower(b.owner||'/'||b.repo)=$7 and a.ref=$8 and a.root=$9 and a.context_dir=$10
        and b.revoked_at is null and b.name_current and a.detached_at is null for share of b,a`,
      [v.workspaceId,v.projectId,v.bindingId,v.bindingVersion,v.sourceVersion,v.repositoryId,v.repository,v.branch,v.root,v.contextDir]);
    if(rows.length!==1) throw stale();
    const w=witnessSchema.safeParse({...v,format:'zenith.staged-github-source.v1',appId:rows[0].app_id,installationId:Number(rows[0].installation_id)});
    if(!w.success) throw stale();
    await authorize();
    await tx.query(`insert into platform.github_staged_source_witnesses(workspace_id,project_id,service_id,witness,receipt_digest)
      values($1,$2,$3,$4::text::jsonb,$5) on conflict(workspace_id,project_id,service_id) do update set
      witness=excluded.witness,receipt_digest=excluded.receipt_digest,reviewed_at=clock_timestamp()
      where platform.github_staged_source_witnesses.receipt_digest<>excluded.receipt_digest`,
      [v.workspaceId,v.projectId,v.serviceId,JSON.stringify(w.data),digest(w.data)]);
  });
}

/** Use the same Sql transaction as reservation/claim, not a preflight on another connection. */
export async function readReviewedGithubSource(sql:Sql,input:ReleaseSourceScope & {source:DraftGitSource},options?:{lock?:boolean;expectedDigest?:string}):Promise<ReviewedGithubSourceRead> {
  const s=input.source;
  if(s?.type!==undefined&&s.type!=='git') return {ok:false,reason:'unsupported'};
  const r=recipe.safeParse({...input,repository:typeof s?.repo==='string'?githubBuildRepository(s.repo):undefined,
    commitSha:s?.ref,dockerfile:s?.dockerfile,contextDir:s?.contextDir==='.'?'':s?.contextDir??'',contextDigest:s?.contextDigest});
  if(!r.success) return {ok:false,reason:'unsupported'};
  const v=r.data;
  try {
    // The SQL function takes row/share locks even for a preview; they end with the short read transaction.
    const rows=await sql.query<{receipt_digest:string;witness:unknown}>(`select receipt_digest,witness from platform.github_current_source_witness($1,$2,$3,$4,$5,$6,$7,$8)`,
      [v.workspaceId,v.projectId,v.serviceId,v.repository,v.commitSha,v.dockerfile,v.contextDir,v.contextDigest]);
    if(!rows.length) return {ok:false,reason:options?.expectedDigest?'changed':'not-reviewed'};
    if(rows.length!==1) return {ok:false,reason:'unavailable'};
    const w=witnessSchema.safeParse(rows[0].witness);
    if(!w.success||digest(w.data)!==rows[0].receipt_digest||Object.entries(v).some(([k,x])=>w.data[k as keyof StagedGithubSourceWitness]!==x)) return {ok:false,reason:'unavailable'};
    if(options?.expectedDigest && options.expectedDigest!==rows[0].receipt_digest) return {ok:false,reason:'changed'};
    return {ok:true,witness:w.data,digest:rows[0].receipt_digest};
  } catch { return {ok:false,reason:'unavailable'}; }
}
