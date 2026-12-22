/** Customer-native SDK boundary only. No AWS client, credentials, HTTP, database or Temporal worker.
 * The service can change between a review, the fenced write, and readback; a prior clean GET is not a grant. */
import {describe, expect, it} from 'vitest';
import {DescribeServicesCommand, UpdateServiceCommand, type Deployment, type Service} from '@aws-sdk/client-ecs';
import {readService, sendRollout, type NativeWire, type OpenNative, type Query} from '@/lib/beta/customer-execution/native';
import type {CustomerExecutionPolicy} from '@/lib/beta/customer-execution/policy';
import {customerObservers} from '@/lib/beta/customer-execution/attestation';
import {syntheticCustomerExecutionProfile} from '../../_support/customer-execution-fixtures';

const account='333333333333',region='ap-south-1';
const base=syntheticCustomerExecutionProfile(account,region,'fixture-connection');
const resource=(type:string,name:string)=>`arn:aws:ecs:${region}:${account}:${type}/${name}`;
const p:CustomerExecutionPolicy={...base,region,mode:'oidc_web_identity',scope:{workspaceId:'test-work',projectId:'project-one',environmentId:'staging'},
  generation:1,digest:'a'.repeat(64),targetDigest:'b'.repeat(64),validUntil:'2099-01-01T00:00:00.000Z',
  repositoryArn:`arn:aws:ecr:${region}:${account}:repository/${base.repositoryName}`,repositoryUri:`${account}.dkr.ecr.${region}.amazonaws.com/${base.repositoryName}`,
  builderProfile:'customer.aws.nitro-rootless.v1',isolation:{...base.isolation,maxSeconds:300,maxVcpu:1,memoryMiB:1024},
  observers:customerObservers.parse(base.observers),subnets:[base.subnets[0],base.subnets[1]],cpu:256,memory:512,
  clusterArn:resource('cluster',base.cluster),serviceArn:resource('service',base.cluster+'/'+base.service),familyArn:resource('task-definition',base.taskFamily)};
