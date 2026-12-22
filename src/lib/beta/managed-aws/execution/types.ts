import {createPublicKey,verify} from "node:crypto";
import {z} from "zod";
import {canonical,digest} from "@/lib/controlplane/digest";
import type {StageClaim} from "../../execution-protocol/contracts";
import {imageDigest,managedId,sha,stamp,type StoredAssignment} from "../authority";
import type {ManagedBuildPlan} from "../plan";
import type {ManagedQualification} from "./policy";
import type {ApprovedRelay} from "./egress";
import type {ValidatedOci} from "../../isolated-artifact/layout";
import type {IsolatedArtifactReceipt} from "../../isolated-artifact/contracts";
import type {StagedGithubSourceWitness} from "@/lib/sources/github/release-source-witness";

export const phaseRef=(c:StageClaim)=>({workspaceId:c.workspaceId,projectId:c.projectId,environmentId:c.environmentId,deploymentId:c.deploymentId,revisionId:c.revisionId,operationId:c.operationId});
export const stable=(c:StageClaim)=>({...phaseRef(c),mode:c.mode,operationFence:c.operationFence,sourceDigest:c.sourceDigest,targetDigest:c.targetDigest,
 reviewDigest:c.reviewDigest,requirementsDigest:c.requirementsDigest,configDigest:c.configDigest,secretSetDigest:c.secretSetDigest,
 policyDigest:c.policyDigest,providerPolicyDigest:c.providerPolicyDigest,...(c.rollback?{rollback:c.rollback}:{})});
export const refDigest=(c:StageClaim)=>digest(["zenith.managed-execution.v1",stable(c)]);
const b64=z.string().regex(/^[a-zA-Z0-9+/]{86}==$/);
const signed=z.strictObject({payload:z.unknown(),signature:b64});
export function verifyProof<T>(kind:string,wire:unknown,key:string,schema:z.ZodType<T>):T|null{
 try{const s=signed.parse(wire),raw=canonical(s.payload);if(raw.length>32768)return null;
  if(!verify(null,Buffer.from(canonical(["zenith.managed-attestation.v1",kind,s.payload])),createPublicKey({key:Buffer.from(key,"base64"),format:"der",type:"spki"}),Buffer.from(s.signature,"base64")))return null;
  const p=schema.safeParse(s.payload);return p.success?p.data:null;
 }catch{return null;}
}
export const authoritySource=z.strictObject({scopeDigest:sha,sourceDigest:sha,archiveDigest:sha,byteLength:z.number().int().positive().max(32*1024*1024),
 // opaque immutable custody version, not a branch, URL, or provider credential
 runtimeBase:z.union([z.literal("scratch"),imageDigest]),sourceVersion:z.string().regex(/^[A-Za-z0-9._+=\/-]{1,200}$/).refine(v=>v!=="null"&&v!=="latest"&&!v.includes("..")),issuedAt:stamp,validUntil:stamp});
export const measure=z.strictObject({profile:z.literal("zenith.managed-aws.ephemeral-microvm.v1"),
 kernelDigest:imageDigest,rootfsDigest:imageDigest,buildkitDigest:imageDigest,mirrorPolicyDigest:sha,canaryDigest:sha,
 profileDigest:sha,vcpu:z.literal(1),memoryMiB:z.literal(2048),scratchMiB:z.literal(4096),maxSeconds:z.literal(900),
 maxInputBytes:z.literal(33554432),maxOutputBytes:z.literal(268435456),maxLogBytes:z.literal(1048576),
 uid:z.literal(10001),hostMounts:z.literal(0),guestCredentials:z.literal(0),sharedWritableCaches:z.literal(0),
 sourceAccess:z.literal("sealed-read-only"),network:z.literal("private-mirror-only"),metadata:z.literal("blocked-outside-guest"),
 processSandbox:z.literal("rootless-userns"),instanceUse:z.literal("new-per-job"),architecture:z.literal("linux/amd64")});
