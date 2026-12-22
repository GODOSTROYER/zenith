import {digest} from "@/lib/controlplane/digest";
import {checkedAssignment,intakeTargetDigest,witnessOf} from "../authority";
import {managedBuildPlan} from "../plan";
import {type StageClaim} from "../../execution-protocol/contracts";
import {authoritySource,fresh,phaseRef,refDigest,verifyProof,type JobSpec,type QualifiedContext} from "./types";
import {qualificationSchema} from "./policy";

export function buildSpec(c:StageClaim,x:QualifiedContext,now=Date.now()):JobSpec|null{
 const scope={workspaceId:c.workspaceId,projectId:c.projectId,environmentId:c.environmentId};
 const a=checkedAssignment(x.assignment,scope,now),q=qualificationSchema.safeParse(x.qualification),w=x.witness;
 if(c.mode!=="zenith-managed"||!a||!q.success||Date.parse(c.validUntil)<=now||Date.parse(x.validUntil)<=now||
  x.targetDigest!==c.targetDigest||intakeTargetDigest(witnessOf(a))!==c.targetDigest||x.digest!==c.providerPolicyDigest||
  w.workspaceId!==c.workspaceId||w.projectId!==c.projectId||w.format!=="zenith.staged-github-source.v1"||digest(w)!==c.sourceDigest)return null;
 const proof=verifyProof("source",x.sourceAttestation,q.data.sourceSigner,authoritySource),scopeDigest=refDigest(c);
 if(!proof||!fresh(proof.issuedAt,proof.validUntil,now,3600000)||proof.scopeDigest!==scopeDigest||proof.sourceDigest!==c.sourceDigest||proof.runtimeBase!=="scratch"&&!q.data.runtimeBases.some(b=>b.manifestDigest===proof.runtimeBase))return null;
 const source={repositoryId:String(w.repositoryId),grantId:w.bindingId,grantVersion:w.bindingVersion,commitSha:w.commitSha,
  root:w.contextDir||".",dockerfile:w.dockerfile,contextDigest:w.contextDigest,archiveDigest:proof.archiveDigest};
 const p=managedBuildPlan(a,phaseRef(c),source,x.digest,c.reviewDigest),g=q.data;
 const measurements={profile:g.profile,kernelDigest:g.kernelDigest,rootfsDigest:g.rootfsDigest,buildkitDigest:g.buildkitDigest,
   mirrorPolicyDigest:g.mirrorPolicyDigest,canaryDigest:g.canaryDigest,profileDigest:x.digest,vcpu:1,memoryMiB:2048,scratchMiB:4096,maxSeconds:900,
   maxInputBytes:33554432,maxOutputBytes:268435456,maxLogBytes:1048576,uid:10001,hostMounts:0,guestCredentials:0,sharedWritableCaches:0,
   sourceAccess:"sealed-read-only",network:"private-mirror-only",metadata:"blocked-outside-guest",processSandbox:"rootless-userns",instanceUse:"new-per-job",architecture:"linux/amd64"} as const;
 const jobId=digest(["zenith.microvm.job.v1",scopeDigest,proof.sourceVersion,proof.archiveDigest,p.job]);
 const spec={version:"zenith.build.firecracker.v1" as const,jobId,scopeDigest,targetAccount:p.account,region:p.region,tenant:p.tenant,
   source:{...p.source,sourceVersion:proof.sourceVersion,byteLength:proof.byteLength,runtimeBase:proof.runtimeBase},executor:p.executor,measurements,
   handoff:{key:"builds/"+p.tenant+"/"+jobId,retentionSeconds:3600},policyDigest:x.digest,profile:g.profile};
 return {...spec,specDigest:digest(spec)};
}