const old=p.familyArn+':1',next=p.familyArn+':2',primary='ecs-svc/12345678901234567';
const tags={'zenith:workspace':'test-work','zenith:project':'project-one','zenith:environment':'staging'};
const expected={taskDefinitionArn:old,primaryDeploymentId:primary,tags};
const network=()=>({awsvpcConfiguration:{assignPublicIp:'DISABLED' as const,subnets:[...p.subnets],securityGroups:[p.securityGroup]}});
function clean(arn=old):Service{
  const deployment:Deployment={id:primary,status:'PRIMARY',taskDefinition:arn,desiredCount:1,runningCount:1,pendingCount:0,
    launchType:'FARGATE',platformFamily:'Linux',platformVersion:'1.4.0',networkConfiguration:network(),rolloutState:'COMPLETED'};
  return {status:'ACTIVE',serviceArn:p.serviceArn,serviceName:p.service,clusterArn:p.clusterArn,launchType:'FARGATE',platformVersion:'1.4.0',
    taskDefinition:arn,desiredCount:1,runningCount:1,pendingCount:0,schedulingStrategy:'REPLICA',enableExecuteCommand:false,
    deploymentController:{type:'ECS'},deploymentConfiguration:{maximumPercent:200,minimumHealthyPercent:100,deploymentCircuitBreaker:{enable:true,rollback:true}},
    networkConfiguration:network(),loadBalancers:[{targetGroupArn:p.targetGroupArn,containerName:p.containerName,containerPort:p.port}],deployments:[deployment],
    tags:Object.entries(tags).map(([key,value])=>({key,value}))};
}
function replay(services:Service[]){
  let reads=0;
  const updates:UpdateServiceCommand['input'][]=[];
  const wire:OpenNative=async(kind,arn,perform)=>{
    const send=async(q:Query)=>{
      if(q instanceof DescribeServicesCommand){
        expect(kind).toBe('service-read');expect(arn).toBeNull();
        expect(q.input).toEqual({cluster:p.clusterArn,services:[p.serviceArn],include:['TAGS']});
        const service=services[reads++];if(!service)throw new Error('Unexpected fixture read');
        return {services:[structuredClone(service)],failures:[], $metadata:{}};
      }
      if(q instanceof UpdateServiceCommand){
        expect(kind).toBe('rollout');expect(arn).toBe(next);
        updates.push({...q.input});return {$metadata:{}};
      }
      throw new Error('Unexpected command to the in-process ECS boundary');
    };
    return perform(send as NativeWire);
  };
  return {wire,updates,reads:()=>reads};
}
type Drift={name:string;change:(s:Service)=>void};
const lattice={roleArn:`arn:aws:iam::${account}:role/FixtureLattice`,targetGroupArn:`arn:aws:vpc-lattice:${region}:${account}:targetgroup/tg-aaaaaaaaaaaaaaaaa`,portName:'web'};
const disk={name:'unexpected-storage',managedEBSVolume:{roleArn:`arn:aws:iam::${account}:role/FixtureStorage`,sizeInGiB:8}};
const attachments:{name:string;shape:Partial<Deployment>}[]=[
  {name:'Service Connect enabled',shape:{serviceConnectConfiguration:{enabled:true,namespace:'unexpected.fixture'}}},
  {name:'Service Connect resources without the enabled bit',shape:{serviceConnectResources:[{discoveryName:'unexpected'}]}},
  {name:'VPC Lattice second ingress',shape:{vpcLatticeConfigurations:[lattice]}},
  {name:'managed volume',shape:{volumeConfigurations:[disk]}},
];
const drifts:Drift[]=[
  ...attachments.flatMap(({name,shape})=>[
    {name:'primary '+name,change:(s:Service)=>{Object.assign(s.deployments![0],shape);}},
    {name:'other active deployment '+name,change:(s:Service)=>{s.deployments!.push({...s.deployments![0],id:'ecs-svc/87654321098765432',status:'ACTIVE',taskDefinition:p.familyArn+':3',...shape});}},
  ]),
  {name:'deployment subnet differs from service network',change:s=>{s.deployments![0].networkConfiguration={awsvpcConfiguration:{...network().awsvpcConfiguration,subnets:['subnet-00000000000000000']}};}},
  {name:'unexpected public IP on deployment',change:s=>{s.deployments![0].networkConfiguration={awsvpcConfiguration:{...network().awsvpcConfiguration,assignPublicIp:'ENABLED'}};}},
  {name:'canary traffic policy',change:s=>{s.deploymentConfiguration!.strategy='CANARY';s.deploymentConfiguration!.canaryConfiguration={canaryPercent:10,canaryBakeTimeInMinutes:2};}},
  {name:'additional load balancer',change:s=>{s.loadBalancers!.push({...s.loadBalancers![0],targetGroupArn:p.targetGroupArn+'2'});}},
  {name:'alternate target on existing load balancer',change:s=>{s.loadBalancers![0].advancedConfiguration={alternateTargetGroupArn:p.targetGroupArn+'2'};}},
  {name:'primary task no longer matches service task',change:s=>{s.deployments![0].taskDefinition=p.familyArn+':9';}},
];
describe('BYOC ECS drift fence, using real SDK commands and no external calls',()=>{
  it('sends one exact service update only after a fresh, scoped, single-primary read',async()=>{
    const ok=replay([clean(),clean(),clean(next)]);
    expect(await readService(p,ok.wire)).not.toBeNull();
    expect(await sendRollout(p,ok.wire,next,expected)).toBe(true);
    expect(ok.updates).toEqual([{cluster:p.clusterArn,service:p.serviceArn,taskDefinition:next}]);
    expect((await readService(p,ok.wire))?.taskDefinition).toBe(next);
    expect(ok.reads()).toBe(3);
  });
  it.each(drifts)('withdraws before any update on $name, even following a clean read',async({change})=>{
    const altered=clean();change(altered);
    const io=replay([clean(),altered,altered]);
    expect(await readService(p,io.wire)).not.toBeNull();
    expect(await sendRollout(p,io.wire,next,expected)).toBe(false);
    expect(await readService(p,io.wire)).toBeNull();
    expect(io.updates).toEqual([]);
  });
  it.each(['task definition','primary deployment','workspace tag'])('rejects a still well-formed service with changed %s',async(field)=>{
    const s=clean();
    if(field==='task definition'){s.taskDefinition=p.familyArn+':3';s.deployments![0].taskDefinition=s.taskDefinition;}
    if(field==='primary deployment')s.deployments![0].id='ecs-svc/87654321098765432';
    if(field==='workspace tag')s.tags=s.tags?.map(t=>t.key==='zenith:workspace'?{...t,value:'another-workspace'}:t);
    const io=replay([s]);expect(await sendRollout(p,io.wire,next,expected)).toBe(false);expect(io.updates).toEqual([]);
  });
  it('does not confuse a write acknowledgement with clean post-rollout evidence',async()=>{
    const altered=clean(next);altered.deployments![0].vpcLatticeConfigurations=[lattice];
    const io=replay([clean(),altered]);
    expect(await sendRollout(p,io.wire,next,expected)).toBe(true);
    expect(io.updates).toHaveLength(1);
    expect(await readService(p,io.wire)).toBeNull();
    expect(io.updates).toHaveLength(1);
  });
});
