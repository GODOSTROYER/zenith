/** Joins a bounded read-only inspector batch. No SDK client, default credentials, provider access or public status here. */
import { z } from "zod";
import { matchesProjection, type ManagedRuntimePlan } from "./plan";

// The adapter retains EVERY effective security-relevant task/service field and permission. It may
// discard provider-generated diagnostic/tag timestamps, never role, command, environment, mounts,
// networking, identity, digest or registry settings. Unknown or truncated security data is refused.
const row = z.record(z.string(), z.unknown()).refine(v => Object.keys(v).length <= 50);
const one = z.array(row).length(1);
const schema = z.strictObject({
  taskDefinitions:one, services:one, tasks:one, repositories:one, images:one, securityGroupRules:z.array(row).max(8),
  // These are independently normalized, complete collections from IAM/VPC/ECR/Logs inspectors,
  // NOT fields from a user-supplied plan, an operator checkbox or a service's own health response.
  networkBoundary:z.unknown(), identityBoundary:z.unknown(), retentionBoundary:z.unknown(), logBoundary:z.unknown(),
});
export function verifyAwsRuntimeReadback(plan: ManagedRuntimePlan, projection: unknown, registeredArn?: string, serviceArn?: string): boolean {
  const parsed = schema.safeParse(projection);
  if (!parsed.success || !registeredArn || !serviceArn) return false;
  const v = parsed.data;
  const family = plan.taskDefinition.family;
  const prefix = `arn:aws:ecs:${plan.region}:${plan.account}:task-definition/${family}:`;
  if (!registeredArn.startsWith(prefix) || !/^[1-9][0-9]{0,8}$/.exec(registeredArn.slice(prefix.length)) ||
      registeredArn !== serviceArn || registeredArn.trim() !== registeredArn) return false;
  const task = v.taskDefinitions[0], service = v.services[0], repo = v.repositories[0], image = v.images[0];
  const serviceResource = `arn:aws:ecs:${plan.region}:${plan.account}:service/zenith-beta-managed/${family}`;
  const taskResource = `arn:aws:ecs:${plan.region}:${plan.account}:task/zenith-beta-managed/`;
  const running = v.tasks[0], arn = running.taskArn;
  if (typeof arn !== "string" || !arn.startsWith(taskResource) || arn.length !== taskResource.length+32 || !/^[a-f0-9]{32}$/.test(arn.slice(taskResource.length))) return false;
  if (!matchesProjection({ taskDefinitionArn:registeredArn, status:"ACTIVE", ...plan.taskDefinition },task) ||
      !matchesProjection({ serviceArn:serviceResource,taskDefinition:serviceArn,status:"ACTIVE",runningCount:1,pendingCount:0,...plan.serviceTemplate,
        deployments:[{status:"PRIMARY",rolloutState:"COMPLETED",taskDefinition:registeredArn,desiredCount:1,runningCount:1,pendingCount:0}] },service) ||
      !matchesProjection({taskArn:arn,clusterArn:plan.serviceTemplate.cluster,taskDefinitionArn:registeredArn,group:`service:${family}`,launchType:"FARGATE",
        platformVersion:plan.serviceTemplate.platformVersion,lastStatus:"RUNNING",containers:[{name:"web",lastStatus:"RUNNING",
        image:plan.taskDefinition.containerDefinitions[0].image,imageDigest:plan.registry.currentDigest}]},running)) return false;
  if (!matchesProjection({ repositoryArn:plan.registry.repositoryArn, repositoryName:plan.registry.repositoryName,
      registryId:plan.account, imageTagMutability:"IMMUTABLE",imageScanningConfiguration:{scanOnPush:true} }, repo) ||
      !matchesProjection({ registryId:plan.account, repositoryName:plan.registry.repositoryName,imageDigest:plan.registry.currentDigest },image)) return false;
  const n=plan.network;
  const rules=[
    { GroupId:n.applicationGroup, IsEgress:false, IpProtocol:"tcp",FromPort:n.ingress[0].port,ToPort:n.ingress[0].port,ReferencedGroupInfo:{GroupId:n.ingress[0].fromSecurityGroup,UserId:plan.account} },
    { GroupId:n.applicationGroup, IsEgress:true,IpProtocol:"tcp",FromPort:443,ToPort:443,ReferencedGroupInfo:{GroupId:n.egress[0].toSecurityGroup,UserId:plan.account} },
    { GroupId:n.applicationGroup,IsEgress:true,IpProtocol:"tcp",FromPort:443,ToPort:443,PrefixListId:n.egress[1].toPrefixList },
  ];
  if (v.securityGroupRules.length!==rules.length || !rules.every(r=>v.securityGroupRules.filter(actual=>matchesProjection(r,actual)).length===1)) return false;
  return matchesProjection({vpcId:n.vpcId,subnets:plan.serviceTemplate.networkConfiguration.awsvpcConfiguration.subnets,
    publicIp:false, defaultInternetRoute:false,allowIpv6Internet:false,twoDistinctAvailabilityZones:true,
    requiredPrivateEndpoints:n.requiredPrivateEndpoints,s3GatewayScope:n.s3GatewayScope,applicationEgress:n.applicationEgress,
    ingressLoadBalancerOnly:true},v.networkBoundary) && matchesProjection(plan.identities,v.identityBoundary) &&
    matchesProjection({lifecycleExpiration:"none",deletion:"retention-aware-operator-only"},v.retentionBoundary) &&
    matchesProjection(plan.logging,v.logBoundary);
}
