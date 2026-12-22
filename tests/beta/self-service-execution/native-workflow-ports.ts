/** Immutable selected bytes + a modeled registry/isolated compute substrate.
 * Real provider-specific admission, build/OCI/ECR validation, SQL recording,
 * fencing, rollout readback and trusted observer are NOT replaced. */
import {expect} from 'vitest';
import {digest} from '@/lib/controlplane/digest';
import {archivedRollbackObserver} from '../trusted-release/retained-provider.fixture';
import {readRollbackRuntimeForOperation} from '@/lib/beta/trusted-release/recovery';
import {createExecutionBroker} from '@/lib/platform/broker';
import type {PlatformDbHandle} from '@/lib/controlplane/db';
import type {StagedGithubSourceWitness} from '@/lib/sources/github/release-source-witness';
import type {ExecutionMode,ExecutionStageAdapter,StageClaim,StageOutcome} from '@/lib/beta/execution-protocol/contracts';
import {resolveExecutionRuntime} from '@/lib/beta/execution-config/runtime';
import {createBrokerBoundFixtureCustomerStageAdapter} from '@/lib/beta/customer-execution/adapter';
import {customerPhaseCTransport} from '../customer-execution/provider.fixture';
import {readCustomerRunContext} from '@/lib/beta/customer-execution/evidence';
import {readRetainedCustomerArtifact} from '@/lib/beta/customer-execution/retained';
import {advanceManagedBuild} from '@/lib/beta/managed-aws/execution/pipeline';
import {advanceManagedRuntime,type RuntimeTransport} from '@/lib/beta/managed-aws/execution/runtime';
import {createManagedDatabaseCustody} from '@/lib/beta/managed-aws/execution/custody';
import {managedWorkloadFixture} from '../managed-aws-workload.fixture';
import {managedNativeSnapshot} from '../managed-aws-native.fixture';
import {isolatedFixtureImage,managedPhaseCTransport} from '../managed-phase-c.fixture';
import {tenantNamespace} from '@/lib/beta/managed-aws/plan';
import {installOfflineServingReader} from './native-serving-transport';
import {worker,type seedBothExecutionPolicies} from './joined-setup.fixture';

