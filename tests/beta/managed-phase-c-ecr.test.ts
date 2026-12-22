import {describe,it,expect,afterEach} from "vitest";
import {mockClient} from "aws-sdk-client-mock";
import {ECRClient,BatchGetImageCommand,BatchCheckLayerAvailabilityCommand,DescribeRepositoriesCommand,GetLifecyclePolicyCommand,InitiateLayerUploadCommand,
 UploadLayerPartCommand,CompleteLayerUploadCommand,PutImageCommand} from "@aws-sdk/client-ecr";
import {STSClient,GetCallerIdentityCommand} from "@aws-sdk/client-sts";
import {nativeRegistry,type BrokeredSession} from "@/lib/beta/managed-aws/execution/ecr";
import {validateSealedOci} from "@/lib/beta/isolated-artifact/layout";
import {OCI_MANIFEST} from "@/lib/beta/isolated-artifact/contracts";
import {isolatedFixtureImage} from "./managed-phase-c.fixture";
const sts=mockClient(STSClient),ecr=mockClient(ECRClient);
afterEach(()=>{sts.reset();ecr.reset();});
function testSdk(){
 const account="222222222222",tenant="a".repeat(32),region="ap-south-1",repositoryName="zenith-beta/"+tenant+"/web",repo=account+".dkr.ecr."+region+".amazonaws.com/"+repositoryName;
 const base="arn:aws:iam::"+account+":role/zenith-beta/"+tenant+"/zm-"+tenant+"-",pd="AROA"+"P".repeat(17),rd="AROA"+"R".repeat(17),fixture=isolatedFixtureImage(),
 d={accountId:account,region,repositoryName,repositoryUri:repo,repositoryArn:"arn:aws:ecr:"+region+":"+account+":repository/"+repositoryName,tag:"z-"+"1".repeat(64),publisherRole:base+"publisher",inspectorRole:base+"inspector"};
 const roles:string[]=[];let active="",badAccount=false,present=false;
 const sessionName="z-"+"c".repeat(30);const issue={async session(role:string):Promise<BrokeredSession>{roles.push(role);active=role.split("/").at(-1)!;return {roleArn:role,sessionName,region,accountId:account,
 roleId:role===d.inspectorRole?rd:pd,accessKeyId:"ASIA"+"X".repeat(16),secretAccessKey:"synthetic-not-real",sessionToken:"synthetic-not-real",expiration:new Date(Date.now()+900000).toISOString()};}};
 const registry=nativeRegistry(issue,{publisher:pd,inspector:rd}),common={registryId:account,repositoryName};
 sts.on(GetCallerIdentityCommand).callsFake(()=>({Account:badAccount?"333333333333":account,Arn:"arn:aws:sts::"+account+":assumed-role/"+active+"/"+sessionName,UserId:(active.endsWith("-inspector")?rd:pd)+":"+sessionName}));
 ecr.on(DescribeRepositoriesCommand).resolves({repositories:[{...common,repositoryArn:d.repositoryArn,repositoryUri:d.repositoryUri,imageTagMutability:"IMMUTABLE",imageScanningConfiguration:{scanOnPush:true}}]});
 ecr.on(GetLifecyclePolicyCommand).rejects(Object.assign(new Error("fixture only"),{name:"LifecyclePolicyNotFoundException"}));
 ecr.on(BatchGetImageCommand).callsFake(()=>present?{images:[{...common,imageId:{imageDigest:fixture.imageDigest,imageTag:d.tag},imageManifest:fixture.manifest,imageManifestMediaType:OCI_MANIFEST}]}:{images:[],failures:[{imageId:{imageTag:d.tag},failureCode:"ImageNotFound"}]});
 ecr.on(BatchCheckLayerAvailabilityCommand).callsFake(x=>({layers:[{layerDigest:x.layerDigests[0],layerAvailability:"UNAVAILABLE"}]}));
 ecr.on(InitiateLayerUploadCommand).resolves({uploadId:"00000000-0000-4000-8000-000000000001",partSize:10485760});
 ecr.on(UploadLayerPartCommand).callsFake(x=>({...common,uploadId:x.uploadId,lastByteReceived:x.partLastByte}));
 ecr.on(CompleteLayerUploadCommand).callsFake(x=>({...common,uploadId:x.uploadId,layerDigest:x.layerDigests[0]}));
 ecr.on(PutImageCommand).callsFake(x=>{present=true;return {image:{...common,imageId:{imageDigest:x.imageDigest,imageTag:x.imageTag}}};});
 return {registry,d,fixture,roles,wrong:()=>{badAccount=true;}};
}
describe("native AWS SDK command composition (intercepted transport, no AWS I/O)",()=>{
 it("publishes only approved OCI bytes to an exact immutable repository, with distinct role identity then digest readback",async()=>{
   const f=testSdk();expect(await f.registry.read(f.d)).toBeNull();
   const l=await validateSealedOci((async function*(){yield f.fixture.bytes;})(),{byteLength:f.fixture.bytes.length,layoutDigest:f.fixture.layoutDigest});
   let checks=0;await f.registry.write(f.d,l,async()=>{checks++;});expect(checks).toBeGreaterThan(5);
   expect(await f.registry.read(f.d)).toMatchObject({imageDigest:l.imageDigest,manifest:l.manifest,tag:f.d.tag});
   expect(f.roles).toEqual([f.d.inspectorRole,f.d.publisherRole,f.d.inspectorRole]);expect(ecr.commandCalls(PutImageCommand)).toHaveLength(1);
   for(const call of ecr.calls()){expect((call.args[0].input as {registryId?:string}).registryId).toBe(f.d.accountId);}
 });
 it("wrong read principal fails before any ECR call; an ambiguous missing-image response is never 'absent'",async()=>{
   const f=testSdk();f.wrong();await expect(f.registry.read(f.d)).rejects.toThrow();expect(ecr.calls()).toHaveLength(0);
   const g=testSdk();ecr.on(BatchGetImageCommand).resolves({images:[],failures:[]});await expect(g.registry.read(g.d)).rejects.toThrow();
 });
 it("a revoked stage during upload never publishes a manifest",async()=>{
   const f=testSdk(),l=await validateSealedOci((async function*(){yield f.fixture.bytes;})(),{byteLength:f.fixture.bytes.length,layoutDigest:f.fixture.layoutDigest});let count=0;
   await expect(f.registry.write(f.d,l,async()=>{if(++count===4)throw Error("withdrawn");})).rejects.toThrow();expect(ecr.commandCalls(PutImageCommand)).toHaveLength(0);
 });
});
