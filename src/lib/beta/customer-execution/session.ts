/** Customer AWS session scope. One finite workload OIDC exchange; external-id setups additionally use a
 * separately qualified control-plane OIDC role, never EC2 metadata or the ambient credential chain. */
import {STSClient,AssumeRoleWithWebIdentityCommand,AssumeRoleCommand,GetCallerIdentityCommand,type AssumeRoleWithWebIdentityCommandOutput} from '@aws-sdk/client-sts';
import {ECRClient,BatchGetImageCommand,DescribeRepositoriesCommand} from '@aws-sdk/client-ecr';
import {ECSClient,DescribeServicesCommand,UpdateServiceCommand} from '@aws-sdk/client-ecs';
import {mintWorkloadToken,AWS_STS_AUDIENCE} from '@/lib/credentials/oidc/issuer';
import {sessionTagRecord} from '@/lib/credentials/aws/tags';
import {isExternalId} from '@/lib/credentials/aws/arn';
import {digest} from '@/lib/controlplane/digest';
import type {StageClaim} from '../execution-protocol/contracts';
import {OCI_MANIFEST} from '../isolated-artifact/contracts';
import {customerTaskArn,customerJobId} from './evidence';
import type {CustomerExecutionPolicy as Policy} from './policy';
import type {Kind,NativeWire,OpenNative,Query} from './native';
const deny=():never=>{throw Error('Customer credential scope unavailable');};
export function purposePolicy(p:Policy,kind:Kind,arn:string|null){
 // ECS DescribeTaskDefinition does not support AWS resource-level authorization. NEVER fall back
 // to Resource '*'. The pinned independent observation path checks exact scoped revision instead.
 if(!['registry-read','service-read','rollout'].includes(kind))return null;
 const rw=kind==='rollout';if(rw&&(!arn||!customerTaskArn(p,arn)))return null;
 const action=kind==='registry-read'?['ecr:DescribeRepositories','ecr:BatchGetImage']:kind==='service-read'?['ecs:DescribeServices','ecs:ListTagsForResource']:['ecs:UpdateService'];
 const res=kind==='registry-read'?p.repositoryArn:p.serviceArn;
 return {Version:'2012-10-17',Statement:[{Effect:'Allow',Action:action,Resource:res,Condition:{StringEquals:{'aws:RequestedRegion':p.region},...(rw?{ArnEquals:{'ecs:cluster':p.clusterArn,'ecs:task-definition':arn}}:{})}}]};
}
type Cred={accessKeyId:string;secretAccessKey:string;sessionToken:string;expiration:Date};
type Role=Policy['observe'];
export function exactCaller(role:Role,name:string,account:string,v:{Account?:string;UserId?:string;Arn?:string}){
 return v.Account===account&&v.UserId===role.roleId+':'+name&&v.Arn==='arn:aws:sts::'+account+':assumed-role/'+role.arn.slice(role.arn.lastIndexOf('/')+1)+'/'+name;
}
function issued(r:AssumeRoleWithWebIdentityCommandOutput,role:Role,name:string,account:string):Cred{
 const v=r.Credentials,a=r.AssumedRoleUser;
 if(!v?.AccessKeyId||!/^ASIA[A-Z0-9]{16}$/.test(v.AccessKeyId)||!v.SecretAccessKey||!v.SessionToken||!v.Expiration||v.Expiration.getTime()<=Date.now()+1000||v.Expiration.getTime()>Date.now()+17*60000||
 !exactCaller(role,name,account,{Account:account,Arn:a?.Arn,UserId:a?.AssumedRoleId}))return deny();
 return {accessKeyId:v.AccessKeyId,secretAccessKey:v.SecretAccessKey,sessionToken:v.SessionToken,expiration:v.Expiration};
}
const timeout=()=>({abortSignal:AbortSignal.timeout(10_000)});
export interface NativeAuthorization{authorize(write:boolean):Promise<{id:string;expiresAt:number}>;current(id:string,write:boolean):Promise<boolean>;external():Promise<string|null>;retainedTag?():Promise<string|null>;}
/** A rollback's immediate predecessor might be another restoration. Never manufacture its
 * registry tag; use only the independently validated original publication under the current claim. */
