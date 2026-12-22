import type {StageClaim} from "../execution-protocol/contracts";

/** All private resource names below originate in native operator enrollment + durable rollout receipts.
 * Never build these from a hostname, a project label, or an assertion posted by an application. */
export interface ServeTarget {
  mode:StageClaim["mode"]; accountId:string; region:string; clusterArn:string; serviceArn:string; taskDefinitionArn:string;
  primaryDeploymentId:string; targetGroupArn:string; containerName:string; port:number; repositoryUri:string; imageDigest:string; hostname?:string; runtimeLogs?:{group:string;streamPrefix:string};
}
export interface IngressPolicy {
  generation:number; observerRoleId:string; observerRoleArn:string; host:string; path:string; lbArn:string; listenerArn:string; ruleArn:string; certificateArn:string;
  targetGroupArn:string; logBucket:string; logOwner:string; logPrefix:string; region:string; validUntil:string;
}
export interface ServeBinding { claim:StageClaim; target:ServeTarget; ingress:IngressPolicy }
export interface TaskFact {arn:string; ip:string; port:number; stream?:{group:string;name:string} }
export interface NativeView {taskDefinitionArn:string; deploymentId:string; desired:number; targets:TaskFact[]; rulePriority:number }
export interface PublicProbe { root:string; at:string; expiresAt:string; ip:string; status:number }
export interface AuditHit {root:string;at:string;ip:string;port:number;rulePriority:number}
export interface PendingProbe {bindingDigest:string;before:NativeView;probe:PublicProbe}
export interface ServingProof { receiptDigest:string;bindingDigest:string; scopeDigest:string; targetFingerprint:string;
  evidenceAt:string;probeAt:string; host:string; imageDigest:string; taskDefinitionArn:string; serviceArn:string; primaryDeploymentId:string;
  configDigest:string;secretSetDigest:string; taskCount:number; ingressGeneration:number; matchedAuditDigest:string }
export interface ObservePorts {
  native(binding:ServeBinding):Promise<NativeView|null>;
  probe(binding:ServeBinding,root:string):Promise<PublicProbe|null>;
  audit(binding:ServeBinding,probe:PublicProbe):Promise<readonly AuditHit[]|null>;
}
