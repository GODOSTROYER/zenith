/** Worker-only: one effect opportunity per durable 0041 stage. 'observe' never sends a broker/registry mutation.
 * Nothing here installs a guest pool, selects an AWS account, obtains ambient credentials, or enables a rollout. */
import {digest} from "@/lib/controlplane/digest";
import type {StageClaim,StageOutcome} from "../../execution-protocol/contracts";
import {bytesDigest} from "../../isolated-artifact/bytes";
import type {SealedValidationReader} from "../../isolated-artifact/validation-contract";
import {readValidatedHandoff} from "./validated-handoff";
import type {IsolatedArtifactReceipt} from "../../isolated-artifact/contracts";
import {verifyRelayProof} from "./egress";
import {buildSpec} from "./source";
import {destroyed,hostRecord,fresh,phaseRef,refDigest,verifyProof,type ArtifactRegistry,type JobSpec,type MicroVmBroker,
 type QualifiedContext,type RegistryDestination,type ManagedStageProof,type BuildEvidence} from "./types";

export interface ManagedStageCustody{
 context(claim:StageClaim):Promise<QualifiedContext|null>; // protected 0041+0037+0039+0045 joins + authenticated source capture
 previous(claim:StageClaim,stage:"build"|"publish"|"provision"):Promise<ManagedStageProof|null>;
 record(claim:StageClaim,evidence:ManagedStageProof):Promise<StageOutcome>; // fresh SQL fence, exactly once
}
export interface ManagedBuildPorts{custody:ManagedStageCustody;broker:MicroVmBroker;registry:ArtifactRegistry;validator:SealedValidationReader; readEgress?:(claim:StageClaim)=>Promise<unknown>;}
const block:StageOutcome={kind:"refused"},unknown:StageOutcome={kind:"unknown"};
const sameJob=(v:{specDigest:string;scopeDigest:string;jobId:string},j:JobSpec)=>v.specDigest===j.specDigest&&v.scopeDigest===j.scopeDigest&&v.jobId===j.jobId;
export const registryFor=(job:JobSpec,context:QualifiedContext):RegistryDestination=>{
 const repositoryName="zenith-beta/"+job.tenant+"/web", ARN="arn:aws:ecr:"+job.region+":"+job.targetAccount+":repository/";
 return {accountId:job.targetAccount,region:job.region,repositoryName,repositoryUri:job.targetAccount+".dkr.ecr."+job.region+".amazonaws.com/"+repositoryName,
 repositoryArn:ARN+repositoryName,tag:"z-"+job.jobId, publisherRole:context.qualification.publisherRole,inspectorRole:context.qualification.inspectorRole};
};
export async function advanceManagedBuild(claim:StageClaim,ports:ManagedBuildPorts,clock:()=>number=Date.now,send=true):Promise<StageOutcome>{
 if(claim.rollback||!ports.validator||claim.mode!=="zenith-managed"||!["build","publish"].includes(claim.stage))return block;
 try{
 const ctx=await ports.custody.context(claim);if(!ctx)return block;const job=buildSpec(claim,ctx,clock());if(!job)return block;
 const egress=async(v:QualifiedContext)=>!v.relays.length||!!ports.readEgress&&verifyRelayProof(claim,v.assignment,v.qualification,v.relays,await ports.readEgress(claim),clock());
 if(!await egress(ctx))return block;
 const check=async()=>{const updated=await ports.custody.context(claim);if(!updated||buildSpec(claim,updated,clock())?.specDigest!==job.specDigest||digest(updated.relays)!==digest(ctx.relays)||!await egress(updated))throw new Error("Execution authority changed");};
 const read=async()=>{const r=verifyProof("host",await ports.broker.observeJob(job),ctx.qualification.hostSigner,hostRecord);
 return r&&sameJob(r,job)&&fresh(r.observedAt,r.validUntil,clock())?r:null;};
 let h=await read();if(!h)return unknown;
 if(h.state==="absent"){
   if(h.seal||h.instanceId||claim.stage!=="build"||!send)return {kind:"unchanged"};
   await check();
   // Reject if the durable operation expires before the exact maximum guest lifetime + cleanup grace.
   if(Math.min(Date.parse(claim.validUntil),Date.parse(ctx.validUntil))-clock()<job.executor.maxSeconds*1000+30000)return block;
   await ports.broker.startOnce(job,claim);h=await read(); if(!h)return unknown;
 }
 if(h.state==="running"||h.state==="absent")return {kind:"unchanged"};
 if(!h.instanceId)return unknown;
 if(h.state==="failed"){if(send&&claim.stage==="build"){await check();await ports.broker.destroyOnce(job,claim);}return unknown;}
 if(!h.seal)return unknown;
 const cleanup=()=>ports.broker.observeDestruction(job).then(v=>verifyProof("destroyed",v,ctx.qualification.monitorSigner,destroyed));
 let proof=await cleanup();if(!proof&&send&&claim.stage==="build"){await check();await ports.broker.destroyOnce(job,claim);proof=await cleanup();}
 if(!proof||!sameJob(proof,job)||proof.instanceId!==h.instanceId||proof.spoolVersion!==h.seal.spoolVersion||proof.layoutDigest!==h.seal.layoutDigest||
  digest(proof.measurements)!==digest(job.measurements)||!fresh(proof.observedAt,proof.validUntil,clock())||
  Date.parse(proof.startedAt)>Date.parse(proof.destroyedAt)||Date.parse(proof.destroyedAt)>Date.parse(proof.observedAt)||
  Date.parse(proof.destroyedAt)-Date.parse(proof.startedAt)>job.executor.maxSeconds*1000+30000||
  clock()-Date.parse(proof.destroyedAt)>job.handoff.retentionSeconds*1000)return unknown;
 await check();
 const {oci:layout,validationId,validationDigest}=await readValidatedHandoff(job,h.seal,ctx.qualification,ports.validator,clock(),claim.stage==="publish"&&send);
 const e:BuildEvidence={type:"isolated-build",jobId:job.jobId,specDigest:job.specDigest,instanceId:proof.instanceId,destructionId:proof.destructionId,
   sourceVersion:job.source.sourceVersion,archiveDigest:job.source.archiveDigest,contextDigest:job.source.contextDigest,
   validationId,validationDigest,imageDigest:layout.imageDigest,layoutDigest:layout.layoutDigest,byteLength:h.seal.byteLength,spoolVersion:h.seal.spoolVersion,observedAt:proof.destroyedAt,...(proof.logSeal?{logSeal:proof.logSeal}:{})};
 await check();if(claim.stage==="build")return ports.custody.record(claim,e);
 const previous=await ports.custody.previous(claim,"build");if(!previous||digest(previous)!==digest(e))return block;
 const d=registryFor(job,ctx);let manifest=await ports.registry.read(d);
 if(!manifest&&send){await check();await ports.registry.write(d,layout,check);manifest=await ports.registry.read(d);}
 if(!manifest)return {kind:"unchanged"};
 if(manifest.accountId!==d.accountId||manifest.repositoryName!==d.repositoryName||manifest.tag!==d.tag||manifest.imageDigest!==layout.imageDigest||
   bytesDigest(manifest.manifest)!==layout.imageDigest||manifest.manifest!==layout.manifest)return unknown;
 await check();
 // Stable, independent sealed-build time: a later ECR observation cannot give the bytes a later creation time.
 const artifact:IsolatedArtifactReceipt={...phaseRef(claim),mode:"zenith-managed",repositoryId:job.source.repositoryId,grantId:job.source.grantId,
  grantVersion:job.source.grantVersion,commitSha:job.source.commitSha,root:job.source.root,dockerfile:job.source.dockerfile,
  archiveDigest:e.archiveDigest,contextDigest:e.contextDigest,sourceVersion:e.sourceVersion,reviewDigest:claim.reviewDigest,targetDigest:claim.targetDigest,
  builderPolicyDigest:claim.providerPolicyDigest,builderProfile:job.profile,builderIdentity:bytesDigest(Buffer.from(ctx.qualification.hostSigner,"base64")),
  jobId:job.jobId,destructionId:proof.destructionId,accountId:d.accountId,region:d.region,repositoryArn:d.repositoryArn,repositoryUri:d.repositoryUri,
  imageDigest:layout.imageDigest,platform:"linux/amd64",publicationId:digest(["zenith.ecr.publish.v1",refDigest(claim),job.jobId,d.repositoryArn,layout.imageDigest]),observedAt:proof.destroyedAt};
 return ports.custody.record(claim,{type:"ecr-publication",artifact});
 }catch{return unknown;}
}
