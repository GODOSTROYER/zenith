/** The two STS identity observations must describe the *same* saved native row and mirror.
 * Hosted mode uses the original PostgreSQL tuple and current membership, rechecked after lock wait.
 * The single-writer demo can rehearse only on a genuine opened PGlite handle. No cloud session is
 * opened by this module. Reads, permissions and deployment success are separate outcomes. */
import type {ActionContext} from "@/lib/actions/core";
import {bridgeDeps} from "@/lib/bridge/deps";
import {currentProductRoleResolver} from "@/lib/capabilities/current-product-roles";
import {isAccountId,isExternalId,parseRoleArn} from "@/lib/credentials/aws/arn";
import {conflictingAwsRole} from "@/lib/credentials/aws/role-separation";
import type {ProviderConnection} from "@/lib/credentials/types";
import {digest} from "@/lib/controlplane/digest";
import {repos} from "@/lib/controlplane/db";
import {isOpenedPlatformDbHandle} from "@/lib/controlplane/db/open";
import {matchesAwsVerificationMirror} from "@/lib/controlplane/db/repos/aws-verification-mirror";
import {loadedProductRowVersion} from "@/lib/db/postgres-store";
import {db,isPostgres,q} from "@/lib/db/store";
import type {CloudConnection} from "@/lib/domain/types";
import {isSupportedAwsConnectionRegion} from "@/lib/aws-bootstrap-input";
import {anySupabaseVariableSet,isDemoMode,isSupabaseConfigured} from "@/lib/supabase/env";
import {isServerless} from "@/lib/serverless";

async function human(ctx:ActionContext){
  if(ctx.actor.type!=="user"||ctx.integration||!db().workspaces.some(w=>w.id===ctx.workspaceId))return false;
  const rows=db().members.filter(m=>m.workspaceId===ctx.workspaceId&&m.id===ctx.actor.id);
  if(rows.length!==1||!["admin","editor"].includes(rows[0].role))return false;
  try{
    const current=await currentProductRoleResolver().resolve({kind:"user",id:ctx.actor.id,name:ctx.actor.name},ctx.workspaceId);
    return current.role==="admin"||current.role==="editor";
  }catch{return false;}
}
function nativeTuple(p:CloudConnection,n:Readonly<ProviderConnection>){
  const c=n.config;
  if(p.provider!=="aws"||p.revokedAt||n.workspaceId!==p.workspaceId||n.id!==p.platformConnectionId||
    n.legacyConnectionId!==p.id||n.status==="revoked"||n.revokedAt||
    c.provider!=="aws"||(c.mode!=="aws_assume_role"&&c.mode!=="oidc_web_identity")||c.endpoint!==undefined||
    c.region!==p.region||!isSupportedAwsConnectionRegion(c.region)||!isAccountId(c.accountId)||!c.observeRoleArn||
    (c.mode==="aws_assume_role"&&!isExternalId(c.externalId))||conflictingAwsRole(c))return false;
  return [c.observeRoleArn,...(c.deployRoleArn?[c.deployRoleArn]:[]),
    ...(c.codeBuildRoleArn!==undefined?[c.codeBuildRoleArn]:[]),...(c.secretWriterRoleArn!==undefined?[c.secretWriterRoleArn]:[])].every(arn=>{
      const r=parseRoleArn(arn);return !!r&&r.partition==="aws"&&r.accountId===c.accountId;
    });
}
export async function captureCustomerAwsVerification(ctx:ActionContext,p:CloudConnection){
  if(!p.platformConnectionId||p.workspaceId!==ctx.workspaceId||!await human(ctx))return;
  const duplicates=()=>db().connections.filter(c=>c.workspaceId===ctx.workspaceId&&c.platformConnectionId===p.platformConnectionId).length;
  if(q.connection(p.id)!==p||duplicates()!==1)return;
  const productBefore=digest(p),id=p.platformConnectionId,sql=await bridgeDeps().connectionSql();
  const rehearsal=!isPostgres()&&!isServerless()&&process.env.NODE_ENV!=="production"&&isDemoMode()&&!isSupabaseConfigured()&&!anySupabaseVariableSet()&&isOpenedPlatformDbHandle(sql,"pglite");
  // A native connection read alone cannot establish the product selection visible to this actor.
  const version=isPostgres()?loadedProductRowVersion("connections",p.id,ctx.workspaceId):undefined;
  const mirror=version!==undefined?{id:p.id,region:p.region,version}:undefined;
  if(!rehearsal&&!mirror)return;
  const captured=rehearsal?null:await repos.connections.captureVerification(sql,ctx.workspaceId,id,ctx.actor.id,mirror);
  const current=()=>repos.connections.get(sql,ctx.workspaceId,id);
  const original=captured?.connection??(rehearsal?await current():null);
  if(!original||!nativeTuple(p,original))return;
  const originalDigest=digest(original);
  const sameProduct=async()=>await human(ctx)&&q.connection(p.id)===p&&digest(p)===productBefore&&duplicates()===1&&
    (rehearsal||!!mirror&&await matchesAwsVerificationMirror(sql,ctx.workspaceId,id,mirror));
  const resolve=async(requested:string):Promise<ProviderConnection|null>=>{
    if(requested!==id||!await sameProduct())return null;
    const fresh=await current();
    return fresh&&digest(fresh)===originalDigest&&nativeTuple(p,fresh)?fresh:null;
  };
  if(!await resolve(id))return;
  let consumed=false;
  return {
    resolve,
    wantsDeploy: original.config.provider==="aws"&&!!original.config.deployRoleArn,
    async record(result:{ok:boolean;detail:string}){
      if(consumed||!await resolve(id))return null;
      consumed=true;
      if(captured)return repos.connections.recordCapturedVerification(sql,captured,result);
      if(!rehearsal)return null;
      // This local rehearsal cannot be selected by a hosted, serverless, private-beta or authenticated install.
      return sql.tx(async tx=>{
        await tx.query("select id from platform.provider_connections where workspace_id=$1 and id=$2 for update",[ctx.workspaceId,id]);
        const locked=await repos.connections.get(tx,ctx.workspaceId,id);
        if(!locked||digest(locked)!==originalDigest||!nativeTuple(p,locked)||!await sameProduct())return null;
        return repos.connections.recordVerification(tx,{workspaceId:ctx.workspaceId,id,...result});
      });
    },
    async stillRecorded(record:ProviderConnection){
      const fresh=await current();
      return !!fresh && digest(fresh)===digest(record)&&nativeTuple(p,fresh)&&await sameProduct();
    }
  };
}
