import type {CloudConnection} from "@/lib/domain/types";
import type {WorkspaceRole} from "@/lib/domain/roles";
import {awsOwnershipModel,type AwsPickerView} from "./aws-ownership";
import type {ProviderLike} from "./setup-connections";
import {safeCloudLabel} from "./cloud-label";

/** UI-only sentinel. It is never serialized to an action or used as a product record ID. */
export const LOCAL_REHEARSAL_TARGET = "__local_rehearsal__";
export interface NewEnvironmentTarget {
  id:string; label:string; region?:string; kind:"sandbox"|"aws"|"other"; selectable:boolean; reason?:string;
  /** Safe in-memory evidence of the exact reviewed option. Not a permission or a credential. */
  observation?:string;
}
interface Input {
  workspaceId?:string; projectId:string; role?:WorkspaceRole|null; awsOnly:boolean; loaded:boolean;
  connections:readonly CloudConnection[]; providers:readonly ProviderLike[]; views?:readonly AwsPickerView[];
}
const idSafe=(x:string)=>/^[a-zA-Z0-9][\w.:-]{0,127}$/.test(x);
const displayRegion=(value?:string)=>value && /^[a-z0-9][a-z0-9-]{0,38}$/.test(value) ? value : undefined;
export function environmentCreateTargets({workspaceId,projectId,role,awsOnly,loaded,connections,providers,views}:Input):NewEnvironmentTarget[] {
  const scoped=connections.filter(x=>(workspaceId ? workspaceId===x.workspaceId : !awsOnly) && idSafe(x.id));
  const allowed=loaded && !!projectId && (!awsOnly || !!workspaceId) && (role==="admin" || role==="editor");
  const local=scoped.filter(c=>c.provider==="sandbox");
  // The build creates an isolated sandbox row on demand. If the saved row is
  // ambiguous, revoked, or unhealthy do not quietly use a different target.
  const sandboxRegistry=providers.filter(p=>p.id==="sandbox");
  const localRegion=local[0] ? displayRegion(local[0].region) : "local";
  const localOK=sandboxRegistry.length===1 && sandboxRegistry[0].availability==="available" && !!localRegion &&
    (local.length===0 || (local.length===1 && local[0].status==="healthy" && !local[0].revokedAt));
  const sandbox:NewEnvironmentTarget={id:LOCAL_REHEARSAL_TARGET,label:"Local sandbox",region:localRegion,kind:"sandbox",selectable:allowed&&localOK,
    reason:!allowed ? "You cannot create environments in this project." : !localOK ? "The saved sandbox is unavailable." : undefined,
    observation:JSON.stringify([workspaceId,projectId,local.map(c=>[c.id,c.region,c.status,c.revokedAt])])};
  const owners=awsOnly ? awsOwnershipModel({scope:"workspace",workspaceId,providers,role,connections:scoped,views}).accounts : [];
  const byAWS=new Map(owners.map(c=>[c.id,c]));
  const records=scoped.filter(c=>c.provider!=="sandbox").filter((c,i,a)=>a.findIndex(v=>v.id===c.id)===i).sort((a,b)=>a.id.localeCompare(b.id));
  return [sandbox,...records.map((c):NewEnvironmentTarget=>{
    const stored=scoped.filter(r=>r.id===c.id).length===1 && !c.revokedAt && c.status==="healthy";
    const registered=providers.filter(p=>p.id===c.provider);
    const adapterOK=registered.length===1 && registered[0].availability==="available";
    const localstack=c.provider==="localstack", aws=c.provider==="aws";
    const awsRecord=byAWS.get(c.id);
    const eligibleBeta=aws ? (role==="admin" && !!awsRecord?.verifiedAt) : localstack;
    const selectable=allowed && stored && adapterOK && !!displayRegion(c.region) && (!awsOnly||eligibleBeta);
    const label=awsRecord?.label ?? safeCloudLabel(c.label,localstack?"LocalStack":aws?"AWS account":"Saved connection");
    const reason=selectable ? undefined : !allowed ? "You cannot create environments in this project."
      : awsOnly && !aws && !localstack ? "Unavailable in this beta."
      : c.revokedAt ? "This connection was revoked." : !stored ? "The saved connection needs attention."
      : !adapterOK ? "This provider is unavailable." : !displayRegion(c.region) ? "The saved target region could not be confirmed." : awsOnly && role!=="admin" ? "Only workspace admins can select an AWS account."
      : "The saved AWS identity could not be confirmed.";
    return {id:c.id,label,region:displayRegion(c.region),kind:localstack?"sandbox":aws?"aws":"other",selectable,reason,
      observation:JSON.stringify([workspaceId,projectId,c.id,c.provider, c.platformConnectionId ?? "",c.lastCheckedAt,awsRecord?.verifiedAt,awsRecord?.maskedId,label,displayRegion(c.region)])};
  })];
}
