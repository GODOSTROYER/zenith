import {describe,it,expect,vi} from 'vitest';
import {BatchGetImageCommand} from '@aws-sdk/client-ecr';
import {digest} from '@/lib/controlplane/digest';
import {customerOriginClosure} from '@/lib/beta/customer-execution/origin';
import {customerRegistryCommandAllowed} from '@/lib/beta/customer-execution/session';
import {customerJobId} from '@/lib/beta/customer-execution/evidence';
import type {StageClaim} from '@/lib/beta/execution-protocol/contracts';
import type {CustomerExecutionPolicy} from '@/lib/beta/customer-execution/policy';
import {OCI_MANIFEST} from '@/lib/beta/isolated-artifact/contracts';
const h=digest('fixture'),img='sha256:'+h,selected={operationId:'restoredA',revisionId:'revisionRestoredA'},original={operationId:'opA',revisionId:'revA'},now='opC';
type Hop=Parameters<typeof customerOriginClosure>[2][number];
type Ref=typeof original;
const adoption=(s:Ref,from:Ref,n:number,publication:number):Hop=>{
 const receipt=(stage:'build'|'publish')=>digest({format:'zenith.retained-stage.v1',operation:s.operationId,revision:s.revisionId,stage,source:from.operationId,original:from.revisionId,receipt:h,artifact:img});
 return {depth:n,intent:'rollback',operation_id:s.operationId,revision_id:s.revisionId,publication_id:String(publication),deployment_id:'dep'+s.operationId,
  restore_operation_id:from.operationId,restore_revision_id:from.revisionId,retained_artifact_digest:img,retained_approval_digest:h,build_provenance:'retained',publish_provenance:'retained',
  build_receipt:receipt('build'),publish_receipt:receipt('publish'),observed_build:null,observed_publish:null};
};
const root=(s:Ref,n:number,pub:number):Hop=>({depth:n,intent:'deploy',operation_id:s.operationId,revision_id:s.revisionId,deployment_id:'dep'+s.operationId,publication_id:String(pub),
 restore_operation_id:null,restore_revision_id:null,retained_artifact_digest:null,retained_approval_digest:null,build_provenance:'provider',publish_provenance:'provider',build_receipt:h,publish_receipt:digest('signed publish'),observed_build:h,observed_publish:digest('signed publish')});
const r=adoption(selected,original,1,3),a=root(original,2,1);
describe('R(A) stays the selected release; follow only protected exact provider origin on an explicit restore',()=>{
 it('finds A for a new C → R(A), including when the selected leaf is already an original deploy',()=>{
  expect(customerOriginClosure(selected,img,[r,a],now)).toEqual({...original,deploymentId:'depopA'});
  expect(customerOriginClosure(original,img,[{...a,depth:1}],now)).toEqual({...original,deploymentId:'depopA'});
 });
 it.each([
  ['no original',[r]],['missing immediate selected',[a]],['fake stage on adoption',[{...r,publish_provenance:'provider'},a]],['copied provider receipt onto R',[{...r,observed_publish:h},a]],
  ['swapped adoption receipt',[{...r,publish_receipt:r.build_receipt},a]],['changed adopted revision',[{...r,restore_revision_id:'revB'},a]],['changed reviewed OCI',[{...r,retained_artifact_digest:'sha256:'+digest('B')},a]],
  ['skipped hop',[r,{...a,depth:3}]],['later origin',[r,{...a,publication_id:'6'}]],['uncorrelated native receipt',[r,{...a,observed_publish:h}]],['non-provider origin',[r,{...a,build_provenance:'retained'}]],
  ['cycle',[adoption(selected,original,1,4),adoption(original,selected,2,3),root(selected,3,1)]]
 ] as [string,Hop[]][])('refuses %s and does not scan for any other matching image',(_title,rows)=>expect(customerOriginClosure(selected,img,rows,now)).toBeNull());
 it('makes the bound explicit and refuses cycles/over-depth before any external operation',()=>{
  const refs=Array.from({length:9},(_,i)=>({operationId:'op'+i,revisionId:'rev'+i}));const chain=(k:number)=>[...Array.from({length:k-1},(_,i)=>adoption(refs[i],refs[i+1],i+1,k-i)),root(refs[k-1],k,1)];
  expect(customerOriginClosure(refs[0],img,chain(8),now)?.operationId).toBe('op7');
  expect(customerOriginClosure(refs[0],img,chain(9),now)).toBeNull();expect(customerOriginClosure(selected,img,[r,a],a.operation_id)).toBeNull();
 });
});
describe('actual SDK command filter cannot turn a selected rollback/ref/hash into a registry grant',()=>{
 const p={accountId:'333333333333',repositoryName:'fixture/team',qualificationDigest:h} as CustomerExecutionPolicy,c={workspaceId:'w',projectId:'p',environmentId:'e',operationId:now,revisionId:'revC',sourceDigest:h,targetDigest:h,rollback:{previousOperationId:selected.operationId,priorRevisionId:selected.revisionId}} as StageClaim;
 const tag=(id:Ref)=>'z-'+customerJobId({...c,...id},p);
 const req=(tag:string,d?:string,acct=p.accountId)=>new BatchGetImageCommand({registryId:acct,repositoryName:p.repositoryName,imageIds:[{imageTag:tag,...(d?{imageDigest:d}:{})}],acceptedMediaTypes:[OCI_MANIFEST]});
 it('only the revalidated signed original publication tag A is readable; no immediate restore R, new C, latest or digest wildcard',async()=>{
  const valid=vi.fn(async()=>tag(original));expect(await customerRegistryCommandAllowed(c,p,req(tag(original)),valid)).toBe(true);
  for(const q of [req(tag(selected)),req(tag({operationId:now,revisionId:'revC'})),req('latest'),req(tag(original),img),req(tag(original),undefined,'111111111111')])
   expect(await customerRegistryCommandAllowed(c,p,q,valid)).toBe(false);
  expect(await customerRegistryCommandAllowed(c,p,req(tag(original)))).toBe(false);
  expect(await customerRegistryCommandAllowed(c,p,req(tag(original)),async()=>null)).toBe(false);
 });
 it('ordinary build keeps only its own operation tag, even when a callback exists',async()=>{
  const read=vi.fn(async()=>tag(original)),normal={...c,rollback:undefined};
  expect(await customerRegistryCommandAllowed(normal,p,req(tag({operationId:now,revisionId:'revC'})),read)).toBe(true);
  expect(await customerRegistryCommandAllowed(normal,p,req(tag(original)),read)).toBe(false);expect(read).not.toHaveBeenCalled();
 });
});
