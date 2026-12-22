import {safeCloudLabel as safeLabel} from "./cloud-label";
import type {CloudConnection} from "@/lib/domain/types";
import type {WorkspaceRole} from "@/lib/domain/roles";
import {providerMarkFor,type ProviderMarkKind} from "./mark-kinds";
import {providerTitle,type ProviderLike} from "./setup-connections";

export interface AwsPickerView {
  id:string; productId?:string; status:string; region?:string; accountSuffix?:string; eligible:boolean; verifiedAt?:string;
}
export interface AwsAccountChoice {
  id:string; label:string; region?:string; maskedId?:string; status:string; assigned:boolean; canSelect:boolean; reason?:string; verifiedAt?:string;
}
export interface AwsOwnershipModel {
  scope:"workspace"|"project"; environmentName?:string; canConnect:boolean; connectReason?:string;
  accounts:AwsAccountChoice[]; legacy?:{id?:string;provider:string;label:string;region?:string};
  upcoming:{id:string;title:string;mark:ProviderMarkKind|null}[];local:{id:string;label:string}[];infrastructure?:{id:string;title:string}[];
}
const validId=(x:string)=>/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(x);
const reg=(x?:string)=>x && /^[a-z]{2}(?:-[a-z0-9]+)+-[0-9]+$/.test(x) ? x : undefined;
const recorded=(x?:string)=>!!x && Number.isFinite(Date.parse(x)) && /^\d{4}-\d{2}-\d{2}T/.test(x);
type Env={id:string;projectId:string;name:string;connectionId?:string};
type ModelInput={scope:AwsOwnershipModel["scope"];workspaceId?:string;project?:{id:string;workspaceId:string};env?:Env;
  role?:WorkspaceRole|null;providers:readonly ProviderLike[];connections:readonly CloudConnection[];views?:readonly AwsPickerView[]};
export function awsOwnershipModel(input:ModelInput):AwsOwnershipModel {
  const {scope,workspaceId,providers,role}=input;
  const provider=providers.find(p=>p.id==="aws");
  const env=scope==="project" && workspaceId && input.project?.workspaceId===workspaceId && input.env?.projectId===input.project.id ? input.env : undefined;
  const admin=role==="admin", canConnect=!!workspaceId && admin && (provider?.availability==="available" || provider?.availability==="preview");
  const real=input.connections.filter(c=>!!workspaceId && c.workspaceId===workspaceId && validId(c.id));
  const tally=new Map<string,number>();
  for(const r of real) tally.set(r.id,(tally.get(r.id)??0)+1);
  const scoped=real.filter((r,i)=>real.findIndex(x=>x.id===r.id)===i);
  const views=input.views??[];
  const aws=scoped.filter(c=>c.provider==="aws").sort((a,b)=>a.id.localeCompare(b.id));
  const names=aws.map(c=>safeLabel(c.label,"AWS connection"));
  const accounts:AwsAccountChoice[]=aws.map((c,i)=>{
    const related=c.platformConnectionId ? views.filter(v=>v.id===c.platformConnectionId) : [];
    const v=related.length===1 && related[0]?.productId===c.id ? related[0] : undefined;
    const name=names[i], duplicates=names.filter(n=>n===name).length;
    const label=duplicates>1 ? name+" · "+(names.slice(0,i+1).filter(n=>n===name).length) : name;
    const maskedId=v?.accountSuffix && /^\d{4}$/.test(v.accountSuffix) ? "•••• "+v.accountSuffix : undefined;
    const assigned=env?.connectionId===c.id;
    const region=reg(c.region);
    const revoked=!!c.revokedAt || v?.status==="revoked";
    const proven=!revoked && c.status==="healthy" && tally.get(c.id)===1 && !!v?.eligible && v.productId===c.id && v.status==="verified" && recorded(v.verifiedAt)
      && !!maskedId && !!region && region===v.region;
    const status=revoked ? "Revoked" : c.status==="disconnected" ? "Disconnected" : c.status==="degraded" || v?.status==="failed" ? "Needs attention"
      : c.status==="connecting" || v?.status==="pending_verification" ? "Verification pending" : proven ? "Identity last verified" : "Verification not confirmed";
    const canSelect=!!env && admin && !assigned && provider?.availability==="available" && proven;
    const reason=!canSelect && !assigned && scope==="project" ? !env ? "Choose an environment first." : !admin ? "Only workspace admins can change the target."
      : provider?.availability!=="available" ? "AWS assignment is unavailable in this installation." : revoked ? "Connect the account again to create a new record." : "Review the connection before choosing it." : undefined;
    return {id:c.id,label,region,maskedId,status,assigned,canSelect,verifiedAt:proven ? v?.verifiedAt : undefined,...(reason?{reason}:{})};
  });
  const current=env?.connectionId ? scoped.find(c=>c.id===env.connectionId) : undefined;
  const legacy=current && current.provider!=="aws" ? {id:current.id,provider:providerTitle(current.provider,providers.find(p=>p.id===current.provider)),label:safeLabel(current.label,"Saved target"),region:reg(current.region)}
    : !current && env?.connectionId ? {provider:"Unknown provider",label:"Account record unavailable"} : undefined;
  const heldVendors=["gcp","azure","oci",...providers.map(p=>p.id).filter(id=>!["aws","zenith","kubernetes","localstack","sandbox"].includes(id))];
  const upcoming=[...new Set(heldVendors)].map(id=>({id,title:providerTitle(id,providers.find(p=>p.id===id)),mark:providerMarkFor(id)}));
  const local=scoped.filter(c=>c.provider==="localstack"||c.provider==="sandbox").map(c=>({id:c.id,label:safeLabel(c.label,"Local rehearsal")}));
  const infrastructure=providers.some(p=>p.id==="kubernetes") ? [{id:"kubernetes",title:"Kubernetes"}] : undefined;
  return {infrastructure,scope,environmentName:env ? safeLabel(env.name,"this environment") : undefined,canConnect,
    ...(!canConnect?{connectReason:!admin ? "Only a workspace admin can connect AWS." : "AWS account setup is unavailable here."}:{}),accounts,legacy,upcoming,local};
}
