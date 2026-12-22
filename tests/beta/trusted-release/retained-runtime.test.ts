import {describe,it,expect} from "vitest";
import {sha256Hex} from "@/lib/controlplane/digest";
import {readRetainedRuntime,type RetainedInputs} from "@/lib/beta/trusted-release/recovery";
import {binding} from "./fixtures";
type Reader=Parameters<typeof readRetainedRuntime>[1];
type Response=Record<string,unknown>;
const digest=(s:string)=>"sha256:"+sha256Hex(s);
function fixture(mode:RetainedInputs["target"]["mode"],change?:(c:string,r:Response)=>Response){
 const t=binding(mode).target,layer=digest("isolated fixture layer"),manifest=JSON.stringify({schemaVersion:2,mediaType:"application/vnd.oci.image.manifest.v1+json",config:{digest:digest("config")},layers:[{digest:layer}]}),image=digest(manifest);
 const secret="arn:aws:secretsmanager:"+t.region+":"+t.accountId+":secret:fixture-approved-XV126A",version="f".repeat(40);
 const input={target:{...t,imageDigest:image},variables:[{key:"MODE",value:"beta"}],secrets:[{key:"DATABASE_URL",targetArn:secret,targetVersion:version}],manifestDigest:"3".repeat(64),configDigest:"4".repeat(64),secretSetDigest:"5".repeat(64),revisionId:"retained-revision"};
 const ref=t.repositoryUri+"@"+image,body={BatchGetImageCommand:{images:[{registryId:t.accountId,repositoryName:t.repositoryUri.split(".amazonaws.com/")[1],imageId:{imageDigest:image},imageManifest:manifest}]},BatchCheckLayerAvailabilityCommand:{layers:[{layerDigest:layer,layerAvailability:"AVAILABLE"}]},DescribeTaskDefinitionCommand:{taskDefinition:{taskDefinitionArn:t.taskDefinitionArn,status:"ACTIVE",networkMode:"awsvpc",requiresCompatibilities:["FARGATE"],containerDefinitions:[{name:t.containerName,image:ref,environment:[{name:"MODE",value:"beta"}],secrets:[{name:"DATABASE_URL",valueFrom:secret+":::"+version}],portMappings:[{containerPort:t.port}]}]}},DescribeSecretCommand:{ARN:secret,VersionIdsToStages:{[version]:["AWSPREVIOUS"]}}};
 const calls:string[]=[];const fake={send:async(cmd:{constructor:{name:string}})=>{const name=cmd.constructor.name;calls.push(name);const val=structuredClone(body[name as keyof typeof body]);if(!val)throw Error("Unapproved AWS read");return change?.(name,val)??val;}};
 return {input,reader:{ecs:fake,ecr:fake,secrets:fake} as unknown as Reader,calls};
}
describe("authoritative retained image, container settings and pinned secret metadata",()=>{
 it.each(["customer-owned","zenith-managed"] as const)("requires every provider component for %s",async mode=>{const f=fixture(mode);expect(await readRetainedRuntime(f.input,f.reader)).toBe(true);expect(f.calls.sort()).toEqual(["BatchCheckLayerAvailabilityCommand","BatchGetImageCommand","DescribeSecretCommand","DescribeTaskDefinitionCommand"]);});
 it.each(["registry","replacement-manifest","layer","inactive-task","mismatched-config","new-secret-version","scheduled-for-deletion"])("refuses %s without reading any secret value",async which=>{
 const f=fixture("customer-owned",(name,r)=>{const obj=r as {images?:{registryId?:string;imageManifest?:string}[];layers?:unknown[];taskDefinition?:{status:string;containerDefinitions:{environment:unknown[]}[]}};
 if(name==="BatchGetImageCommand"&&which==="registry")obj.images![0].registryId="000000000001";
 if(name==="BatchGetImageCommand"&&which==="replacement-manifest")obj.images![0].imageManifest="{}";
 if(name==="BatchCheckLayerAvailabilityCommand"&&which==="layer")obj.layers=[];
 if(name==="DescribeTaskDefinitionCommand"&&which==="inactive-task")obj.taskDefinition!.status="INACTIVE";
 if(name==="DescribeTaskDefinitionCommand"&&which==="mismatched-config")obj.taskDefinition!.containerDefinitions[0].environment=[];
 if(name==="DescribeSecretCommand"&&which==="new-secret-version")r.VersionIdsToStages={changed:["AWSCURRENT"]};
 if(name==="DescribeSecretCommand"&&which==="scheduled-for-deletion")r.DeletedDate=new Date();
 return r;});
 expect(await readRetainedRuntime(f.input,f.reader)).toBe(false);expect(f.calls).not.toContain("GetSecretValueCommand");});
});
