import {DescribeServicesCommand, DescribeTasksCommand, ListTasksCommand, DescribeTaskDefinitionCommand, type ECSClient} from "@aws-sdk/client-ecs";
import {DescribeLoadBalancersCommand, DescribeListenersCommand, DescribeRulesCommand, DescribeTargetGroupsCommand, DescribeTargetHealthCommand, DescribeLoadBalancerAttributesCommand, type ElasticLoadBalancingV2Client} from "@aws-sdk/client-elastic-load-balancing-v2";
import {lookup} from "node:dns/promises";
import {isIPv4} from "node:net";
import {createSafeProber,httpsTransport,isPublicAddress} from "@/lib/execution/prober";
import type {ServeBinding,NativeView,TaskFact,PublicProbe} from "./types";

const single=<T>(items:readonly T[]|undefined)=>items?.length===1?items[0]:null;
function soleForward(actions:{Type?:string;TargetGroupArn?:string;ForwardConfig?:{TargetGroups?:{TargetGroupArn?:string;Weight?:number}[];TargetGroupStickinessConfig?:{Enabled?:boolean}}}[]|undefined,arn:string){
 const a=single(actions); if(!a||a.Type!=="forward"||a.TargetGroupArn&&a.TargetGroupArn!==arn||a.ForwardConfig?.TargetGroupStickinessConfig?.Enabled)return false;
 const targets=a.ForwardConfig?.TargetGroups;if(!targets)return a.TargetGroupArn===arn;
 const t=single(targets);return !!t&&t.TargetGroupArn===arn&&(t.Weight===undefined||t.Weight>0);
}
export async function readAwsNativeView(ecs:ECSClient,elb:ElasticLoadBalancingV2Client,b:Pick<ServeBinding,"target"|"ingress">):Promise<NativeView|null>{
 try{
  const t=b.target,p=b.ingress;
  const [sr,dr,lr,ir,rr,gr,hr,ar]=await Promise.all([
   ecs.send(new DescribeServicesCommand({cluster:t.clusterArn,services:[t.serviceArn]})),
   ecs.send(new DescribeTaskDefinitionCommand({taskDefinition:t.taskDefinitionArn})),
   elb.send(new DescribeLoadBalancersCommand({LoadBalancerArns:[p.lbArn]})),
   elb.send(new DescribeListenersCommand({ListenerArns:[p.listenerArn]})),
   elb.send(new DescribeRulesCommand({ListenerArn:p.listenerArn,PageSize:100})),
   elb.send(new DescribeTargetGroupsCommand({TargetGroupArns:[t.targetGroupArn]})),
   elb.send(new DescribeTargetHealthCommand({TargetGroupArn:t.targetGroupArn})),
   elb.send(new DescribeLoadBalancerAttributesCommand({LoadBalancerArn:p.lbArn}))
  ]);
  const s=single(sr.services),def=dr.taskDefinition,lb=single(lr.LoadBalancers),li=single(ir.Listeners),grp=single(gr.TargetGroups);
  const a=new Map(ar.Attributes?.map(x=>[x.Key,x.Value]));
  if(sr.failures?.length||!s||s.serviceArn!==t.serviceArn||s.clusterArn!==t.clusterArn||s.status!=="ACTIVE"||s.taskDefinition!==t.taskDefinitionArn||s.schedulingStrategy!=="REPLICA"||s.deploymentController?.type!=="ECS"||
    !s.desiredCount||s.desiredCount>16||s.runningCount!==s.desiredCount||s.pendingCount!==0)return null;
  const primary=single(s.deployments),attached=single(s.loadBalancers);
  // Single deployment and no draining/drifted targets: this private beta excludes weighted, blue/green and mixed traffic.
  if(!primary||primary.id!==t.primaryDeploymentId||primary.status!=="PRIMARY"||primary.rolloutState!=="COMPLETED"||primary.taskDefinition!==t.taskDefinitionArn||
    primary.runningCount!==s.desiredCount||primary.pendingCount!==0||!attached||attached.targetGroupArn!==t.targetGroupArn||attached.containerName!==t.containerName||attached.containerPort!==t.port)return null;
  const declared=single(def?.containerDefinitions);
  if(!def||def.taskDefinitionArn!==t.taskDefinitionArn||def.status!=="ACTIVE"||def.networkMode!=="awsvpc"||!def.requiresCompatibilities?.includes("FARGATE")||
   (def.runtimePlatform?.cpuArchitecture??"X86_64")!=="X86_64"||(def.runtimePlatform?.operatingSystemFamily??"LINUX")!=="LINUX"||!declared||declared.name!==t.containerName||declared.image!==t.repositoryUri+"@"+t.imageDigest||
   !declared.portMappings?.some(x=>x.containerPort===t.port&&(x.protocol??"tcp")==="tcp"))return null;
  if(!lb||lb.LoadBalancerArn!==p.lbArn||lb.Type!=="application"||lb.Scheme!=="internet-facing"||lb.State?.Code!=="active"||!lb.DNSName||
    !li||li.ListenerArn!==p.listenerArn||li.LoadBalancerArn!==p.lbArn||li.Port!==443||li.Protocol!=="HTTPS"||single(li.Certificates)?.CertificateArn!==p.certificateArn||
    !grp||grp.TargetGroupArn!==t.targetGroupArn||grp.TargetType!=="ip"||grp.VpcId!==lb.VpcId||single(grp.LoadBalancerArns)!==p.lbArn||rr.NextMarker||
    a.get("access_logs.s3.enabled")!=="true"||a.get("access_logs.s3.bucket")!==p.logBucket||a.get("access_logs.s3.prefix")!==p.logPrefix)return null;
  const r=single(rr.Rules?.filter(x=>x.RuleArn===p.ruleArn));const priority=Number(r?.Priority);
  if(!r||r.IsDefault||!Number.isInteger(priority)||priority<1||priority>50000||!soleForward(r.Actions,t.targetGroupArn))return null;
  const cond=single(r.Conditions);
  if(!cond||cond.Field!=="host-header"||single(cond.HostHeaderConfig?.Values??cond.Values)!==p.host||cond.HostHeaderConfig?.RegexValues?.length||r.Transforms?.length)return null;
  for(const other of rr.Rules??[]){
   if(other.RuleArn===p.ruleArn)continue;
   if(other.IsDefault){const a=single(other.Actions);if(a?.Type!=="fixed-response"||!/^[45]\d\d$/.test(a.FixedResponseConfig?.StatusCode??""))return null;continue;}
   const host=single(other.Conditions),values=host?.HostHeaderConfig?.Values??host?.Values;
   if(!values?.length||host?.Field!=="host-header"||host.HostHeaderConfig?.RegexValues?.length||values.some(h=>!/^[a-z0-9.-]+$/.test(h)||h===p.host)||other.Transforms?.length)return null;
  }
  const listed=await ecs.send(new ListTasksCommand({cluster:t.clusterArn,serviceName:s.serviceName,desiredStatus:"RUNNING",maxResults:100}));
  if(!s.serviceName||listed.nextToken||listed.taskArns?.length!==s.desiredCount||new Set(listed.taskArns).size!==s.desiredCount)return null;
  const tasks=await ecs.send(new DescribeTasksCommand({cluster:t.clusterArn,tasks:listed.taskArns}));
  if(tasks.failures?.length||tasks.tasks?.length!==s.desiredCount)return null;
  const views:TaskFact[]=[]; const opts=declared.logConfiguration?.options;
  for(const task of tasks.tasks){
   const con=single(task.containers),eni=single(task.attachments?.filter(x=>x.type==="ElasticNetworkInterface"&&x.status==="ATTACHED")),ip=single(eni?.details?.filter(d=>d.name==="privateIPv4Address"))?.value;
   if(!task.taskArn||!listed.taskArns?.includes(task.taskArn)||task.clusterArn!==t.clusterArn||task.group!=="service:"+s.serviceName||task.startedBy!==t.primaryDeploymentId||task.launchType!=="FARGATE"||
    task.lastStatus!=="RUNNING"||task.desiredStatus!=="RUNNING"||task.taskDefinitionArn!==t.taskDefinitionArn||!ip||!isIPv4(ip)||
    !con||con.name!==t.containerName||con.lastStatus!=="RUNNING"||con.imageDigest!==t.imageDigest||con.image!==declared.image||single(con.networkInterfaces)?.privateIpv4Address!==ip)return null;
   const group=opts?.["awslogs-group"],prefix=opts?.["awslogs-stream-prefix"],id=task.taskArn.split("/").at(-1);
   const stream=t.runtimeLogs?.group===group&&t.runtimeLogs?.streamPrefix===prefix&&declared.logConfiguration?.logDriver==="awslogs"&&opts?.["awslogs-region"]===t.region&&group&&prefix&&id&&/^[A-Za-z0-9/._-]{1,200}$/.test(group)&&/^[\w.-]{1,80}$/.test(prefix)?{group,name:prefix+"/"+t.containerName+"/"+id}:undefined;
   views.push({arn:task.taskArn,ip,port:t.port,...(stream?{stream}:{})});
  }
  const targets=hr.TargetHealthDescriptions;if(!targets||targets.length!==views.length||new Set(targets.map(h=>h.Target?.Id)).size!==views.length||targets.some(h=>h.TargetHealth?.State!=="healthy"||h.Target?.Port!==t.port||!views.some(v=>v.ip===h.Target?.Id)))return null;
  return {desired:s.desiredCount,deploymentId:t.primaryDeploymentId,taskDefinitionArn:t.taskDefinitionArn,rulePriority:priority,targets:views};
 }catch{return null;}
}
/** Conventional HTTPS from the worker, pinned to an address also named by the enrolled ALB's authenticated DNS name. */
export async function probeAwsIngress(elb:ElasticLoadBalancingV2Client,b:ServeBinding,root:string):Promise<PublicProbe|null>{
 try{
  if(!/^1-[0-9a-f]{8}-[0-9a-f]{24}$/.test(root))return null;
  const p=b.ingress,lb=single((await elb.send(new DescribeLoadBalancersCommand({LoadBalancerArns:[p.lbArn]}))).LoadBalancers);
  if(lb?.LoadBalancerArn!==p.lbArn||!lb.DNSName||!lb.DNSName.endsWith(".elb.amazonaws.com")&&!lb.DNSName.endsWith(".elb."+b.target.region+".amazonaws.com"))return null;
  const dns=await lookup(lb.DNSName,{all:true,verbatim:true}); if(!dns.length||dns.some(x=>!isPublicAddress(x.address)))return null;
  const allowed=new Set(dns.map(x=>x.address));
  const response=await createSafeProber({transport:httpsTransport({albTraceRoot:root}),isAllowedAddress:ip=>isPublicAddress(ip)&&allowed.has(ip)}).probe({host:p.host,path:p.path,allowedHosts:new Set([p.host])});
  if(response.outcome!=="responded"||response.status!==200||!response.address||!response.tlsExpiresAt)return null;
  return {root,at:new Date().toISOString(),status:response.status,ip:response.address,expiresAt:response.tlsExpiresAt};
 }catch{return null;}
}
