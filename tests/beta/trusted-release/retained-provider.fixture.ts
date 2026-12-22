/** Read-only synthetic adapter for PG/Temporal integration. Every resource comes from that test's
 * previously published artifact/registered task at the external boundary, never from the candidate under test. */
import type {RetainedObserver} from "@/lib/beta/trusted-release/recovery";
type Archive={account:string;repo:string;images:ReadonlyMap<string,string>;definitions:ReadonlyMap<string,Record<string,unknown>>;revokedLayers:ReadonlySet<string>;secretVersions?:ReadonlyMap<string,ReadonlySet<string>>};
export function archivedRollbackObserver(store:Archive):RetainedObserver{
 return async role=>{
 if(role.accountId!==store.account)return null;const fail=()=>{throw Error("Archive reading outside modeled provider state");};
 const handle={send:async(c:{constructor:{name:string};input:Record<string,unknown>})=>{const cmd=c.constructor.name,i=c.input;
 if(cmd==="BatchGetImageCommand"){if(i.registryId!==store.account||i.repositoryName!==store.repo||!Array.isArray(i.imageIds)||i.imageIds.length!==1)return fail();const d=i.imageIds[0]?.imageDigest,body=typeof d==="string"?store.images.get(d):undefined;
 return body?{images:[{registryId:store.account,repositoryName:store.repo,imageId:{imageDigest:d},imageManifest:body}]}:{failures:[{failureCode:"ImageNotFound"}]};}
 if(cmd==="BatchCheckLayerAvailabilityCommand"){if(i.registryId!==store.account||i.repositoryName!==store.repo||!Array.isArray(i.layerDigests))return fail();
 const present=new Set<string>();for(const m of store.images.values()){const j=JSON.parse(m) as {layers?:{digest?:string}[]};for(const l of j.layers??[])if(l.digest)present.add(l.digest);}
 return {layers:i.layerDigests.map((d:unknown)=>({layerDigest:d,layerAvailability:typeof d==="string"&&present.has(d)&&!store.revokedLayers.has(d)?"AVAILABLE":"UNAVAILABLE"}))};}
 if(cmd==="DescribeTaskDefinitionCommand"){if(typeof i.taskDefinition!=="string"||!i.taskDefinition.startsWith("arn:aws:ecs:"+role.region+":"+store.account+":task-definition/"))return fail();const stored=store.definitions.get(i.taskDefinition);if(!stored)return fail();return Object.hasOwn(stored,"taskDefinition")?structuredClone(stored):{taskDefinition:structuredClone(stored)};}
 if(cmd==="DescribeSecretCommand"){if(typeof i.SecretId!=="string"||!i.SecretId.startsWith("arn:aws:secretsmanager:"+role.region+":"+store.account+":secret:"))return fail();const versions=store.secretVersions?.get(i.SecretId);if(!versions)return fail();return {ARN:i.SecretId,VersionIdsToStages:Object.fromEntries([...versions].map(v=>[v,["AWSPREVIOUS"]]))};}
 return fail();}};
 return {ecs:handle,ecr:handle,secrets:handle,close(){}} as unknown as NonNullable<Awaited<ReturnType<RetainedObserver>>>;
 };
}
