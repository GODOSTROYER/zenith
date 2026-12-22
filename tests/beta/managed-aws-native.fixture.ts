/** Independently authored synthetic AWS record shape. This never copies or calls the policy compiler or an AWS provider. */
import { digest } from "@/lib/controlplane/digest";
import type { managedWorkloadFixture } from "./managed-aws-workload.fixture";
type F = Awaited<ReturnType<typeof managedWorkloadFixture>>;
export function managedNativeSnapshot(f:F) {
  const a=f.a, account="222222222222",region="ap-south-1";
  const tenant=digest(["zenith.managed-aws.tenant.v1",a.scope]).slice(0,32);
  const family="zm-"+tenant, role="arn:aws:iam::"+account+":role/zenith-beta/"+tenant+"/ecs-execution";
  const group="/zenith-beta/"+tenant+"/web",repo="zenith-beta/"+tenant+"/web",rr="arn:aws:ecr:"+region+":"+account+":repository/"+repo;
  const arn="arn:aws:ecs:"+region+":"+account+":task-definition/"+family+":17";
  const targetGroupArn=`arn:aws:elasticloadbalancing:${region}:${account}:targetgroup/zm-${tenant.slice(0,24)}/${a.network.targetGroupId}`;
  const native={
    taskDefinitions:[{taskDefinitionArn:arn,status:"ACTIVE",family,networkMode:"awsvpc",requiresCompatibilities:["FARGATE"],cpu:"256",memory:"512",
      runtimePlatform:{cpuArchitecture:"X86_64",operatingSystemFamily:"LINUX"},executionRoleArn:role,volumes:[],
      containerDefinitions:[{name:"web",image:account+".dkr.ecr."+region+".amazonaws.com/"+repo+"@"+f.pub.imageDigest,essential:true,user:"10001:10001",
        readonlyRootFilesystem:true,privileged:false,linuxParameters:{capabilities:{drop:["ALL"]}},portMappings:[{containerPort:8080,protocol:"tcp"}],
        mountPoints:[],environment:[],secrets:[{name:"DATABASE_URL",valueFrom:f.grants.secrets[0].arn+":::"+f.grants.secrets[0].version}],
        logConfiguration:{logDriver:"awslogs",options:{"awslogs-group":group,"awslogs-region":region,"awslogs-stream-prefix":"web",mode:"non-blocking","max-buffer-size":"1m"}}}]}],
    tasks:[{taskArn:`arn:aws:ecs:${region}:${account}:task/zenith-beta-managed/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa`,clusterArn:`arn:aws:ecs:${region}:${account}:cluster/zenith-beta-managed`,
      taskDefinitionArn:arn,group:"service:"+family,launchType:"FARGATE",platformVersion:"1.4.0",lastStatus:"RUNNING",containers:[{name:"web",lastStatus:"RUNNING",
        image:account+".dkr.ecr."+region+".amazonaws.com/"+repo+"@"+f.pub.imageDigest,imageDigest:f.pub.imageDigest}]}],
    services:[{serviceArn:`arn:aws:ecs:${region}:${account}:service/zenith-beta-managed/${family}`,taskDefinition:arn,status:"ACTIVE",runningCount:1,pendingCount:0,
      deployments:[{status:"PRIMARY",rolloutState:"COMPLETED",taskDefinition:arn,desiredCount:1,runningCount:1,pendingCount:0}],
      serviceName:family,cluster:`arn:aws:ecs:${region}:${account}:cluster/zenith-beta-managed`,launchType:"FARGATE",platformVersion:"1.4.0",
      desiredCount:1,enableExecuteCommand:false,deploymentConfiguration:{minimumHealthyPercent:100,maximumPercent:200,deploymentCircuitBreaker:{enable:true,rollback:true}},
      networkConfiguration:{awsvpcConfiguration:{subnets:[a.network.subnetA,a.network.subnetB].sort(),securityGroups:[a.network.appSg],assignPublicIp:"DISABLED"}},
      loadBalancers:[{targetGroupArn,containerName:"web",containerPort:8080}]}],
    repositories:[{repositoryArn:rr,repositoryName:repo,registryId:account,imageTagMutability:"IMMUTABLE",imageScanningConfiguration:{scanOnPush:true}}],
    images:[{registryId:account,repositoryName:repo,imageDigest:f.pub.imageDigest}],
    securityGroupRules:[{GroupId:a.network.appSg,IsEgress:true,IpProtocol:"tcp",FromPort:443,ToPort:443,PrefixListId:a.network.s3PrefixList},
      {GroupId:a.network.appSg,IsEgress:false,IpProtocol:"tcp",FromPort:8080,ToPort:8080,ReferencedGroupInfo:{GroupId:a.network.ingressSg,UserId:account}},
      {GroupId:a.network.appSg,IsEgress:true,IpProtocol:"tcp",FromPort:443,ToPort:443,ReferencedGroupInfo:{GroupId:a.network.endpointSg,UserId:account}}],
    networkBoundary:{vpcId:a.network.vpcId,subnets:[a.network.subnetA,a.network.subnetB].sort(),publicIp:false,defaultInternetRoute:false,allowIpv6Internet:false,
      twoDistinctAvailabilityZones:true,requiredPrivateEndpoints:["ecr.api","ecr.dkr","logs","secretsmanager"],s3GatewayScope:"region-ecr-layer-bucket-only",
      applicationEgress:"no-general-internet",ingressLoadBalancerOnly:true},
    identityBoundary:{taskRole:null,executionRole:role,executionStatements:[{actions:["ecr:GetAuthorizationToken"],resources:["*"]},
      {actions:["ecr:BatchCheckLayerAvailability","ecr:BatchGetImage","ecr:GetDownloadUrlForLayer"],resources:[rr]},
      {actions:["logs:CreateLogStream","logs:PutLogEvents"],resources:[`arn:aws:logs:${region}:${account}:log-group:${group}:log-stream:web/web/*`]},
      {actions:["secretsmanager:GetSecretValue"],resources:[f.grants.secrets[0].arn]}],
      registryPublisher:"arn:aws:iam::"+account+":role/zenith-beta/"+tenant+"/publisher",
      executionTrust:{service:"ecs-tasks.amazonaws.com",sourceAccount:account,sourceRegion:region},
      publisherStatements:[{actions:["ecr:GetAuthorizationToken"],resources:["*"]},
        {actions:["ecr:BatchCheckLayerAvailability","ecr:CompleteLayerUpload","ecr:InitiateLayerUpload","ecr:PutImage","ecr:UploadLayerPart"],resources:[rr]}],execSession:false},
    retentionBoundary:{lifecycleExpiration:"none",deletion:"retention-aware-operator-only"},logBoundary:{group,retentionDays:7},
  };
  return {...f.key, readAt:f.at,validUntil:f.until,policyDigest:f.w.digest,job:f.build.job,source:"aws-workload-inspector",
    projection:native,registeredTaskDefinitionArn:arn,serviceTaskDefinitionArn:arn};
}