export async function customerRegistryCommandAllowed(c:StageClaim,p:Policy,q:BatchGetImageCommand,readOriginal?:()=>Promise<string|null>){
 const i=q.input,tag=i.imageIds?.[0]?.imageTag;
 if(i.registryId!==p.accountId||i.repositoryName!==p.repositoryName||i.imageIds?.length!==1||i.imageIds[0].imageDigest!==undefined||!tag||!/^z-[a-f0-9]{64}$/.test(tag)||
  i.acceptedMediaTypes?.length!==1||i.acceptedMediaTypes[0]!==OCI_MANIFEST)return false;
 const expected=c.rollback?await readOriginal?.():'z-'+customerJobId(c,p);
 return expected===tag;
}
export function makeScopedNative(c:StageClaim,p:Policy,auth:NativeAuthorization):OpenNative{
 return async(kind,arn,withClient)=>{
  const inline=purposePolicy(p,kind,arn);if(!inline)return deny();
  const write=kind==='rollout',role=write?p.deploy:p.observe,g=await auth.authorize(write);
  const okay=async()=>Date.now()<Math.min(g.expiresAt,Date.parse(p.validUntil),Date.parse(c.validUntil))&&await auth.current(g.id,write);
  if(!await okay())return deny();
  const name='z-'+digest([c.operationId,c.stage,c.claimId,g.id]).slice(0,32),capability=write?'deployment.deploy':'infrastructure.observe',base={region:p.region,maxAttempts:1,ignoreConfiguredEndpointUrls:true,useFipsEndpoint:false,useDualstackEndpoint:false};
  const endpoint='https://sts.'+p.region+'.amazonaws.com';
  const token=await mintWorkloadToken({workspaceId:c.workspaceId,connectionId:p.connectionId,operationId:c.operationId,capability,audience:AWS_STS_AUDIENCE,ttlSec:Math.min(60,Math.floor((g.expiresAt-Date.now())/1000)),sessionTags:sessionTagRecord({workspaceId:c.workspaceId,operationId:c.operationId,capability})});
  // The web identity operation is unsigned. Forbid the SDK from sourcing credentials from the host if that ever changes.
  const sts=new STSClient({...base,endpoint,credentials:async()=>deny()});
  let creds:Cred;
  try{
   if(!await okay())return deny();if(p.mode==='oidc_web_identity'){
    creds=issued(await sts.send(new AssumeRoleWithWebIdentityCommand({RoleArn:role.arn,RoleSessionName:name,WebIdentityToken:token,DurationSeconds:900,Policy:JSON.stringify(inline)}),timeout()),role,name,p.accountId);
   }else{
    const controller=p.control,ext=await auth.external();if(!controller||!ext||!isExternalId(ext)||!await okay())return deny();
    const ca=controller.arn.split(':')[4];if(ca===p.accountId)return deny();
    const control=issued(await sts.send(new AssumeRoleWithWebIdentityCommand({RoleArn:controller.arn,RoleSessionName:name,WebIdentityToken:token,DurationSeconds:900,
     Policy:JSON.stringify({Version:'2012-10-17',Statement:[{Effect:'Allow',Action:'sts:AssumeRole',Resource:role.arn,Condition:{StringEquals:{'sts:ExternalId':ext}}}]})}),timeout()),controller,name,ca);
    const cs=new STSClient({...base,endpoint,credentials:control});try{
     const id=await cs.send(new GetCallerIdentityCommand({}),timeout());if(!exactCaller(controller,name,ca,id)||!await okay())return deny();
     creds=issued(await cs.send(new AssumeRoleCommand({RoleArn:role.arn,RoleSessionName:name,ExternalId:ext,DurationSeconds:900,Policy:JSON.stringify(inline)}),timeout()),role,name,p.accountId);
    }finally{cs.destroy();}
   }
  }finally{sts.destroy();}
  const config={...base,credentials:creds},identity=new STSClient({...config,endpoint});
  try{if(!await okay()||!exactCaller(role,name,p.accountId,await identity.send(new GetCallerIdentityCommand({}),timeout())))return deny();}finally{identity.destroy();}
  const ecs=new ECSClient({...config,endpoint:'https://ecs.'+p.region+'.amazonaws.com'}),ecr=new ECRClient({...config,endpoint:'https://api.ecr.'+p.region+'.amazonaws.com'});
  let closed=false;
  try{
   const send=async(q:Query)=>{if(closed||creds.expiration.getTime()<=Date.now()||!await okay())return deny();
    if(kind==='registry-read'&&q instanceof DescribeRepositoriesCommand&&q.input.registryId===p.accountId&&q.input.repositoryNames?.length===1&&q.input.repositoryNames[0]===p.repositoryName)return ecr.send(q,timeout());
    if(kind==='registry-read'&&q instanceof BatchGetImageCommand&&await customerRegistryCommandAllowed(c,p,q,auth.retainedTag)&&await okay())return ecr.send(q,timeout());
    if(kind==='service-read'&&q instanceof DescribeServicesCommand&&q.input.cluster===p.clusterArn&&q.input.services?.length===1&&q.input.services[0]===p.serviceArn)return ecs.send(q,timeout());
    if(kind==='rollout'&&q instanceof UpdateServiceCommand&&Object.keys(q.input).length===3&&q.input.cluster===p.clusterArn&&q.input.service===p.serviceArn&&q.input.taskDefinition===arn)return ecs.send(q,timeout());
    return deny();};
   return await withClient(send as NativeWire);
  }finally{closed=true;ecs.destroy();ecr.destroy();}
 };
}
