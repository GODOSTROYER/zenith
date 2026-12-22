import {describe,it,expect,vi} from "vitest";
import {gzipSync} from "node:zlib";
import {mockClient} from "aws-sdk-client-mock";
import {STSClient,GetCallerIdentityCommand} from "@aws-sdk/client-sts";
import {ECSClient,DescribeServicesCommand,RegisterTaskDefinitionCommand,CreateServiceCommand,UpdateServiceCommand} from "@aws-sdk/client-ecs";
import {nativeRuntime} from "@/lib/beta/managed-aws/execution/ecs";
import {digest} from "@/lib/controlplane/digest";
import type {StageClaim} from "@/lib/beta/execution-protocol/contracts";
import type {StagedGithubSourceWitness} from "@/lib/sources/github/release-source-witness";
import {intakeTargetDigest,witnessOf,type StoredAssignment} from "@/lib/beta/managed-aws/authority";
import {advanceManagedBuild} from "@/lib/beta/managed-aws/execution/pipeline";
import {advanceManagedRuntime,runtimePlan,retainedRuntimePlan,type RuntimeCustody,type RuntimeTransport} from "@/lib/beta/managed-aws/execution/runtime";
import {buildSpec} from "@/lib/beta/managed-aws/execution/source";
import {approvedRelays,expectedRelayProof,verifyRelayProof,supabaseAuthContract,type ApprovedRelay} from "@/lib/beta/managed-aws/execution/egress";
import {refDigest} from "@/lib/beta/managed-aws/execution/types";
import {validateSealedOci,bytesDigest} from "@/lib/beta/isolated-artifact/layout";
import {OCI_CONFIG,OCI_GZIP,OCI_INDEX,OCI_MANIFEST} from "@/lib/beta/isolated-artifact/contracts";
import {isolatedFixtureImage,managedPhaseCEnrollment,managedPhaseCTransport,fixtureTar,tsign} from "./managed-phase-c.fixture";
const later=(n:number)=>new Date(Date.now()+n).toISOString();
function fixture(){
 const scope={workspaceId:"w1",projectId:"p1",environmentId:"e1"},a:StoredAssignment={scope,operator:{profileVersion:2,controlPlaneAccountId:"111111111111",
 managedWorkloadAccountId:"222222222222",managedTargetId:"fixture",builderPool:"fc-fixture",builderImage:"sha256:"+"a".repeat(64),
 region:"ap-south-1",mirrorHost:"mirror.example.invalid",mirrorIpv4:"10.0.0.3"},network:{vpcId:"vpc-"+"a".repeat(17),subnetA:"subnet-"+"a".repeat(17),
 subnetB:"subnet-"+"b".repeat(17),appSg:"sg-"+"a".repeat(17),ingressSg:"sg-"+"b".repeat(17),endpointSg:"sg-"+"c".repeat(17),s3PrefixList:"pl-12345678",targetGroupId:"1".repeat(16)},
 bindingVersion:1,checkedAt:later(-1000),validUntil:later(3600000)};
 const w:StagedGithubSourceWitness={format:"zenith.staged-github-source.v1",workspaceId:scope.workspaceId,projectId:scope.projectId,serviceId:"web",repository:"owner/web",commitSha:"a".repeat(40),
 dockerfile:"Dockerfile",contextDir:"",contextDigest:digest("selected context"),bindingId:"grant",bindingVersion:6,sourceVersion:2,repositoryId:120,branch:"stable",root:"",appId:"7",installationId:33};
 const enrollment=managedPhaseCEnrollment(a), policy={targetDigest:intakeTargetDigest(witnessOf(a)),digest:digest(enrollment.q),validUntil:later(2700000)};
 const c:StageClaim={...scope,operationId:"execution-1",deploymentId:"release1",revisionId:"rev1",claimId:"00000000-0000-4000-8000-000000000001",generation:1,operationFence:4,
 mode:"zenith-managed",stage:"build",previousRevisionId:null,artifactDigest:null,validUntil:later(1500000),sourceDigest:digest(w),targetDigest:policy.targetDigest,
 configDigest:digest("config"),secretSetDigest:digest("secrets"),requirementsDigest:digest("req"),policyDigest:digest("op"),providerPolicyDigest:policy.digest,reviewDigest:digest("review")};
 const f=managedPhaseCTransport(w,{...enrollment,a,policy},c,Buffer.from("fixture committed private bytes"));
 const publish={...c,stage:"publish" as const,claimId:"00000000-0000-4000-8000-000000000002",generation:2};return {...f,c,publish,enrollment};
}
const stream=(b:Buffer)=>(async function*(){yield b;})();
describe("actual credential-free sealed OCI validator",()=>{
 it("checks the archive, single-platform manifest, raw descriptor and gzip diff digest separately without extracting anything",async()=>{
  const f=isolatedFixtureImage();const r=await validateSealedOci(stream(f.bytes),{byteLength:f.bytes.length,layoutDigest:f.layoutDigest});
  expect(r.imageDigest).toBe(f.imageDigest);expect(r.layoutDigest).not.toBe(r.imageDigest);expect(r.blobs.size).toBe(2);
 });
 it.each(["../extra","/extra","blobs/not-allowed","blobs/sha256/"+"b".repeat(64)])("rejects unreferenced or out-of-policy member %s",async name=>{
  const f=isolatedFixtureImage("amd64",{name,data:Buffer.from("unused")});await expect(validateSealedOci(stream(f.bytes),{byteLength:f.bytes.length,layoutDigest:f.layoutDigest})).rejects.toThrow();
 });
 it("withdraws a mismatched architecture/digest/declared length before publication",async()=>{const f=isolatedFixtureImage("arm64");
  for(const s of [{byteLength:f.bytes.length,layoutDigest:f.layoutDigest},{byteLength:f.bytes.length,layoutDigest:bytesDigest("wrong")},{byteLength:f.bytes.length-1,layoutDigest:f.layoutDigest}]){
   await expect(validateSealedOci(stream(f.bytes),s)).rejects.toThrow();}
 });
 it("accepts an operator-qualified whole base prefix containing a link, never an untrusted app link or unrelated blob",async()=>{
  const baseRaw=fixtureTar([{name:"bin/tool-link",type:"2",data:Buffer.alloc(0)}]),appRaw=fixtureTar([{name:"app",data:Buffer.from("reviewed app") }]);
  const layers=[baseRaw,appRaw],def=layers.map(b=>gzipSync(b)),hash=(b:Buffer,t:string)=>({mediaType:t,digest:bytesDigest(b),size:b.length});
  const cfg=Buffer.from(JSON.stringify({architecture:"amd64",os:"linux",rootfs:{type:"layers",diff_ids:layers.map(bytesDigest)}})),
  man=Buffer.from(JSON.stringify({schemaVersion:2,mediaType:OCI_MANIFEST,config:hash(cfg,OCI_CONFIG),layers:def.map(b=>hash(b,OCI_GZIP))})),
  idx=Buffer.from(JSON.stringify({schemaVersion:2,mediaType:OCI_INDEX,manifests:[hash(man,OCI_MANIFEST)]})),file=fixtureTar([{name:"oci-layout",data:Buffer.from('{"imageLayoutVersion":"1.0.0"}')},
    {name:"index.json",data:idx},...[man,cfg,...def].map(data=>({name:"blobs/sha256/"+bytesDigest(data).slice(7),data}))]),
  base={appRoot:"/app" as const,appRootState:"absent-in-all-base-layers" as const,manifestDigest:bytesDigest("separately-qualified-base-manifest"),platform:"linux/amd64" as const,layers:[{digest:bytesDigest(def[0]),diffId:bytesDigest(baseRaw),byteLength:def[0].length,expandedBytes:baseRaw.length,entryCount:1}]},seal={byteLength:file.length,layoutDigest:bytesDigest(file)};
  await expect(validateSealedOci(stream(file),seal)).rejects.toThrow();
  expect((await validateSealedOci(stream(file),seal,base)).imageDigest).toBe(bytesDigest(man));
  await expect(validateSealedOci(stream(file),seal,{...base,layers:[{...base.layers[0],digest:bytesDigest("different base")}]})).rejects.toThrow();
 });
});
describe("Managed isolated stage boundary",()=>{
 it("starts one bounded job, confirms its destruction, validates its bytes; publishes and reads exactly one immutable tenant image",async()=>{
  const f=fixture();expect((await advanceManagedBuild(f.c,f.ports)).kind).toBe("observed");
  expect(await advanceManagedBuild(f.publish,f.ports)).toMatchObject({kind:"observed",artifactDigest:f.image.imageDigest});
  const p=f.memory.get("publish");expect(p).toMatchObject({type:"ecr-publication",artifact:{region:"ap-south-1",accountId:"222222222222",imageDigest:f.image.imageDigest,sourceVersion:"fixture-source-v1",platform:"linux/amd64"}});
  expect(f.state.calls).toEqual(["start","destroy","publish"]);expect(JSON.stringify(p)).not.toMatch(/privateKey|sessionToken|BEGIN PRIVATE/);
 });
 it.each(["start","destroy","publish"])("read-only reconcile after lost %s ACK never resends an effect",async failure=>{
  const f=fixture();if(failure==="publish")await advanceManagedBuild(f.c,f.ports);const cl=failure==="publish"?f.publish:f.c;f.state.failAck=failure;
  expect((await advanceManagedBuild(cl,f.ports)).kind).toBe("unknown");const writes=[...f.state.calls];
  expect((await advanceManagedBuild(cl,f.ports,Date.now,false)).kind).toBe("observed");expect(f.state.calls).toEqual(writes);
 });
 it.each(["wrong-tenant","wrong-policy","wrong-mode","expired","insufficient-time","lost-source","no-authority"])("blocks before first effect: %s",async fault=>{
  const f=fixture(),c={...f.c};
  if(fault==="wrong-tenant")c.workspaceId="other";if(fault==="wrong-policy")c.providerPolicyDigest=digest("foreign");if(fault==="wrong-mode")c.mode="customer-owned";
  if(fault==="expired")c.validUntil=later(-10);if(fault==="insufficient-time")c.validUntil=later(5000);if(fault==="lost-source")c.sourceDigest=digest("old");
  if(fault==="no-authority")f.state.roleOk=false;
  expect((await advanceManagedBuild(c,f.ports)).kind).not.toBe("observed");expect(f.state.calls).toEqual([]);
 });
 it("refuses tampered source, cleanup signer mismatch, lost sealed bytes, wrong ECR repo and no stale publication",async()=>{
  for(const failure of ["bad-source","bad-cleanup","tamper","wrong-ecr","old-version"]){const f=fixture();
   if(failure==="bad-source")f.ctx.sourceAttestation={};if(failure==="bad-cleanup"){f.ports.broker.observeDestruction=async()=>tsign("destroyed",{jobId:"false"},f.enrollment.keys.host.privateKey);}
   if(failure==="tamper")f.state.packet[f.state.packet.length-1]=9;
   if(failure==="wrong-ecr"||failure==="old-version"){await advanceManagedBuild(f.c,f.ports);
     if(failure==="wrong-ecr"){const actual=f.ports.registry.read;f.ports.registry.read=async d=>{const v=await actual(d);return v?{...v,repositoryName:"somewhere-else"}:null;};}
     else f.ctx.witness={...f.ctx.witness,bindingVersion:f.ctx.witness.bindingVersion+1};
   }
   const s=await advanceManagedBuild(["wrong-ecr","old-version"].includes(failure)?f.publish:f.c,f.ports);expect(s.kind).not.toBe("observed");expect(f.memory.has("publish")).toBe(false);
  }
 });
 it("runtime demands specific source/custody & current native policy, rejects unsupported egress or a changed existing target before any effect",async()=>{
  const f=fixture();await advanceManagedBuild(f.c,f.ports);await advanceManagedBuild(f.publish,f.ports);
  const c:StageClaim={...f.publish,stage:"provision",artifactDigest:f.image.imageDigest},artifact=f.memory.get("publish");if(artifact?.type!=="ecr-publication")throw Error("Missing artifact");
  const cfg={port:8080,healthPath:"/healthz",variables:[],secrets:[],egress:[],validUntil:later(600000)};
  const rp=runtimePlan(c,f.ctx,artifact.artifact,cfg)!;expect(rp.plan.taskDefinition.executionRoleArn).toMatch(/zm-[0-9a-f]{32}-execution$/);
  expect(buildSpec(c,f.ctx)?.scopeDigest).toBe(refDigest(c));
  expect(runtimePlan(c,f.ctx,{...artifact.artifact,sourceVersion:"different"},cfg)).toBeNull();
  const custody:RuntimeCustody={...f.ports.custody,config:async()=>cfg,previousServing:async()=>null};
  const actions:string[]=[],read=vi.fn().mockResolvedValue(null);
  const rt:RuntimeTransport={boundary:async()=>false,definition:read,register:async()=>{actions.push("register");},service:async()=>null,rollout:async()=>{actions.push("rollout");},readback:async()=>null};
  expect((await advanceManagedRuntime(c,custody,rt)).kind).not.toBe("observed");expect(read).not.toHaveBeenCalled();expect(actions).toEqual([]);
 });
});



