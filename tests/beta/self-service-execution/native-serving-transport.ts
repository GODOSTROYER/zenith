/** All network below is substituted at the SDK/socket boundary. SQL authority,
 * foreign keys, readback correlation, reports, stage settlement and release CAS
 * are the unmodified implementation. This is NOT a successful live TLS/AWS test. */
import {AsyncLocalStorage} from 'node:async_hooks';
import {gzipSync} from 'node:zlib';
import {Readable} from 'node:stream';
import {vi} from 'vitest';
import {STSClient} from '@aws-sdk/client-sts';
import {ECSClient} from '@aws-sdk/client-ecs';
import {ElasticLoadBalancingV2Client} from '@aws-sdk/client-elastic-load-balancing-v2';
import {S3Client} from '@aws-sdk/client-s3';
import {CloudWatchLogsClient} from '@aws-sdk/client-cloudwatch-logs';
import {createServingStageAdapter} from '@/lib/beta/trusted-release/observer-worker';
import * as awsNative from '@/lib/beta/trusted-release/aws-native';
import type {ServeBinding,PublicProbe} from '@/lib/beta/trusted-release/types';
import type {Sql} from '@/lib/controlplane/types';
import type {ExecutionStageAdapter} from '@/lib/beta/execution-protocol/contracts';
import {nativeCommandRows} from '../trusted-release/provider.fixture';
import {view} from '../trusted-release/fixtures';

type ProbeFrame={binding?:ServeBinding;sample?:PublicProbe;key?:string;body?:Buffer;down?:boolean};
type Command={constructor:{name:string};input?:Record<string,unknown>};
export function installOfflineServingReader(db:Sql){
 const local=new AsyncLocalStorage<ProbeFrame>(),closed:(()=>void)[]=[],calls:string[]=[],samples=new Map<string,PublicProbe>();
 const apply=(prototype:object,reply:(name:string,input:Record<string,unknown>,b:ServeBinding,f:ProbeFrame)=>unknown)=>{
  const previous=Object.getOwnPropertyDescriptor(prototype,'send');
  Object.defineProperty(prototype,'send',{configurable:true,writable:true,value:async(command:Command)=>{
   const f=local.getStore();if(!f?.binding)throw Error('Unexpected SDK command outside synthetic observation');
   const name=command.constructor.name;calls.push(name);return reply(name,command.input??{},f.binding,f);
  }});closed.push(()=>{if(previous)Object.defineProperty(prototype,'send',previous);else Reflect.deleteProperty(prototype,'send');});
 };
 const rows=(name:string,_input:Record<string,unknown>,b:ServeBinding)=>{const known:Record<string,unknown>=nativeCommandRows(b);if(!(name in known))throw Error('Unexpected synthetic AWS observation: '+name);return known[name];};
 apply(ECSClient.prototype,rows);apply(ElasticLoadBalancingV2Client.prototype,rows);
 apply(STSClient.prototype,(n,_i,b)=>{if(n!=='GetCallerIdentityCommand')throw Error('No assumption or write in test observer');
  const session='zenith-observe-'+b.claim.claimId,roleName=b.ingress.observerRoleArn.split('/').at(-1);
  return {Account:b.target.accountId,UserId:b.ingress.observerRoleId+':'+session,Arn:'arn:aws:sts::'+b.target.accountId+':assumed-role/'+roleName+'/'+session};});
 apply(CloudWatchLogsClient.prototype,(n,input)=>{if(n!=='FilterLogEventsCommand'&&n!=='GetLogEventsCommand')throw Error('Unsupported synthetic log call: '+n);
  const streams=input.logStreamNames;
  return n==='FilterLogEventsCommand'?{events:[{eventId:'evt-self-service-1',logStreamName:Array.isArray(streams)?streams[0]:undefined,timestamp:Date.now(),message:'Synthetic portfolio is ready.'}]}:{events:[]};});
 const probe=vi.spyOn(awsNative,'probeAwsIngress').mockImplementation(async(_elb,b,root)=>{
  const f=local.getStore();if(!f||b!==f.binding)throw Error('Unscoped fixture probe');
  const stamp=Date.now();f.sample={root,at:new Date(stamp).toISOString(),expiresAt:new Date(stamp+3_600_000).toISOString(),ip:'93.184.216.34',status:200};
  samples.set(b.claim.operationId,f.sample);return f.sample;
 });closed.push(()=>probe.mockRestore());
 apply(S3Client.prototype,(n,i,b,f)=>{
  if(i.ExpectedBucketOwner!==b.ingress.logOwner||i.Bucket!==b.ingress.logBucket)throw Error('Unexpected native audit scope');
  const prefix=b.ingress.logPrefix+'/AWSLogs/'+b.target.accountId,resource='arn:aws:s3:::'+b.ingress.logBucket+'/'+prefix+'/*',service='logdelivery.elasticloadbalancing.amazonaws.com';
  if(n==='GetBucketPolicyCommand')return {Policy:JSON.stringify({Statement:[
   {Effect:'Allow',Principal:{Service:service},Action:'s3:PutObject',Resource:resource},
   {Effect:'Deny',Principal:'*',Action:'s3:PutObject',Resource:resource,Condition:{StringNotEquals:{'aws:PrincipalServiceName':service}}}
  ]})};
  const sample=f.sample;if(!sample||f.down)return {Contents:[]};
  if(n==='ListObjectsV2Command'){
   const at=sample.at,d=new Date(Math.floor(Date.parse(at)/300000)*300000).toISOString(),stamp=d.slice(0,10).replaceAll('-','')+'T'+d.slice(11,16).replace(':','')+'Z';
   if(typeof i.Prefix!=='string'||!i.Prefix.includes('_'+stamp+'_'))return {Contents:[]};
   const target=view(b).targets[0].ip+':'+b.target.port,key=i.Prefix+'fixture.log.gz',lb=b.ingress.lbArn.split(':loadbalancer/')[1];
   const text='https '+at+' '+lb+' 1.1.1.1:123 '+target+' 0.0 0.1 0.0 200 200 10 10 "GET https://'+b.ingress.host+':443'+b.ingress.path+' HTTP/1.1" "probe" TLS TLSv1.3 '+b.target.targetGroupArn+' "Root='+sample.root+'" "'+b.ingress.host+'" "'+b.ingress.certificateArn+'" 15 '+at+' "forward" "-" "-" "'+target+'" "200"';
   f.key=key;f.body=gzipSync(text);return {IsTruncated:false,Contents:[{Key:key,Size:f.body.length,ETag:'"fixture-v1"'}]};
  }
  if(n==='GetObjectCommand'&&i.Key===f.key&&i.IfMatch==='"fixture-v1"'&&f.body){const bytes=f.body;return {ContentLength:bytes.length,Body:Readable.from([bytes])};}
  throw Error('Unexpected synthetic protected audit event');
 });
 const adapter=createServingStageAdapter(db,async b=>{const f=local.getStore();if(!f)return null;f.binding=b;return async()=>({accessKeyId:'fixture-id',secretAccessKey:'fixture-value'});});
 const noAudit=new Set<string>();
 const wrap=(which:'execute'|'observe'):ExecutionStageAdapter['execute']=>async claim=>{
  const frame:ProbeFrame={down:noAudit.has(claim.operationId),sample:samples.get(claim.operationId)};
  return local.run(frame,()=>adapter[which](claim));
 };
 return {adapter:{execute:wrap('execute'),observe:wrap('observe')} satisfies ExecutionStageAdapter, noAudit,calls,close:()=>closed.reverse().forEach(undo=>undo())};
}