export async function integratedTestWorkers(db:PlatformDbHandle,policies:Awaited<ReturnType<typeof seedBothExecutionPolicies>>,source:Map<string,StagedGithubSourceWitness>,archive:Buffer,elf:Buffer){
 const img=isolatedFixtureImage('amd64',undefined,Buffer.from(elf)),observations=installOfflineServingReader(db);
 const customer=customerPhaseCTransport({image:img,sourceArchive:archive});
 for(const w of source.values())if(w.workspaceId===policies.customer.scope.workspaceId)customer.trackSource(digest(w),{image:img,archive});
 const cd=createBrokerBoundFixtureCustomerStageAdapter(db,worker,customer.ports);
 const aa=policies.managed.a, m=policies.managed,q=m.q;
 const f=await managedWorkloadFixture(db,aa.scope);f.pub.imageDigest=img.imageDigest;
 // Independent synthetic AWS shapes, rather than simply echoing the emitted plan.
 // The app is credential-free, exactly one container, and no database or other egress.
 const snapshot=managedNativeSnapshot(f).projection,tn=tenantNamespace(aa),aroot='arn:aws:iam::'+aa.operator.managedWorkloadAccountId+':role/zenith-beta/'+tn+'/zm-'+tn+'-';
 snapshot.networkBoundary.requiredPrivateEndpoints=['ecr.api','ecr.dkr','logs'];
 snapshot.identityBoundary.publisherStatements=snapshot.identityBoundary.publisherStatements.filter(r=>!r.actions.includes('ecr:GetAuthorizationToken'));
 const base=snapshot.taskDefinitions[0];base.executionRoleArn=aroot+'execution';
 base.containerDefinitions[0].secrets=[];snapshot.identityBoundary.executionRole=aroot+'execution';snapshot.identityBoundary.registryPublisher=q.publisherRole;
 snapshot.identityBoundary.executionStatements=snapshot.identityBoundary.executionStatements.filter(r=>!r.actions.includes('secretsmanager:GetSecretValue'));
 const arn=base.taskDefinitionArn,sarn=snapshot.services[0].serviceArn;
 const material=new Map<string,{archive:Buffer;image:typeof img;source:StagedGithubSourceWitness}>();
 for(const w of source.values())material.set(digest(w),{archive,image:img,source:w});
 const addScopedSource=(w:StagedGithubSourceWitness,a:Buffer,elf:Buffer,mode:ExecutionMode)=>{const image=isolatedFixtureImage('amd64',undefined,Buffer.from(elf));
  if(mode==='customer-owned'){if(w.workspaceId!==policies.customer.scope.workspaceId)throw Error('Wrong customer source');customer.trackSource(digest(w),{image,archive:a});}
  else{if(w.workspaceId!==aa.scope.workspaceId)throw Error('Wrong managed source');material.set(digest(w),{archive:a,image,source:w});betaImages.add(image.imageDigest);}
  return image;};
 const betaImages=new Set<string>();
 const images=new Map<string,string>(),definitions=new Map<string,Record<string,unknown>>(),revokedLayers=new Set<string>();
 const repository=base.containerDefinitions[0].image.split('.amazonaws.com/')[1].split('@')[0];
 const retainedObserver=archivedRollbackObserver({account:aa.operator.managedWorkloadAccountId,repo:repository,images,definitions,revokedLayers});
 const tr=new Map<string,ReturnType<typeof managedPhaseCTransport>>(),serviceByEnv=new Map<string,{serviceArn:string;taskDefinitionArn:string;primaryDeploymentId:string;networkMatches:boolean}>();
 const defs=new Map<string,string>(),mcalls:string[]=[];
 const forClaim=(c:StageClaim)=>{let t=tr.get(c.operationId);if(!t){const a=material.get(c.sourceDigest);if(!a||a.source.workspaceId!==c.workspaceId||c.rollback)throw Error('No reviewed build for these immutable bytes');t=managedPhaseCTransport(a.source,m,c,a.archive,'source-'+a.source.commitSha,a.image);tr.set(c.operationId,t);}return t;};
 const custody=createManagedDatabaseCustody(db,worker,async c=>forClaim(c).ctx.sourceAttestation);
 const rt:RuntimeTransport={
  boundary:async(c,p)=>p.region===policies.region&&p.account===aa.operator.managedWorkloadAccountId&&p.fixedRelays.length===0&&p.healthPath==='/healthz'&&!!c.artifactDigest&&images.has(c.artifactDigest),
  definition:async(c)=>defs.get(c.operationId)??null,
  register:async(c)=>{if(!c.artifactDigest||!images.has(c.artifactDigest))throw Error('Unpublished image');
   const a=arn.replace(/:[0-9]+$/,':'+String(17+defs.size)),d=structuredClone(base);
   d.taskDefinitionArn=a;d.containerDefinitions[0].image=base.containerDefinitions[0].image.split('@')[0]+'@'+c.artifactDigest;
   Object.assign(d.containerDefinitions[0],{environment:betaImages.has(c.artifactDigest)?[{name:'PORTFOLIO_EDITION',value:'beta'}]:[]});
   defs.set(c.operationId,a);definitions.set(a,d);mcalls.push('register:'+c.operationId);},
  service:async(c)=>serviceByEnv.get(c.environmentId)??null,
  rollout:async(c,_p,a,create)=>{if(!definitions.has(a)||defs.get(c.operationId)!==a||create===serviceByEnv.has(c.environmentId))throw Error('Unexpected synthetic rollout');mcalls.push('rollout:'+c.operationId);serviceByEnv.set(c.environmentId,{serviceArn:sarn,taskDefinitionArn:a,primaryDeploymentId:'ecs-svc/'+(10000+defs.size),networkMatches:true});},
  readback:async(c)=>{const serv=serviceByEnv.get(c.environmentId);if(!serv)throw Error('No modeled service');const a=serv.taskDefinitionArn;
   const def=definitions.get(a) as typeof base|undefined;if(!def)throw Error('No registered task');
   const obs=structuredClone(snapshot),image=def.containerDefinitions[0].image,im=image.split('@')[1];if(!images.has(im))throw Error('Missing immutable image');
   obs.taskDefinitions=[structuredClone(def)];obs.tasks[0].taskDefinitionArn=a;obs.tasks[0].containers[0].image=image;obs.tasks[0].containers[0].imageDigest=im;
   obs.services[0].taskDefinition=a;obs.services[0].deployments[0].taskDefinition=a;obs.images[0].imageDigest=im;return obs;}
 };
 // Independent test assertions only: each selected historical restore must resolve to its actual original build.
 const retainedOrigins=new Map<string,{operationId:string;revisionId:string}>(),observedOrigins=new Map<string,{operationId:string;revisionId:string}>();
 const last=new Map<string,string>(),events:{mode:ExecutionMode;stage:string;op:string;verb:string;status:string}[]=[];
 const wrap=(mode:ExecutionMode,verb:'execute'|'observe'):ExecutionStageAdapter['execute']=>async c=>{
  const prior=last.get(c.operationId);if(prior==='verify:observed'&&c.stage!=='verify')throw Error('Stage executed after publish');
  if(mode==='customer-owned'&&c.stage==='build'&&verb==='execute'){
   const issuer=createExecutionBroker(db),fence={scope:'env:'+c.environmentId,fenceToken:c.operationFence};
   // Being inside a legitimate activity is NOT authority for generic worker/observer grants.
   for(const capability of ['deployment.deploy','infrastructure.observe'] as const)
    await expect(issuer.issueGrant(c.operationId,'worker',fence,{capability})).rejects.toThrow(/Explicit releases do not accept general activity grants/);
  }
  let out:StageOutcome;
  if(c.stage==='verify')out=await observations.adapter[verb](c);
  else{
   if(c.stage==='build'||c.stage==='provision'||c.stage==='rollout'){
    const config=c.rollback?(await db.tx(tx=>readRollbackRuntimeForOperation(tx,c)))?.runtime:await db.tx(tx=>resolveExecutionRuntime(tx,c));
    if(c.stage==='build')expect(config).toBeNull();else expect(config).toMatchObject({port:8080,healthPath:'/healthz',secrets:[],egress:[]});
   }
   if(mode==='customer-owned'){
    if(c.rollback&&c.stage==='provision'){
     const prior=c.rollback.previousOperationId,expected=retainedOrigins.get(prior)??{operationId:prior,revisionId:c.rollback.priorRevisionId};
     // A later committed source exists and is deliberately not the rollback input.
     // Open the actual protected receipt inside the still-current worker fence;
     // historical manifest data alone cannot yield that context or authority.
     const verdict=await db.tx(async tx=>{const ctx=await readCustomerRunContext(tx,c);
      if(!ctx)return {source:false,artifact:false,original:false};
      const original=await readRetainedCustomerArtifact(tx,c,ctx);
      if(original)observedOrigins.set(c.operationId,{operationId:original.original.operationId,revisionId:original.original.revisionId});
      return {source:digest(ctx.source)===c.sourceDigest,artifact:original?.proof.body.imageDigest===c.artifactDigest,original:original?.original.operationId===expected.operationId&&original?.original.revisionId===expected.revisionId};});
     if(!verdict.source||!verdict.artifact||!verdict.original)throw Error('Scoped retained customer artifact unavailable '+JSON.stringify(verdict));
    }
    out=await cd[verb](c);
   }
   else if(c.stage==='build'||c.stage==='publish'){
    const f=forClaim(c);out=await advanceManagedBuild(c,{...f.ports,custody},Date.now,verb==='execute');
    // Retained provider inventory is written only after this operation actually
    // published into the modeled ECR, never in response to a rollback request.
    if(c.stage==='publish'&&f.state.published&&out.kind==='observed'){
     const saved=material.get(c.sourceDigest);if(!saved||saved.image.imageDigest!==out.artifactDigest)throw Error('Unexpected ECR receipt');
     images.set(saved.image.imageDigest,saved.image.manifest);}
   }
   else out=await advanceManagedRuntime(c,custody,rt,Date.now,verb==='execute');
  }
  last.set(c.operationId,c.stage+':'+out.kind);events.push({mode,stage:c.stage,op:c.operationId,verb,status:out.kind});return out;
 };
 return {resolve:(m:ExecutionMode):ExecutionStageAdapter=>({execute:wrap(m,'execute'),observe:wrap(m,'observe')}),events,mcalls,customer,tr,observations,image:img,addScopedSource,retainedOrigins,observedOrigins,
  retained(mode:ExecutionMode){
   if(mode==='zenith-managed')return {retainedObserver,revokedLayers,images};
   const p=policies.customer,archive=customer.archiveFor(p.accountId,p.region,p.repositoryName);if(!archive)throw Error('No recorded customer provider history');
   return {retainedObserver:archivedRollbackObserver(archive),revokedLayers:archive.revokedLayers,images:archive.images};
  },close:observations.close};
}