describe("qualified fixed private relay (never generic NAT or public egress)",()=>{
 function relayCase(){
  const f=fixture(),q=f.ctx.qualification,r:ApprovedRelay={kind:"postgres",host:"db.example.invalid",port:5432,policyReceipt:digest("evidence-0042"),secretSetDigest:f.c.secretSetDigest,
   configDigest:f.c.configDigest,accountId:f.ctx.assignment.operator.managedWorkloadAccountId,region:f.ctx.assignment.operator.region,vpcId:f.ctx.assignment.network.vpcId,
   endpointId:"vpce-"+"e".repeat(17),endpointSg:"sg-"+"d".repeat(17),endpointServiceId:"vpce-svc-"+"f".repeat(17),privateZoneId:"Z012345ABC",relayImage:bytesDigest("relay"),
   upstreamContractDigest:digest("audit"),qualificationAt:later(-1000),qualificationUntil:later(3600000)};
  q.egressRelays=[r];f.c.providerPolicyDigest=digest(q);f.ctx.digest=f.c.providerPolicyDigest;f.ctx.relays=[r];
  const original=(f.ctx.sourceAttestation as {payload:Record<string,unknown>}).payload;
  f.ctx.sourceAttestation=tsign("source",{...original,scopeDigest:refDigest(f.c)},f.enrollment.keys.source.privateKey);return {...f,r};
 }
 it("requires source-specific config and secret versions and finite, distinct endpoint credentials, port, VPC and hostname",()=>{
  const f=relayCase(),x=f.ctx,r=f.r;
  expect(approvedRelays(x.assignment,x.qualification,[r],f.c.configDigest,f.c.secretSetDigest)).toEqual([r]);
  expect(approvedRelays(x.assignment,x.qualification,[{...r,host:"other.example.invalid"}],f.c.configDigest,f.c.secretSetDigest)).toBeNull();
  expect(approvedRelays(x.assignment,x.qualification,[r],f.c.configDigest,digest("rotated"))).toBeNull();
  expect(approvedRelays(x.assignment,x.qualification,[r],f.c.configDigest,f.c.secretSetDigest,Date.parse(r.qualificationUntil))).toBeNull();
  x.qualification.egressRelays=[{...r,endpointSg:x.assignment.network.endpointSg}];
  expect(approvedRelays(x.assignment,x.qualification,[r],f.c.configDigest,f.c.secretSetDigest)).toBeNull();
 });
 it("Supabase host-only TLS cannot authorize Auth; the independently measured exact L7 policy excludes other APIs and redirects",()=>{
  const f=relayCase(),q=f.ctx.qualification,r:ApprovedRelay={...f.r,kind:"supabase-auth",port:443,host:"my-project.supabase.co"};q.egressRelays=[r];
  expect(approvedRelays(f.ctx.assignment,q,[r],f.c.configDigest,f.c.secretSetDigest)).toBeNull();r.authRoutePolicyDigest=digest(supabaseAuthContract);
  expect(approvedRelays(f.ctx.assignment,q,[r],f.c.configDigest,f.c.secretSetDigest)).toHaveLength(1);
  const v=expectedRelayProof(f.c,f.ctx.assignment,[r]);expect(v.routes[0].measuredL7).toMatchObject({allowOtherAuthRoutes:false,allowConnect:false,allowRedirects:false,rejectNonCanonicalUri:true});
  for(const extra of ["POST /auth/v1/signup","POST /auth/v1/recover","POST /auth/v1/verify","PUT /auth/v1/user","POST /auth/v1/token?grant_type=pkce"]){
   const broader={...r,authRoutePolicyDigest:digest({...supabaseAuthContract,allowed:[...supabaseAuthContract.allowed,extra]})};
   q.egressRelays=[broader];
   expect(approvedRelays(f.ctx.assignment,q,[broader],f.c.configDigest,f.c.secretSetDigest)).toBeNull();
   const alternate={...v,routes:[{...v.routes[0],measuredL7:{...supabaseAuthContract,allowed:[...supabaseAuthContract.allowed,extra]}}]};
   const signed=tsign("egress-native",{scopeDigest:refDigest(f.c),observedAt:later(-50),validUntil:later(15000),projection:alternate},f.enrollment.keys.monitor.privateKey);
   expect(verifyRelayProof(f.c,f.ctx.assignment,q,[r],signed)).toBe(false);
  }
  const invalid={...r,authRoutePolicyDigest:digest("whole Supabase host")};q.egressRelays=[invalid];expect(approvedRelays(f.ctx.assignment,q,[invalid],f.c.configDigest,f.c.secretSetDigest)).toBeNull();
 });
 it("refuses absent, spoofed or broader independent network readback before first metered start; exact signed route passes",async()=>{
  const f=relayCase(),native=expectedRelayProof(f.c,f.ctx.assignment,[f.r]);
  expect((await advanceManagedBuild(f.c,f.ports)).kind).toBe("refused");expect(f.state.calls).toEqual([]);
  let projection:unknown={...native,noPublicRoute:false};
  f.ports.readEgress=async()=>tsign("egress-native",{scopeDigest:refDigest(f.c),observedAt:later(-50),validUntil:later(15000),projection},f.enrollment.keys.monitor.privateKey);
  expect((await advanceManagedBuild(f.c,f.ports)).kind).toBe("refused");expect(f.state.calls).toEqual([]);
  projection=native;expect((await advanceManagedBuild(f.c,f.ports)).kind).toBe("observed");expect(f.state.calls).toEqual(["start","destroy"]);
 });
});


