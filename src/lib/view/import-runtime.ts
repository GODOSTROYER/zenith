import type { GithubInspection } from "@/lib/client/setup-github";
import { chosenCandidate, serviceNameFor } from "./setup-github";
import { safeImportHealthLabel } from "./import-health-label";

export interface ImportRuntimeModel {
  target:{label:string;scope:string;proof:"selected"|"ambiguous"|"unsupported"|"unknown";confidence?:string;detectedProcess?:string};
  otherServices:{key:string;label:string;kind:string;rootLabel:string}[];
  dependencies:{key:string;label:string;rootLabel:string;state:"Not provisioned"|"External"|"Binding staged"}[];
  detectedPort?:number; detectedHealth?:string; detectedHealthSeen:boolean;
  draftPort?:number; draftHealth?:string; draftHealthSet:boolean;
  draftState:"new"|"existing"|"unknown"; dockerfile?:string; revision?:string; contextLabel?:string;
  migrationTools:string[]; otherAppServiceCount:number;
}

const serviceKinds = new Map(Object.entries({web:"Web service",worker:"Background worker",cron:"Scheduled job",static:"Static site"}));
const stores = new Map(Object.entries({postgres:"PostgreSQL",redis:"Redis",object_store:"Object storage",queue:"Queue",email:"Email",mysql:"MySQL",mongodb:"MongoDB",rabbitmq:"RabbitMQ",kafka:"Kafka",sqlite:"SQLite"}));
const migrationTools = new Map(Object.entries({prisma:"Prisma",knex:"Knex",typeorm:"TypeORM",sequelize:"Sequelize",drizzle:"Drizzle","node-pg-migrate":"node-pg-migrate","db-migrate":"db-migrate",alembic:"Alembic",django:"Django",rails:"Rails",flyway:"Flyway",liquibase:"Liquibase",goose:"goose","golang-migrate":"golang-migrate"}));
const validPort = (v:unknown):v is number => typeof v==="number" && Number.isInteger(v) && v>=1 && v<=65535;
const privateLooking = (s:string) => /(?:^|[-_.])(?:secrets?|credentials?|password|bearer|private[-_]?key|api[-_]?key|token)(?:[-_.]|$)|^(?:sk[-_]|gh[pousr]_|AKIA)/i.test(s);
const segment = (s:string) => /^[a-z0-9][a-z0-9._-]{0,47}$/i.test(s) && !privateLooking(s) && !/^[a-z0-9]{25,}$/i.test(s);
function pathLabel(path:string|undefined, dockerfile=false):string|undefined {
  if (!path || path.length>150) return undefined;
  const parts=path.split("/");
  if(parts.length>8 || !parts.every(segment)) return undefined;
  if(dockerfile && !/^(?:Dockerfile(?:[.-][a-z0-9_-]+)?|[a-z0-9_-]+\.Dockerfile)$/i.test(parts.at(-1)!)) return undefined;
  return path;
}
/** Actual new service name comes from the same action input, not the first detected process. */
export function importRuntimeModel(result: GithubInspection, selectedRoot?:string):ImportRuntimeModel {
  const plan=result.plan, candidate=chosenCandidate(result), root=selectedRoot ?? candidate?.root ?? plan?.root;
  const scope=root===""?"Repository root":root!==undefined ? (pathLabel(root) ? `App folder: ${pathLabel(root)}` : "Selected app folder") : "Folder not confirmed";
  const matchingRoot=root!==undefined && !plan?.needsAppChoice && (plan?.root===undefined || plan.root===root)
    && (!candidate || candidate.root===root);
  const scopeSafe=root==="" || !!pathLabel(root);
  const scopeLabel=root===""?"Repository root":(pathLabel(root) ?? "Selected app");
  const serviceList=matchingRoot ? (plan?.services.filter(s=>s.root===root) ?? []) : [];
  const web=serviceList.filter(s=>s.kind==="web"), selected=web.length===1 ? web[0] : undefined;
  const proof=result.buildSource;
  const revision=/^[a-f0-9]{40}$/i.test(result.commitSha)?result.commitSha.slice(0,12):undefined;
  const verified=matchingRoot && !!revision && !!result.bindingId && result.viaBinding && !result.truncated
    && candidate?.strategy==="dockerfile" && !candidate.needsDockerfile && !!candidate.dockerfile && !!proof
    && proof.repo.toLowerCase() === (result.owner+"/"+result.repo).toLowerCase() && proof.ref===result.commitSha
    && proof.dockerfile===candidate.dockerfile && /^[a-f0-9]{64}$/i.test(proof.contextDigest);
  const certainty: ImportRuntimeModel["target"]["proof"]=!matchingRoot || !plan ? "unknown" : web.length>1 ? "ambiguous"
    : !selected && serviceList.length ? "unsupported" : !selected || !verified ? "unknown":"selected";
  const baseName=root===undefined?"":serviceNameFor(result.repo,root);
  const label=selected && segment(baseName) ? baseName : "Web service";
  const displayProcess=selected && segment(selected.name) && selected.name!==label ? selected.name : undefined;
  const conf = selected && ({low:"Low confidence",medium:"Medium confidence",high:"High confidence"} as const)[selected.confidence];
  const preview=matchingRoot && !!selected && !!result.runtimePreview ? result.runtimePreview : undefined;
  const checked = result.reviewChecks;
  const draftState = !verified || !preview || !checked?.draftChecked ? "unknown"
    : preview.draftState === "new" && !checked.service ? "new"
    : preview.draftState === "existing" && checked.service && preview.draft ? "existing" : "unknown";
  const draft = draftState==="existing" ? preview?.draft : undefined;
  const given = preview?.detected;
  const inferredPort = given ? given.port : selected?.port;
  const healthSeen=given ? given.hasHealthPath : selected?.healthPath === true;
  const comparison=verified && draftState==="existing" && result.reviewChecks?.draftChecked ? result.reviewChecks.service : undefined;
  const scopeKinds = new Set(comparison?.boundKinds ?? []);
  const dependencies = new Map<string,ImportRuntimeModel["dependencies"][number]>();
  for (const d of matchingRoot ? plan?.datastores.filter(x=>x.root===root) ?? [] : []) {
    const name=stores.get(d.kind) ?? "Other data dependency", key=stores.has(d.kind) ? d.kind : "other";
    const prev=dependencies.get(key);
    const state=scopeKinds.has(d.kind) ? "Binding staged" : (!d.supportedInV1 || prev?.state==="External" ? "External":"Not provisioned");
    dependencies.set(key,{key,label:name,rootLabel:scopeLabel,state});
  }
  const otherServices = serviceList.filter(s=>s!==selected).map((s,i)=>({
    key:`detected-${i}`,label:segment(s.name)?s.name:"Detected process",kind:serviceKinds.get(s.kind)??"Other process",rootLabel:scopeLabel,
  }));
  const migrations=matchingRoot ? plan?.migrations.filter(m=>m.root===root).map(m=>migrationTools.get(m.tool)??"Other migration tool") ?? [] : [];
  return {target:{label,scope,proof:certainty,...(conf?{confidence:conf}:{}),...(displayProcess?{detectedProcess:displayProcess}:{})},
    dependencies:[...dependencies.values()],otherServices,otherAppServiceCount:matchingRoot ? plan?.services.filter(s=>s.root!==root).length ?? 0 : 0,
    detectedPort:validPort(inferredPort) ? inferredPort : undefined,detectedHealth:safeImportHealthLabel(given?.healthPath),detectedHealthSeen:!!healthSeen,
    draftPort:validPort(draft?.port) ? draft.port : undefined,draftHealth:safeImportHealthLabel(draft?.healthPath),draftHealthSet:draft?.hasHealthPath===true,
    draftState,revision,dockerfile:scopeSafe && verified ? pathLabel(proof?.dockerfile,true) : undefined,
    contextLabel:scopeSafe && verified && proof ? (proof.contextDir==="" ? "Repository root" : pathLabel(proof.contextDir) ?? "Selected build context") : undefined,
    migrationTools:[...new Set(migrations)]};
}
