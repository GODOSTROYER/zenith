/** Native ECR API only. No Docker login or registry token in a build. Explicit expiring per-role credentials, no ambient provider chain. */
import {ECRClient,BatchGetImageCommand,DescribeRepositoriesCommand,GetLifecyclePolicyCommand,BatchCheckLayerAvailabilityCommand,InitiateLayerUploadCommand,
 UploadLayerPartCommand,CompleteLayerUploadCommand,PutImageCommand} from "@aws-sdk/client-ecr";
import {GetCallerIdentityCommand,STSClient} from "@aws-sdk/client-sts";
import {bytesDigest} from "../../isolated-artifact/bytes";
import {OCI_MANIFEST} from "../../isolated-artifact/contracts";
import type {RegistryDestination,ArtifactRegistry} from "./types";
export interface BrokeredSession {roleArn:string;roleId:string;sessionName:string;accountId:string;region:string;
 accessKeyId:string;secretAccessKey:string;sessionToken:string;expiration:string}
export interface SessionPort {session(role:string):Promise<BrokeredSession>;}
const fail=():never=>{throw new Error("Private registry proof unavailable");};
const signal=()=>({abortSignal:AbortSignal.timeout(30000)});
export async function explicitAwsSession(role:string,account:string,region:string,issue:SessionPort,expectedRoleId:string) {
 const s=await issue.session(role), name=role.split("/").at(-1);
 if(!name||!/^arn:aws:iam::\d{12}:role\/zenith-beta\/[a-f0-9]{32}\/zm-[a-f0-9]{32}-(publisher|inspector|runtime)$/.test(role)||
   s.roleArn!==role||s.accountId!==account||s.region!==region||s.roleId!==expectedRoleId||!/^AROA[A-Z0-9]{16,21}$/.test(expectedRoleId)||
   !/^z-[a-f0-9]{20,50}$/.test(s.sessionName)||!/^ASIA[A-Z0-9]{16}$/.test(s.accessKeyId)||!s.sessionToken||!s.secretAccessKey||
   !Number.isFinite(Date.parse(s.expiration))||Date.parse(s.expiration)<=Date.now()+5000||Date.parse(s.expiration)>Date.now()+3600000)fail();
 const config={region,credentials:{accessKeyId:s.accessKeyId,secretAccessKey:s.secretAccessKey,sessionToken:s.sessionToken,expiration:new Date(s.expiration)},
   maxAttempts:1,ignoreConfiguredEndpointUrls:true,useFipsEndpoint:false,useDualstackEndpoint:false};
 // Set canonical endpoints explicitly. Never honor an ambient endpoint/proxy chosen by tenant source.
 const sts=new STSClient({...config,endpoint:"https://sts."+region+".amazonaws.com"});
 try{const who=await sts.send(new GetCallerIdentityCommand({}),signal());
 if(who.Account!==account||who.Arn!=="arn:aws:sts::"+account+":assumed-role/"+name+"/"+s.sessionName||who.UserId!==expectedRoleId+":"+s.sessionName)fail();
 }finally{sts.destroy();}
 return config;
}
export function nativeRegistry(issue:SessionPort,roleIds:{publisher:string;inspector:string}):ArtifactRegistry{
 const client=async(d:RegistryDestination,write:boolean)=>new ECRClient({...await explicitAwsSession(write?d.publisherRole:d.inspectorRole,d.accountId,d.region,issue,write?roleIds.publisher:roleIds.inspector),
 endpoint:"https://api.ecr."+d.region+".amazonaws.com"});
 return {
 async read(d){const c=await client(d,false);try{
  const a={registryId:d.accountId,repositoryName:d.repositoryName};
  const rr=await c.send(new DescribeRepositoriesCommand({registryId:d.accountId,repositoryNames:[d.repositoryName]}),signal()), r=rr.repositories?.[0];
  if(rr.repositories?.length!==1||r?.registryId!==d.accountId||r.repositoryArn!==d.repositoryArn||r.repositoryUri!==d.repositoryUri||
    r.repositoryName!==d.repositoryName||r.imageTagMutability!=="IMMUTABLE"||r.imageTagMutabilityExclusionFilters?.length||r.imageScanningConfiguration?.scanOnPush!==true)fail();
  try{await c.send(new GetLifecyclePolicyCommand(a),signal());return fail();}catch(err){if(!(err instanceof Error)||err.name!=="LifecyclePolicyNotFoundException")throw err;}
  const v=await c.send(new BatchGetImageCommand({...a,imageIds:[{imageTag:d.tag}],acceptedMediaTypes:[OCI_MANIFEST]}),signal());
  if(!v.images?.length&&v.failures?.length===1&&v.failures[0].failureCode==="ImageNotFound"&&v.failures[0].imageId?.imageTag===d.tag)return null;
  const i=v.images?.[0],imageDigest=i?.imageId?.imageDigest;
  if(v.images?.length!==1||v.failures?.length||!i||i.registryId!==d.accountId||i.repositoryName!==d.repositoryName||i.imageId?.imageTag!==d.tag||
    !imageDigest||i.imageManifestMediaType!==OCI_MANIFEST||!i.imageManifest||Buffer.byteLength(i.imageManifest)>512*1024||bytesDigest(i.imageManifest)!==imageDigest)return fail();
  return {accountId:d.accountId,repositoryName:d.repositoryName,imageDigest,manifest:i.imageManifest,tag:d.tag};
 }finally{c.destroy();}},
 async write(d,oci,recheck){await recheck();const c=await client(d,true);try{
  if(bytesDigest(oci.manifest)!==oci.imageDigest)fail();const a={registryId:d.accountId,repositoryName:d.repositoryName};
  for(const [hash,b] of oci.blobs){if(b.length>64*1024*1024||bytesDigest(b)!==hash)fail();
   await recheck();const present=await c.send(new BatchCheckLayerAvailabilityCommand({...a,layerDigests:[hash]}),signal());
   const layer=present.layers?.[0];if(present.failures?.length||present.layers?.length!==1||!layer||layer.layerDigest!==hash)fail();
   if(layer!.layerAvailability==="AVAILABLE"){if(layer!.layerSize!==undefined&&layer!.layerSize!==b.length)fail();continue;}
   if(layer!.layerAvailability!=="UNAVAILABLE")fail();
   await recheck();const start=await c.send(new InitiateLayerUploadCommand(a),signal());const uploadId=start.uploadId;
   if(!uploadId||!/^([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$/i.test(uploadId))fail();
   const part=Number(start.partSize);if(!Number.isSafeInteger(part)||part<5*1024*1024||part>20*1024*1024)fail();
   for(let p=0;p<b.length;p+=part){await recheck();const end=Math.min(p+part,b.length)-1;
    const up=await c.send(new UploadLayerPartCommand({...a,uploadId,partFirstByte:p,partLastByte:end,layerPartBlob:b.subarray(p,end+1)}),signal());
    if(up.registryId!==a.registryId||up.repositoryName!==a.repositoryName||up.uploadId!==uploadId||up.lastByteReceived!==end)fail();}
   await recheck();const finish=await c.send(new CompleteLayerUploadCommand({...a,uploadId,layerDigests:[hash]}),signal());
   if(finish.registryId!==a.registryId||finish.repositoryName!==a.repositoryName||finish.uploadId!==uploadId||finish.layerDigest!==hash)fail();
  }
  await recheck();const result=await c.send(new PutImageCommand({...a,imageTag:d.tag,imageDigest:oci.imageDigest,imageManifest:oci.manifest,imageManifestMediaType:OCI_MANIFEST}),signal());
  if(result.image?.registryId!==a.registryId||result.image.repositoryName!==a.repositoryName||result.image.imageId?.imageTag!==d.tag||result.image.imageId.imageDigest!==oci.imageDigest)fail();
 }finally{c.destroy();}},
 };
}