describe("separate validator, publisher and retained release custody",()=>{
 it("rejects missing/wrong independent signer, wrong sandbox measurement or a result from another job; build consumes metadata, not a raw tar",async()=>{
  for(const mode of ["missing","wrong-key","wrong-job","credentialed","expired"]){
   const f=fixture(),original=f.ports.validator.statement,blob=vi.spyOn(f.ports.validator,"blob");
   if(mode==="missing"){const {validator:_,...incomplete}=f.ports;void _;expect((await advanceManagedBuild(f.c,incomplete as typeof f.ports)).kind).toBe("refused");expect(f.state.calls).toEqual([]);continue;}
   f.ports.validator.statement=async id=>{const w=await original(id) as {payload:{result:Record<string,unknown>,isolation:Record<string,unknown>,observedAt:string,validUntil:string}};const p=structuredClone(w.payload);
    if(mode==="wrong-job")p.result.jobId=digest("a different job");if(mode==="credentialed")p.isolation.credentialMounts=1;if(mode==="expired")p.validUntil=later(-1000);
    return tsign("isolated-validator",p,mode==="wrong-key"?f.enrollment.keys.host.privateKey:f.enrollment.keys.validator.privateKey);};
   expect((await advanceManagedBuild(f.c,f.ports)).kind).not.toBe("observed");expect(f.memory.has("build")).toBe(false);expect(blob).not.toHaveBeenCalled();
  }
 });
 it("rehashes exact validated blob bytes before the ECR writer gets them; a missing object or same-length alteration cannot publish",async()=>{
  for(const missing of [true,false]){const f=fixture(),get=f.ports.validator.blob,read=vi.spyOn(f.ports.validator,"blob");expect((await advanceManagedBuild(f.c,f.ports)).kind).toBe("observed");expect(read).not.toHaveBeenCalled();
   f.ports.validator.blob=async(k,size)=>{if(missing)throw Error("no sealed object");const x=await get(k,size);x[0]^=1;return x;};
   expect((await advanceManagedBuild(f.publish,f.ports)).kind).not.toBe("observed");expect(f.state.published).toBe(false);
  }
 });
 it("rollback consumes a previously verified OCI digest and the retired settings only via the fresh retained receipt; never builds/reads source or publishes",async()=>{
  const f=fixture();await advanceManagedBuild(f.c,f.ports);await advanceManagedBuild(f.publish,f.ports);const p=f.memory.get("publish");if(p?.type!=="ecr-publication")throw Error("fixture");
  const lineage={currentDeploymentId:"current-deployment",currentRevisionId:"current-revision",priorRevisionId:f.c.revisionId,previousOperationId:f.c.operationId,retainedReceiptDigest:digest("qualified old inputs")};
  const c:StageClaim={...f.publish,stage:"provision",operationId:"rollback-1",deploymentId:"rollback-attempt",revisionId:"rollback-revision",previousRevisionId:lineage.currentRevisionId,rollback:lineage,
   reviewDigest:digest("new approved rollback"),artifactDigest:p.artifact.imageDigest,operationFence:11};
  const common={assignment:f.ctx.assignment,qualification:f.ctx.qualification,digest:c.providerPolicyDigest,targetDigest:c.targetDigest,validUntil:c.validUntil,relays:[],
   artifact:p.artifact,config:{port:8080,healthPath:"/healthz",secrets:[],variables:[{key:"RELEASE_MODE",value:"reviewed"}],egress:[],validUntil:c.validUntil},association:lineage,serviceId:"web"};
  expect(retainedRuntimePlan(c,common)?.plan.taskDefinition.containerDefinitions[0].environment).toEqual([{name:"RELEASE_MODE",value:"reviewed"}]);
  expect(retainedRuntimePlan(c,{...common,artifact:{...p.artifact,accountId:"333333333333"}})).toBeNull();
  expect(retainedRuntimePlan(c,{...common,association:{...lineage,retainedReceiptDigest:digest("other receipt")}})).toBeNull();
  expect(retainedRuntimePlan(c,{...common,config:{...common.config,validUntil:later(-10000)}})).toBeNull();
  const source=vi.fn().mockRejectedValue(Error("do not re-read a changed repo")),previous=vi.fn().mockRejectedValue(Error("no new publication")),cfg=vi.fn().mockRejectedValue(Error("no active draft read"));
  const custody:RuntimeCustody={...f.ports.custody,context:source,previous,config:cfg,retained:async()=>common,previousServing:async()=>null};
  let definition:string|null=null;const r:RuntimeTransport={boundary:async()=>true,definition:async()=>definition,register:async(_c,p)=>{definition="arn:aws:ecs:"+p.region+":"+p.account+":task-definition/"+p.taskDefinition.family+":2";},
   service:async()=>null,rollout:async()=>{},readback:async()=>null};
  expect((await advanceManagedRuntime(c,custody,r)).kind).toBe("observed");expect(source).not.toHaveBeenCalled();expect(cfg).not.toHaveBeenCalled();expect(previous).not.toHaveBeenCalled();
  for(const stage of ["build","publish"] as const)expect((await advanceManagedBuild({...c,stage},f.ports)).kind).toBe("refused");
 });
});

