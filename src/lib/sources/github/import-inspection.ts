/** Server projection for the focused import flow. A source belonging to a different installation,
 * project or folder must never donate configured names. This intentionally does not return a raw
 * proposal, migration/build/start command, vault URI, environment literal, or sibling draft.
 */
import { checkHealthPath } from "@/lib/domain/health-path";
import type { AnyManifest } from "@/lib/domain/types";
import type { SourceInspection, BuildCandidate } from "./inspect";
import { githubImportIdentity } from "./import-identity";
import { reviewImportChecks } from "./import-review-checks";
import { importRuntimePreview } from "./import-runtime-preview";
import { buildCheck } from "@/lib/view/setup-github";
import { draftImportServiceId, projectImportConfiguration, unknownImportConfiguration } from "@/lib/view/import-configuration";

export async function importInspectionResponse(result: SourceInspection, selected: {
  projectId: string; branch: string; manifest: AnyManifest;
}) {
  const plan=result.plan, candidate=buildCheck(result).candidate;
  const root=candidate?.root;
  const serviceId = result.viaBinding && result.bindingId && root!==undefined
    ? await draftImportServiceId(githubImportIdentity(selected.projectId,result.bindingId,selected.branch,root)) : undefined;
  const reviewChecks=reviewImportChecks(result,root,selected.manifest,serviceId,selected.branch);
  const projection = result.viaBinding ? projectImportConfiguration(plan.envVars, root, selected.manifest, serviceId)
    : unknownImportConfiguration(plan.envVars,root);
  const relevant = root === undefined ? [] : projection.rows.filter(row=>row.status!=="Other app");
  const otherAppCount = root === undefined ? 0 : projection.rows.length-relevant.length;
  const importConfiguration = {...projection,rows:relevant,...(otherAppCount ? {otherAppCount}: {})};
  // Sibling groups can describe the same issue. Preserve equality without sending arbitrary source text.
  const signals=new Map<string,string>();
  const ids=(values: readonly string[])=>[...new Set(values.map(v=>{
    const k=v.trim().toLowerCase(); if (!signals.has(k)) signals.set(k,"signal-"+(signals.size+1)); return signals.get(k)!;
  }))];
  const safeCandidate=(c:BuildCandidate)=>({root:c.root,strategy:c.strategy,...(c.dockerfile ? {dockerfile:c.dockerfile}:{}),
    ...(c.language ? {language:c.language}:{}),needsDockerfile:c.needsDockerfile,confidence:c.confidence,note:""});
  const inSelectedApp = (v: {root:string}) => root!==undefined && v.root===root;
  return {
    owner:result.owner,repo:result.repo,repositoryId:result.repositoryId,bindingId:result.bindingId,bindingVersion:result.bindingVersion,
    commitSha:result.commitSha,viaBinding:result.viaBinding,monorepo:result.monorepo,truncated:result.truncated,
    candidates:result.candidates.map(safeCandidate),...(result.selected?{selected:safeCandidate(result.selected)}:{}),
    ...(result.buildSource?{buildSource:{repo:result.buildSource.repo,ref:result.buildSource.ref,dockerfile:result.buildSource.dockerfile,
      contextDir:result.buildSource.contextDir,contextDigest:result.buildSource.contextDigest}}:{}),
    unknowns:ids(result.unknowns), execution:"static_only" as const, importConfiguration,
    reviewChecks, runtimePreview:importRuntimePreview(result,root,selected.manifest,serviceId,reviewChecks),
    plan:{multiApp:plan.multiApp,needsAppChoice:plan.needsAppChoice,root:plan.root,apps:plan.apps.map(a=>({root:a.root})),
      services:plan.services.filter(inSelectedApp).map(s=>({name:s.name,kind:s.kind,root:s.root,port:Number.isInteger(s.port) && s.port!>=1 && s.port!<=65535 ? s.port : undefined,healthPath:s.healthPath && checkHealthPath(s.healthPath).ok ? true:undefined,confidence:s.confidence})),
      datastores:plan.datastores.filter(inSelectedApp).map(s=>({kind:s.kind,root:s.root,supportedInV1:s.supportedInV1})),
      envVars:importConfiguration.rows.map(v=>({name:v.name,classification:v.classification,roots:root===undefined?[]:[root]})),
      migrations:plan.migrations.filter(inSelectedApp).map(m=>({tool:m.tool,root:m.root})),
      risks:ids(plan.risks),unknowns:ids(plan.unknowns),...(plan.proposal?{proposal:{unresolved:ids(plan.proposal.unresolved)}}:{})}
  };
}
