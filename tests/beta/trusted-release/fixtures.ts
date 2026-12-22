import type {ServeBinding,NativeView,ObservePorts} from "@/lib/beta/trusted-release/types";
import {digest} from "@/lib/controlplane/digest";
export const baseMs=Date.parse("2026-12-22T12:00:00Z"),now=()=>baseMs;
const acct="123456789012",r="us-east-1",ecs="arn:aws:ecs:"+r+":"+acct+":",alb="arn:aws:elasticloadbalancing:"+r+":"+acct+":",lb="app/zenith/1234567890abcdef",li=lb+"/1111111111111111",tg=alb+"targetgroup/site/1111111122222222";
export function binding(mode:ServeBinding["claim"]["mode"]="customer-owned"):ServeBinding{
 const until=new Date(baseMs+1800000).toISOString(),image="sha256:"+digest("real OCI bytes");
 return {claim:{workspaceId:"w",projectId:"p",environmentId:"e",operationId:"op-1",deploymentId:"d-1",revisionId:"r-2",stage:"verify",mode,generation:5,claimId:"12345678-1234-4123-8123-123456789abc",operationFence:7,
 reviewDigest:digest("review"),sourceDigest:digest("source"),targetDigest:digest("target"),requirementsDigest:digest("requirements"),configDigest:digest("cfg"),secretSetDigest:digest("versions"),policyDigest:digest("policy"),providerPolicyDigest:digest("provider"),validUntil:until,previousRevisionId:"r-1",artifactDigest:image},
 target:{mode,accountId:acct,region:r,clusterArn:ecs+"cluster/site",serviceArn:ecs+"service/site/app",taskDefinitionArn:ecs+"task-definition/app:8",primaryDeploymentId:"ecs-svc/123456",targetGroupArn:tg,containerName:"web",port:8080,runtimeLogs:{group:"/test/site",streamPrefix:"site"},repositoryUri:acct+".dkr.ecr."+r+".amazonaws.com/site",imageDigest:image},
 ingress:{generation:1,host:"site.example.test",path:"/health",lbArn:alb+"loadbalancer/"+lb,listenerArn:alb+"listener/"+li,ruleArn:alb+"listener-rule/"+li+"/2222222222222222",
 certificateArn:"arn:aws:acm:"+r+":"+acct+":certificate/00112233-4455-4677-8899-111111111111",targetGroupArn:tg,logBucket:"central-audit-sink",logOwner:"234567890123",logPrefix:"zenith/ingress",region:r,observerRoleId:"AROA1234567890123456",observerRoleArn:"arn:aws:iam::"+acct+":role/zenith-observer",validUntil:until}};
}
export function view(b:ServeBinding):NativeView {return {taskDefinitionArn:b.target.taskDefinitionArn,deploymentId:b.target.primaryDeploymentId,desired:1,rulePriority:15,
 targets:[{arn:b.target.clusterArn.replace(":cluster/",":task/")+"/0123456789abcdef",ip:"10.0.12.55",port:b.target.port,stream:{group:"/test/site",name:"web/web/0123456789abcdef"}}]};}
export function ports(b:ServeBinding):ObservePorts {return {native:async()=>view(b),probe:async(_b,root)=>({root,at:new Date(baseMs).toISOString(),expiresAt:new Date(baseMs+20*86400000).toISOString(),ip:"8.8.8.8",status:200}),
 audit:async(_b,p)=>[{root:p.root,at:p.at,ip:view(b).targets[0].ip,port:b.target.port,rulePriority:15}]};}
