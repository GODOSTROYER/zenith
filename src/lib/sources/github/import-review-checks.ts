import type { AnyManifest } from "@/lib/domain/types";
import { checkHealthPath } from "@/lib/domain/health-path";
import { v1View } from "@/lib/resources/upgrade";
import type { BuildCandidate, SourceInspection } from "./inspect";

export type ImportReasonCode = "database-owner"|"health"|"port"|"external-data"|"build"|"migration"|"source-warning"|"source-unknown"|"proposal-unknown";
export interface ImportReviewChecks {
  reasons: ImportReasonCode[];
  draftChecked: boolean;
  service?: {hasHealthPath:boolean;hasPort:boolean;portMatchesDetected?:boolean;boundKinds:string[]};
}
// The text of a repository is evidence, not trusted UI copy. Only exact
// known sentences or anchored analyzer templates are categorized; unmatched
// signals are represented by a single enum per category, never their text.
function known(reason: string): ImportReasonCode | undefined {
  if (/^confirm the database owner[.!?]?$/i.test(reason)) return "database-owner";
  if (/^(?:no health endpoint was inferred for the primary service\.|no health endpoint found for [^\n]+: add \/healthz or configure one so deployments can be verified\.|no health endpoint was found for [^\n]+: add one \(for example \/healthz\) or accept an unverified deploy\.)$/i.test(reason)) return "health";
  if (/^the listening port of [^\n]+ could not be determined\.$/i.test(reason)) return "port";
  if (/^(?:unsupported datastore [a-z_]+ \(used under [^\n]+\): [^\n]+|[a-z_]+ is required \([^\n]+\) but the V1 manifest has no [a-z_]+ resource kind: [^\n]+)$/i.test(reason)) return "external-data";
  if (/^(?:no dockerfile at [^\n]+: the build recipe is inferred, not verified by a build\.|no dockerfile and no build recipe could be inferred for [^\n]+: add a dockerfile\.|[^\n]+ (?:has|have) no dockerfile; the build would use the inferred [^\n]+ confirm it or add a dockerfile\.|needs dockerfile: no dockerfile at [^\n]+ and no build recipe could be inferred[^\n]*\.)$/i.test(reason)) return "build";
  if (/^run the migration command [^\n]+ as a release step before traffic\. analysis never runs it\.(?: [^\n]+)?$/i.test(reason)) return "migration";
  return undefined;
}
function reasonsFor(input: SourceInspection, root:string|undefined): ImportReasonCode[] {
  // The analyzer retains repository-wide warning text even when requirements
  // are app-scoped. Never attribute a sibling's named issue to this service.
  const scoped = root!==undefined && (input.monorepo || input.plan.multiApp);
  const web=input.plan.services.filter(s=>s.root===root && s.kind==="web");
  const matches=(r:ImportReasonCode): boolean => {
    if(!scoped) return true;
    switch(r) {
      case "health": return web.some(s=>!s.healthPath);
      case "port": return web.some(s=>!s.port);
      case "build": return input.candidates.some(c=>c.root===root && (c.needsDockerfile || c.strategy==="buildpack" || c.strategy==="unknown"));
      case "external-data": return input.plan.datastores.some(d=>d.root===root && !d.supportedInV1);
      case "database-owner": return input.plan.datastores.some(d=>d.root===root && ["postgres","mysql","mongodb","sqlite"].includes(d.kind));
      case "migration": return input.plan.migrations.some(m=>m.root===root);
      default: return true;
    }
  };
  const reasons = new Set<ImportReasonCode>(), seen = new Set<string>();
  const group = (items: string[], fallback: ImportReasonCode) => { for (const value of items) {
    const clean=value.trim(); if(!clean) continue;
    const key=clean.toLowerCase(); if(seen.has(key)) continue;
    seen.add(key);const mapped=known(clean);
    if(!mapped) reasons.add(fallback); else if(matches(mapped)) reasons.add(mapped);
  }};
  group(input.plan.risks,"source-warning");
  group([...input.unknowns,...input.plan.unknowns],"source-unknown");
  group(input.plan.proposal?.unresolved ?? [],"proposal-unknown");
  return [...reasons];
}
const canonicalRepo=(value:string)=>value.toLowerCase().replace(/^https:\/\/github\.com\//,"").replace(/\.git$/,"").replace(/\/$/,"");
/** True only for an internally consistent immutable build proof from this authorized inspection. */
export function hasSelectedImportProof(input:SourceInspection, selected:BuildCandidate):boolean {
  const proof=input.buildSource;
  return !!proof && canonicalRepo(proof.repo)===canonicalRepo(input.owner+"/"+input.repo) && proof.ref===input.commitSha &&
    /^[a-f0-9]{40}$/i.test(proof.ref) && /^[a-f0-9]{64}$/i.test(proof.contextDigest) && proof.dockerfile===selected.dockerfile;
}
const compat: Record<string,readonly string[]>={postgres:["sql"],redis:["cache"],object_store:["blob"],queue:["queue_publish","queue_consume"],email:["smtp"]};

/** The caller supplies the manifest only after workspace/project authorization.
 * A deterministic service ID alone does not establish identity/revision.
 * These are draft facts only, never readiness, reachability or verification. */
export function reviewImportChecks(input:SourceInspection, root:string|undefined, manifest:AnyManifest, serviceId:string|undefined, branch:string):ImportReviewChecks {
  const reasons=reasonsFor(input,root);
  const unknown={reasons,draftChecked:false};
  if(!input.viaBinding || !serviceId || root===undefined || input.plan.needsAppChoice) return unknown;
  const selected=input.selected ?? input.candidates.find(c=>c.root===root);
  if(!selected || selected.root!==root) return unknown;
  const proof=input.buildSource;
  const repo=canonicalRepo(input.owner+"/"+input.repo);
  if((selected.strategy==="dockerfile" || proof) && !hasSelectedImportProof(input,selected)) return unknown;
  const m=v1View(manifest);
  const service=m.services.find(s=>s.id===serviceId);
  if(!service) return {reasons,draftChecked:true};
  const s=service.source;
  if(service.kind!=="web" || s.type!=="git" || canonicalRepo(s.repo)!==repo || s.ref!==(proof?.ref ?? branch) ||
    s.dockerfile!==proof?.dockerfile || (s.contextDir ?? "")!==(proof?.contextDir ?? "") || s.contextDigest!==proof?.contextDigest) return unknown;
  const detected=new Set(input.plan.datastores.filter(d=>d.root===root).map(d=>d.kind));
  const boundKinds = new Set<string>();
  for(const b of m.bindings) {
    if(b.from!==service.id) continue;
    const r=m.resources.find(resource=>resource.id===b.to);
    if(r && detected.has(r.kind) && compat[r.kind]?.includes(b.capability)) boundKinds.add(r.kind);
  }
  const web=input.plan.services.filter(candidate=>candidate.root===root && candidate.kind==="web");
  const checkedPort=(port:number|undefined):port is number=>typeof port==="number" && Number.isInteger(port) && port>=1 && port<=65535;
  const expectedPort=web.length===1 ? web[0].port : undefined;
  const hasPort=checkedPort(service.port);
  const match=hasPort && checkedPort(expectedPort) ? {portMatchesDetected:service.port===expectedPort} : {};
  return {reasons,draftChecked:true, service:{hasHealthPath:!!service.healthPath && checkHealthPath(service.healthPath).ok,
    hasPort,...match,boundKinds:[...boundKinds].sort()}};
}
