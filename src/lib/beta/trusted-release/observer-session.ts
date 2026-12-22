import {access,open} from "node:fs/promises";
import {STSClient,AssumeRoleWithWebIdentityCommand,GetCallerIdentityCommand} from "@aws-sdk/client-sts";
import type {AwsCredentialIdentityProvider} from "@smithy/types";
const tokenPath="/run/secrets/zenith/observation-web-identity";
type Role={roleArn:string;roleId:string;accountId:string;region:string};
type Service="sts"|"ecs"|"elasticloadbalancing"|"s3"|"logs"|"api.ecr"|"secretsmanager";
export function observerEndpoint(region:string,service:Service){
 if(!/^(?:us|ca|ap|eu|sa|me|af|il|mx)-[a-z]{3,15}-[1-9]$/.test(region))throw Error("Unsupported observation region");
 if(!["sts","ecs","elasticloadbalancing","s3","logs","api.ecr","secretsmanager"].includes(service))throw Error("Invalid observation service");
 return {region,endpoint:"https://"+service+"."+region+".amazonaws.com",ignoreConfiguredEndpointUrls:true,useFipsEndpoint:false,useDualstackEndpoint:false};
}
function roleSession(r:Role,name:string){
 const arn=/^arn:aws:iam::([0-9]{12}):role\/((?:[\w+=,.@-]+\/)*[\w+=,.@-]{1,64})$/.exec(r.roleArn);
 if(!arn||arn[1]!==r.accountId||arn[2].length>512||arn[2].split("/").some(x=>x==="."||x==="..")||!/^AROA[A-Z0-9]{12,31}$/.test(r.roleId)||!/^zenith-[a-z0-9-]{3,55}$/.test(name))return null;
 return {arn:"arn:aws:sts::"+r.accountId+":assumed-role/"+arn[2].split("/").at(-1)+"/"+name,id:r.roleId+":"+name};
}
export function exactObserverSession(r:Role,name:string,i:{Account?:string;Arn?:string;UserId?:string}){const s=roleSession(r,name);return !!s&&i.Account===r.accountId&&i.Arn===s.arn&&i.UserId===s.id;}
export async function observerInstalled(){if(process.env.ZENITH_EXECUTION_OBSERVER_BROKER!=="oidc-v1")return false;try{await access(tokenPath);return true;}catch{return false;}}
export async function openObserverSession(r:Role,sessionName:string):Promise<AwsCredentialIdentityProvider|null>{
 const expected=roleSession(r,sessionName);if(!expected||!await observerInstalled())return null;
 const base=observerEndpoint(r.region,"sts"),fh=await open(tokenPath,"r");let token:string;try{const info=await fh.stat();if(!info.isFile()||info.size<32||info.size>32768)return null;
 token=(await fh.readFile({encoding:"utf8"})).trim();if(!/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token))return null;}finally{await fh.close();}
 const client=new STSClient({...base,maxAttempts:1,credentials:async()=>{throw Error("Unsigned federation only");}});
 try{const response=await client.send(new AssumeRoleWithWebIdentityCommand({RoleArn:r.roleArn,RoleSessionName:sessionName,WebIdentityToken:token,DurationSeconds:900}),{abortSignal:AbortSignal.timeout(8000)});
 if(response.AssumedRoleUser?.Arn!==expected.arn||response.AssumedRoleUser.AssumedRoleId!==expected.id)return null;
 const c=response.Credentials;if(!c?.AccessKeyId||!c.SecretAccessKey||!c.SessionToken||!c.Expiration||c.Expiration.getTime()<=Date.now()+5000)return null;
 const credentials=async()=>({accessKeyId:c.AccessKeyId!,secretAccessKey:c.SecretAccessKey!,sessionToken:c.SessionToken!,expiration:c.Expiration});
 const attestor=new STSClient({...base,maxAttempts:1,credentials});
 try{const me=await attestor.send(new GetCallerIdentityCommand({}),{abortSignal:AbortSignal.timeout(8000)});return exactObserverSession(r,sessionName,me)?credentials:null;}finally{attestor.destroy();}
 }finally{client.destroy();}
}
