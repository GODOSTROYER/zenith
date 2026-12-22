import type {ServeBinding} from "@/lib/beta/trusted-release/types";
import {view} from "./fixtures";
export function nativeCommandRows(b:ServeBinding){
 const t=b.target,i=b.ingress,v=view(b),task=v.targets[0],service=t.serviceArn.split("/").at(-1)!,den="arn:aws:elasticloadbalancing:"+t.region+":"+t.accountId+":listener-rule/app/site/default";
 return {
 DescribeServicesCommand:{services:[{serviceName:service,serviceArn:t.serviceArn,clusterArn:t.clusterArn,status:"ACTIVE",taskDefinition:t.taskDefinitionArn,schedulingStrategy:"REPLICA",deploymentController:{type:"ECS"},
 desiredCount:1,runningCount:1,pendingCount:0,deployments:[{id:t.primaryDeploymentId,status:"PRIMARY",rolloutState:"COMPLETED",taskDefinition:t.taskDefinitionArn,runningCount:1,pendingCount:0}],loadBalancers:[{targetGroupArn:t.targetGroupArn,containerName:t.containerName,containerPort:t.port}]}]},
 DescribeTaskDefinitionCommand:{taskDefinition:{taskDefinitionArn:t.taskDefinitionArn,status:"ACTIVE",networkMode:"awsvpc",requiresCompatibilities:["FARGATE"],containerDefinitions:[{name:t.containerName,image:t.repositoryUri+"@"+t.imageDigest,portMappings:[{containerPort:t.port}],logConfiguration:{logDriver:"awslogs",options:{"awslogs-region":t.region,"awslogs-stream-prefix":"site","awslogs-group":"/test/site"}}}]}},
 DescribeLoadBalancersCommand:{LoadBalancers:[{LoadBalancerArn:i.lbArn,Type:"application",Scheme:"internet-facing",State:{Code:"active"},DNSName:"sample.us-east-1.elb.amazonaws.com",VpcId:"vpc-test"}]},
 DescribeListenersCommand:{Listeners:[{ListenerArn:i.listenerArn,LoadBalancerArn:i.lbArn,Port:443,Protocol:"HTTPS",Certificates:[{CertificateArn:i.certificateArn}]}]},
 DescribeRulesCommand:{Rules:[{RuleArn:i.ruleArn,IsDefault:false,Priority:"15",Actions:[{Type:"forward",TargetGroupArn:t.targetGroupArn}],Conditions:[{Field:"host-header",HostHeaderConfig:{Values:[i.host]}}]},
 {RuleArn:den,IsDefault:true,Actions:[{Type:"fixed-response",FixedResponseConfig:{StatusCode:"404"}}]}]},
 DescribeTargetGroupsCommand:{TargetGroups:[{TargetGroupArn:t.targetGroupArn,TargetType:"ip",VpcId:"vpc-test",LoadBalancerArns:[i.lbArn]}]},
 DescribeTargetHealthCommand:{TargetHealthDescriptions:[{Target:{Id:task.ip,Port:t.port},TargetHealth:{State:"healthy"}}]},
 DescribeLoadBalancerAttributesCommand:{Attributes:[{Key:"access_logs.s3.enabled",Value:"true"},{Key:"access_logs.s3.bucket",Value:i.logBucket},{Key:"access_logs.s3.prefix",Value:i.logPrefix}]},
 ListTasksCommand:{taskArns:[task.arn]},DescribeTasksCommand:{tasks:[{taskArn:task.arn,clusterArn:t.clusterArn,group:"service:"+service,startedBy:t.primaryDeploymentId,launchType:"FARGATE",desiredStatus:"RUNNING",lastStatus:"RUNNING",taskDefinitionArn:t.taskDefinitionArn,
 attachments:[{type:"ElasticNetworkInterface",status:"ATTACHED",details:[{name:"privateIPv4Address",value:task.ip}]}],
 containers:[{name:t.containerName,lastStatus:"RUNNING",imageDigest:t.imageDigest,image:t.repositoryUri+"@"+t.imageDigest,networkInterfaces:[{privateIpv4Address:task.ip}]}]}]}};
}
