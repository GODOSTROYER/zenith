/** TEST ONLY. Disposable offline roles, Ed25519 keys, OCI data and mock provider transports. No real accounts or credentials. */
import {generateKeyPairSync,sign,type KeyObject} from "node:crypto";
import {gzipSync} from "node:zlib";
import {canonical,digest} from "@/lib/controlplane/digest";
import type {Sql} from "@/lib/controlplane/types";
import {readPrivateManagedAssignment,intakeTargetDigest,witnessOf,type StoredAssignment} from "@/lib/beta/managed-aws/authority";
import {tenantNamespace} from "@/lib/beta/managed-aws/plan";
import {readManagedExecutionPolicy,type ManagedQualification} from "@/lib/beta/managed-aws/execution/policy";
import type {StageClaim} from "@/lib/beta/execution-protocol/contracts";
import type {StagedGithubSourceWitness} from "@/lib/sources/github/release-source-witness";
import {refDigest,type JobSpec,type ManagedStageProof,type QualifiedContext} from "@/lib/beta/managed-aws/execution/types";
import {type ManagedBuildPorts} from "@/lib/beta/managed-aws/execution/pipeline";
import {bytesDigest} from "@/lib/beta/isolated-artifact/bytes";
import {validationInput,validationIsolation} from "@/lib/beta/isolated-artifact/validation-contract";
import {validateInIsolatedProcess} from "@/lib/beta/isolated-artifact/validator-core";
import {OCI_CONFIG,OCI_INDEX,OCI_GZIP,OCI_MANIFEST} from "@/lib/beta/isolated-artifact/contracts";
export const tkey=()=>generateKeyPairSync("ed25519");
export function tsign(kind:string,payload:unknown,key:KeyObject){return {payload,signature:sign(null,Buffer.from(canonical(["zenith.managed-attestation.v1",kind,payload])),key).toString("base64")};}
export function managedPhaseCEnrollment(a:StoredAssignment){
 const keys={source:tkey(),host:tkey(),monitor:tkey(),validator:tkey()},pub=(k:KeyObject)=>k.export({type:"spki",format:"der"}).toString("base64"),tenant=tenantNamespace(a);
 const root="arn:aws:iam::"+a.operator.managedWorkloadAccountId+":role/zenith-beta/"+tenant+"/zm-"+tenant+"-";
 const q:ManagedQualification={profile:"zenith.managed-aws.ephemeral-microvm.v1",brokerHost:"broker.fixture.invalid",brokerTlsSpki:"9".repeat(64),
 egressRelays:[],runtimeBases:[],builderImage:a.operator.builderImage,kernelDigest:bytesDigest("kernel-fixture"),rootfsDigest:bytesDigest("rootfs-fixture"),buildkitDigest:bytesDigest("buildkit-fixture"),
 canaryDigest:digest("offline-only-canary"),budgetCustodyDigest:digest("offline-only-budget"),mirrorPolicyDigest:digest("offline-only-mirror"),
 sourceSigner:pub(keys.source.publicKey),hostSigner:pub(keys.host.publicKey),monitorSigner:pub(keys.monitor.publicKey),validatorSigner:pub(keys.validator.publicKey),validatorImage:bytesDigest("separate-parser-image"),
 publisherRole:root+"publisher",inspectorRole:root+"inspector",runtimeRole:root+"runtime",publisherRoleId:"AROA"+"P".repeat(17),inspectorRoleId:"AROA"+"I".repeat(17),
 runtimeRoleId:"AROA"+"R".repeat(17),executionRoleId:"AROA"+"E".repeat(17)};
 return {q,keys};
}
export async function seedManagedPhaseCPolicy(sql:Sql,scope:{workspaceId:string,projectId:string,environmentId:string}){
 const a=await readPrivateManagedAssignment(sql,scope);if(!a)throw Error("Seed native private 0039 assignment first");
 const f=managedPhaseCEnrollment(a),targetDigest=intakeTargetDigest(witnessOf(a));
 await sql.query(`insert into zenith_beta_managed.execution_profile(workspace_id,project_id,environment_id,version,status,target_digest,qualification,valid_from,valid_until)
 values($1,$2,$3,1,'active',$4,$5::text::jsonb,clock_timestamp()-interval '1 minute',clock_timestamp()+interval '1 hour')`,[scope.workspaceId,scope.projectId,scope.environmentId,targetDigest,JSON.stringify(f.q)]);
 const policy=await readManagedExecutionPolicy(sql,scope);if(!policy)throw Error("Fixture operator parity and active private enrollment required");return {...f,a,policy};
}
export function fixtureTar(files:readonly {name:string;data:Buffer;type?:string}[]){
 const out:Buffer[]=[];for(const f of files){const h=Buffer.alloc(512),w=(s:string,at:number)=>h.write(s,at,"ascii"),o=(n:number,length:number)=>n.toString(8).padStart(length-1,"0")+"\0";
 w(f.name,0);w(o(0o755,8),100);w(o(10001,8),108);w(o(10001,8),116);w(o(f.data.length,12),124);w(o(0,12),136);w("        ",148);w(f.type??"0",156);
 w("ustar\0",257);w("00",263);w(h.reduce((s,x)=>s+x,0).toString(8).padStart(6,"0")+"\0 ",148);
 out.push(h,f.data,Buffer.alloc((512-f.data.length%512)%512));}out.push(Buffer.alloc(1024));return Buffer.concat(out);
}
export function isolatedFixtureImage(architecture="amd64",extra?:{name:string,data:Buffer,type?:string},app=Buffer.from("Harmless inert synthetic image bytes: not an executable web service.")){
 const layer=fixtureTar([{name:"app",data:app}]),lz=gzipSync(layer),
 cfg=Buffer.from(JSON.stringify({architecture,os:"linux",config:{User:"10001:10001",Entrypoint:["/app"]},rootfs:{type:"layers",diff_ids:[bytesDigest(layer)]}})),
 desc=(b:Buffer,mediaType:string)=>({mediaType,digest:bytesDigest(b),size:b.length}),
 man=Buffer.from(JSON.stringify({schemaVersion:2,mediaType:OCI_MANIFEST,config:desc(cfg,OCI_CONFIG),layers:[desc(lz,OCI_GZIP)]})),
 idx=Buffer.from(JSON.stringify({schemaVersion:2,mediaType:OCI_INDEX,manifests:[{...desc(man,OCI_MANIFEST),platform:{os:"linux",architecture}}]})),
 files=[{name:"oci-layout",data:Buffer.from('{"imageLayoutVersion":"1.0.0"}')},{name:"index.json",data:idx},...[cfg,lz,man].map(data=>({name:"blobs/sha256/"+bytesDigest(data).slice(7),data})),...(extra?[extra]:[])],
 bytes=fixtureTar(files);return {bytes,manifest:man.toString(),imageDigest:bytesDigest(man),layoutDigest:bytesDigest(bytes)};
}
export function managedPhaseCTransport(w:StagedGithubSourceWitness,f:ReturnType<typeof managedPhaseCEnrollment>&{a:StoredAssignment;policy:{targetDigest:string;digest:string;validUntil:string}},
 claim:StageClaim,archive:Uint8Array,sourceVersion="fixture-source-v1",image=isolatedFixtureImage()){
 const seal={layoutDigest:image.layoutDigest,byteLength:image.bytes.length,spoolVersion:"fixture-sealed-v1"};
 const now=Date.now(),at=new Date(now).toISOString(),until=new Date(now+1800000).toISOString();
 const source=tsign("source",{scopeDigest:refDigest(claim),sourceDigest:digest(w),archiveDigest:bytesDigest(archive).slice(7),byteLength:archive.length,
 sourceVersion,runtimeBase:"scratch",issuedAt:at,validUntil:until},f.keys.source.privateKey);
 const ctx:QualifiedContext={assignment:f.a,qualification:f.q,relays:[],digest:f.policy.digest,targetDigest:f.policy.targetDigest,validUntil:f.policy.validUntil,witness:w,sourceAttestation:source};
 const state={started:false,removed:false,published:false,failAck:"",calls:[] as string[],packet:Buffer.from(image.bytes),roleOk:true};
 const memory=new Map<string,ManagedStageProof>();
 let currentJob:JobSpec|undefined;const sealedObjects=new Map<string,Buffer>();
 const common=(j:JobSpec)=>({jobId:j.jobId,specDigest:j.specDigest,scopeDigest:j.scopeDigest,observedAt:at,validUntil:until});
 const ports:ManagedBuildPorts={custody:{async context(){return state.roleOk?ctx:null;},async previous(_c,stage){return memory.get(stage)??null;},
 async record(c,e){memory.set(c.stage,e);return {kind:"observed",receiptDigest:digest(e),...(e.type==="ecr-publication"?{artifactDigest:e.artifact.imageDigest}:{})};}},
 broker:{async observeJob(j){currentJob=j;return tsign("host",state.started?{...common(j),state:"sealed",instanceId:"synthetic-guest-1",seal}:{...common(j),state:"absent"},f.keys.host.privateKey);},
 async startOnce(){state.calls.push("start");state.started=true;if(state.failAck==="start"){state.removed=true;throw Error("Lost start acknowledgment");}},
 async observeDestruction(j){return state.removed?tsign("destroyed",{...common(j),instanceId:"synthetic-guest-1",measurements:j.measurements,startedAt:at,destroyedAt:at,
 destructionId:digest(["test destruction",j.jobId]),spoolVersion:seal.spoolVersion,layoutDigest:seal.layoutDigest,scratchVolumesRemaining:0,guestsRemaining:0},f.keys.monitor.privateKey):null;},
 async destroyOnce(){state.calls.push("destroy");state.removed=true;if(state.failAck==="destroy")throw Error("Lost cleanup acknowledgment");},
 },
 validator:{async statement(id){if(!currentJob||!state.removed)return null;const result=await validateInIsolatedProcess(validationInput(currentJob,seal,f.q.validatorImage),
  (async function*(){yield state.packet;})(),async(k,v)=>{const old=sealedObjects.get(k);if(old&&!old.equals(v))throw Error("Write-once object mismatch");sealedObjects.set(k,Buffer.from(v));});
  if(result.validationId!==id)return null;return tsign("isolated-validator",{result,isolation:validationIsolation,observedAt:at,validUntil:until},f.keys.validator.privateKey);},
  async blob(key,size){const v=sealedObjects.get(key);if(!v||v.length!==size)throw Error("Missing scoped sealed blob");return Buffer.from(v);}},
 registry:{async read(d){return state.published?{accountId:d.accountId,repositoryName:d.repositoryName,imageDigest:image.imageDigest,manifest:image.manifest,tag:d.tag}:null;},
 async write(_d,_g,recheck){await recheck();state.calls.push("publish");state.published=true;if(state.failAck==="publish")throw Error("Lost publication acknowledgment");}}};
 return {ports,state,image,seal,ctx,memory,now};
}