export const seal=z.strictObject({layoutDigest:imageDigest,byteLength:z.number().int().min(1024).max(268435456),spoolVersion:managedId});
export const hostRecord=z.strictObject({jobId:sha,specDigest:sha,scopeDigest:sha,observedAt:stamp,validUntil:stamp,
 state:z.enum(["absent","running","sealed","failed"]),instanceId:managedId.optional(),seal:seal.optional()});
export const destroyed=z.strictObject({jobId:sha,specDigest:sha,scopeDigest:sha,instanceId:managedId,destructionId:sha,
 measurements:measure,startedAt:stamp,destroyedAt:stamp,observedAt:stamp,validUntil:stamp,scratchVolumesRemaining:z.literal(0),guestsRemaining:z.literal(0),
 spoolVersion:managedId,layoutDigest:imageDigest,logSeal:z.strictObject({objectDigest:sha,byteLength:z.number().int().positive().max(1048576)}).optional()});
export type BuildSeal=z.infer<typeof seal>;
export type QualifiedContext={assignment:StoredAssignment;qualification:ManagedQualification;digest:string;targetDigest:string;validUntil:string;witness:StagedGithubSourceWitness;sourceAttestation:unknown;relays:ApprovedRelay[]};
export interface JobSpec{
 version:"zenith.build.firecracker.v1";jobId:string;scopeDigest:string;specDigest:string;targetAccount:string;region:string;tenant:string;
 source:ManagedBuildPlan["source"] & {sourceVersion:string;byteLength:number;runtimeBase:string};executor:ManagedBuildPlan["executor"];
 measurements:z.infer<typeof measure>; handoff:{key:string;retentionSeconds:number}; policyDigest:string;profile:string;
}
export interface MicroVmBroker{
 observeJob(job:JobSpec):Promise<unknown>;startOnce(job:JobSpec,claim:StageClaim):Promise<void>;
 observeDestruction(job:JobSpec):Promise<unknown>;destroyOnce(job:JobSpec,claim:StageClaim):Promise<void>;
}
export interface RegistryDestination{accountId:string;region:string;repositoryName:string;repositoryUri:string;repositoryArn:string;tag:string;publisherRole:string;inspectorRole:string}
export interface ArtifactRegistry{
 /** Read-only role. null = expressly NotFound; ambiguous, denied, timeout, malformed must throw. */
 read(d:RegistryDestination):Promise<null|{accountId:string;repositoryName:string;imageDigest:string;manifest:string;tag:string}>;
 /** All SDK send operations use only an enrolled publisher and scoped repo, rechecking the fresh claim before EACH effect. */
 write(d:RegistryDestination,oci:ValidatedOci,recheck:()=>Promise<void>):Promise<void>;
}
export type BuildEvidence={type:"isolated-build";jobId:string;specDigest:string;instanceId:string;destructionId:string;sourceVersion:string;
 archiveDigest:string;contextDigest:string;validationId:string;validationDigest:string;imageDigest:string;layoutDigest:string;byteLength:number;spoolVersion:string;observedAt:string;logSeal?:{objectDigest:string;byteLength:number}};
export interface RuntimeTarget {mode:"zenith-managed";accountId:string;region:string;clusterArn:string;serviceArn:string;taskDefinitionArn:string;
 primaryDeploymentId:string;targetGroupArn:string;containerName:"web";port:number;repositoryUri:string;imageDigest:string;runtimeLogs?:{group:string;streamPrefix:string}}
export type ManagedStageProof=BuildEvidence|{type:"ecr-publication";artifact:IsolatedArtifactReceipt}|
 {type:"registered-definition";arn:string;imageDigest:string;planDigest:string}|
 {type:"observed-rollout";target:RuntimeTarget;planDigest:string};
export function fresh(at:string,until:string,now:number,age=60000){const start=Date.parse(at),end=Date.parse(until);return Number.isFinite(now)&&start<=now&&now-start<=age&&end>now;}