describe("production native ECS SDK (intercepted provider, zero network)",()=>{
 it("registers a digest-only definition and emits scoped idempotent Create/rule-complete read + targeted Update; no call after a lost fence",async()=>{
  const sts=mockClient(STSClient),ecs=mockClient(ECSClient);
  try{
   const f=fixture();await advanceManagedBuild(f.c,f.ports);await advanceManagedBuild(f.publish,f.ports);
   const artifact=f.memory.get("publish");if(artifact?.type!=="ecr-publication")throw Error("fixture");
   const c:StageClaim={...f.publish,stage:"provision",artifactDigest:f.image.imageDigest},q=f.ctx.qualification;
   const t=runtimePlan(c,f.ctx,artifact.artifact,{port:8080,healthPath:"/healthz",variables:[],secrets:[],egress:[],validUntil:c.validUntil})!,p=t.plan;
   const arn="arn:aws:ecs:"+p.region+":"+p.account+":task-definition/"+p.taskDefinition.family+":5",sarn="arn:aws:ecs:"+p.region+":"+p.account+":service/zenith-beta-managed/"+p.serviceTemplate.serviceName;
   let activeRole="",allowed=true;const sessionName="z-"+"d".repeat(32);
   const issue={async session(role:string){activeRole=role;return {roleArn:role,roleId:role===q.inspectorRole?q.inspectorRoleId:q.runtimeRoleId,sessionName,accountId:p.account,region:p.region,
    accessKeyId:"ASIA"+"X".repeat(16),secretAccessKey:"inert-test-only-secret",sessionToken:"inert-test-only-session",expiration:later(900000)};}};
   sts.on(GetCallerIdentityCommand).callsFake(()=>({Account:p.account,Arn:"arn:aws:sts::"+p.account+":assumed-role/"+activeRole.split("/").at(-1)+"/"+sessionName,UserId:(activeRole===q.inspectorRole?q.inspectorRoleId:q.runtimeRoleId)+":"+sessionName}));
   ecs.on(RegisterTaskDefinitionCommand).resolves({});ecs.on(CreateServiceCommand).resolves({});ecs.on(UpdateServiceCommand).resolves({});
   const observed={...p.serviceTemplate,serviceArn:sarn,status:"ACTIVE",clusterArn:p.serviceTemplate.cluster,taskDefinition:arn,
    schedulingStrategy:"REPLICA",deploymentController:{type:"ECS"},deployments:[{id:"ecs-svc/5689",status:"PRIMARY",taskDefinition:arn}]};
   ecs.on(DescribeServicesCommand).callsFake(()=>({services:[observed]}));
   const definition={family:p.taskDefinition.family,accountId:p.account,region:p.region,monitor:"complete-operation-tag-query",definitions:[{tags:[{key:"zenith.execution",value:refDigest(c)},{key:"zenith.runtime-plan",value:t.digest}],
    task:{...p.taskDefinition,taskDefinitionArn:arn,status:"ACTIVE"}}]};
   let projection:unknown=definition;const rt=nativeRuntime(issue,q,async kind=>tsign("runtime-"+kind,{scopeDigest:refDigest(c),planDigest:t.digest,observedAt:later(-5),validUntil:later(30000),projection},f.enrollment.keys.monitor.privateKey),async()=>allowed);
   expect(await rt.definition(c,p,t.digest)).toBe(arn);await rt.register(c,p,t.digest);
   expect(ecs.commandCalls(RegisterTaskDefinitionCommand)[0].args[0].input.containerDefinitions?.[0].image).toBe(artifact.artifact.repositoryUri+"@"+f.image.imageDigest);
   await rt.rollout({...c,stage:"rollout"},p,arn,true);await rt.rollout({...c,stage:"rollout"},p,arn,false);
   expect(ecs.commandCalls(CreateServiceCommand)[0].args[0].input).toMatchObject({serviceName:p.serviceTemplate.serviceName,taskDefinition:arn,clientToken:digest(["zenith.create-service",refDigest(c)])});
   expect(ecs.commandCalls(UpdateServiceCommand)[0].args[0].input).toEqual({cluster:p.serviceTemplate.cluster,service:p.serviceTemplate.serviceName,taskDefinition:arn});
   expect(await rt.service(c,p)).toEqual({serviceArn:sarn,taskDefinitionArn:arn,primaryDeploymentId:"ecs-svc/5689",networkMatches:true});
   ecs.on(DescribeServicesCommand).callsFake(()=>({services:[{...observed,deployments:[{...observed.deployments[0],serviceConnectConfiguration:{enabled:true}}]}]}));
   expect((await rt.service(c,p))?.networkMatches).toBe(false);
   projection={...definition,accountId:"000000000001"};await expect(rt.definition(c,p,t.digest)).rejects.toThrow();
   allowed=false;await expect(rt.rollout({...c,stage:"rollout"},p,arn,false)).rejects.toThrow();expect(ecs.commandCalls(UpdateServiceCommand)).toHaveLength(1);
  }finally{ecs.restore();sts.restore();}
 });
});
