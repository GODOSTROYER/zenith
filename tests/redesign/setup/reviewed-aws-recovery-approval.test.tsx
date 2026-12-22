import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {act} from 'react';
import {ReviewedRollback} from '@/components/deploy/run/reviewed-rollback';
import {ReviewedExecutionApproval} from '@/components/deploy/run/reviewed-approval';
import {button,buttons,click,flush,mount,rerender,text} from '../../screens/platform/render';
vi.mock('next/navigation',()=>({usePathname:()=>'/p/portfolio/deploys/d-cur'}));
const scope={workspaceId:'team',principalId:'second-human',projectId:'portfolio',environmentId:'staging'};
const original={currentDeploymentId:'d-cur',currentRevisionId:'r-cur'},lineage={...original,priorRevisionId:'r-old'},requestId='130ccd9f-3747-4e3c-b617-f6ca45044abd',wire=vi.fn<typeof fetch>();
const r={...scope,ok:true,mode:'customer-owned',region:'ap-south-1',source:{serviceId:'web',commitSha:'a'.repeat(40)},previousRevisionId:'r-cur',upperCostMilliUsd:300,executionReviewToken:'c'.repeat(64),
 configuration:{port:8080,healthPath:'/healthz',plainCount:0,secretCount:0,externalCount:0},requestEnabled:true};
const scopeB={...scope,operationId:'o-real',deploymentId:'d-new',revisionId:'r-new'};
const review=(v={})=>({...r,validUntil:new Date(Date.now()+60000).toISOString(),...v});
const success=(v:unknown)=>new Response(JSON.stringify(v),{status:200,headers:{'content-type':'application/json'}});
const reviewerToken='e'.repeat(64);
const pending=()=>review({...scopeB,requestId,executionReviewToken:reviewerToken,approval:{requiredCount:2,minRole:'editor',separateReviewer:true}});
beforeEach(()=>{vi.stubGlobal('fetch',wire);vi.stubGlobal('crypto',{randomUUID:()=>requestId});sessionStorage.clear();});
afterEach(()=>{vi.unstubAllGlobals();wire.mockReset();});
describe('genuine scoped recovery and independent approval controls, with inert HTTP transport',()=>{
 it('does not read on mount, never accepts a stale current run or absent historical evidence',async()=>{
  const h=mount(<ReviewedRollback scope={{...scope,...original}}/>);expect(wire).not.toHaveBeenCalled();
  wire.mockResolvedValueOnce(success(review({rollback:{...lineage,currentRevisionId:'changed'}})));click(button(h,'Check rollback eligibility'));await flush();
  expect(text(h)).toContain('Review is unavailable');expect(buttons(h).some(b=>b.textContent?.includes('Request rollback on'))).toBe(false);expect(wire.mock.calls.every(c=>c[1]?.method==='GET')).toBe(true);
 });
 it('GET → explicit historical request on authenticated source/destination, lost acknowledgment uses same request and cannot report traffic restored',async()=>{
  const show=()=> <ReviewedRollback scope={{...scope,...original}}/>,h=mount(show());
  wire.mockResolvedValueOnce(success(review({rollback:lineage})));click(button(h,'Check rollback eligibility'));await flush();
  const url=new URL(String(wire.mock.calls[0][0]),'https://fixture.test');expect(url.searchParams.get('intent')).toBe('rollback');expect(url.searchParams.get('currentDeploymentId')).toBe(original.currentDeploymentId);expect(url.searchParams.has('priorRevisionId')).toBe(false);
  expect(text(h)).toMatch(/r-cur.*r-old/);expect(text(h)).toContain('Database contents will not be restored');wire.mockRejectedValueOnce(Error('synthetic timeout'));
  click(button(h,'Request rollback on'));await flush();expect(JSON.parse(String(wire.mock.calls[1][1]?.body))).toEqual({...scope,operation:'rollback',expectedMode:'customer-owned',requestId,executionReviewToken:r.executionReviewToken,currentDeploymentId:'d-cur',priorRevisionId:'r-old'});
  expect(text(h)).toContain('Outcome unconfirmed');const restored=mount(show());expect(wire).toHaveBeenCalledTimes(2);
  wire.mockResolvedValueOnce(success(review({rollback:lineage,...scopeB,requestId,state:'queued'})));click(button(restored,'Check existing request'));await flush();
  expect(text(restored)).toContain('Rollback request queued');expect(text(restored)).not.toContain('Traffic restored');expect(wire.mock.calls[2][1]?.method).toBe('GET');
 });
 it('never accepts a normal deploy response or a different prior version as an accepted rollback',async()=>{
  for(const lineageInResponse of [undefined,{...lineage,priorRevisionId:'r-unreviewed'}]){
   sessionStorage.clear();const h=mount(<ReviewedRollback scope={{...scope,...original}}/>);wire.mockResolvedValueOnce(success(review({rollback:lineage})));click(button(h,'Check rollback eligibility'));await flush();
   wire.mockResolvedValueOnce(success(review({...scopeB,requestId,state:'queued',rollback:lineageInResponse})));click(button(h,'Request rollback on'));await flush();expect(text(h)).toContain('Outcome unconfirmed');expect(text(h)).not.toContain('Rollback request queued');
  }
 });
 it('a second person deliberately reviews and approves the same operation; a partial vote is not a queued request',async()=>{
  const h=mount(<ReviewedExecutionApproval scope={scopeB}/>);expect(wire).not.toHaveBeenCalled();
  wire.mockResolvedValueOnce(success(pending()));click(button(h,'Review approval request'));await flush();expect(wire.mock.calls[0][1]?.method).toBe('GET');
  expect(text(h)).toContain('Commit aaaaaaaaaaaa');expect(text(h)).toContain('USD 0.300');expect(buttons(h).some(b=>b.textContent==='Confirm my approval')).toBe(true);
  let respond!:(v:Response)=>void;wire.mockImplementationOnce(()=>new Promise(y=>{respond=y;}));const b=button(h,'Confirm my approval');act(()=>{b.click();b.click();});expect(wire).toHaveBeenCalledTimes(2);
  expect(JSON.parse(String(wire.mock.calls[1][1]?.body))).toEqual({...scope,operation:'approve',operationId:'o-real',executionReviewToken:reviewerToken});expect(reviewerToken).not.toBe(r.executionReviewToken);
  respond(success({...pending(),state:'approval_pending'}));await flush();expect(text(h)).toContain('More independent approvals are required');expect(text(h)).not.toContain('request is queued');
 });
 it('names a rollback and its retained revision before approval, refusing a later response for a different intent or predecessor',async()=>{
  for(const reply of [undefined,{...lineage,priorRevisionId:'unexpected'},lineage]){
   const h=mount(<ReviewedExecutionApproval scope={scopeB}/>);wire.mockResolvedValueOnce(success({...pending(),rollback:lineage}));click(button(h,'Review approval request'));await flush();
   expect(text(h)).toMatch(/rollback from r-cur to retained release r-old/);expect(text(h)).toContain('does not restore database contents');
   expect(text(h)).toContain('2 independent approvals');wire.mockResolvedValueOnce(success({...pending(),rollback:reply,state:'queued'}));click(button(h,'Confirm my approval'));await flush();
   expect(text(h)).toContain(reply===lineage?'request is queued, not serving':'Approval outcome unconfirmed');expect(buttons(h).some(x=>x.textContent==='Confirm my approval')).toBe(false);
  }
 });
 it('read-only, mismatched deployment and revoked/local error states do not show an approve button; actor swap drops late data',async()=>{
  const h=mount(<ReviewedExecutionApproval scope={scopeB}/>);wire.mockResolvedValueOnce(success({...pending(),deploymentId:'other'}));click(button(h,'Review approval request'));await flush();expect(text(h)).toContain('No verified approval review');
  wire.mockResolvedValueOnce(success({...pending(),requestEnabled:false}));click(button(h,'Review approval request'));await flush();expect(text(h)).toContain('Read-only review');
  rerender(h,<ReviewedExecutionApproval scope={{...scopeB,principalId:'different'}}/>);expect(text(h)).not.toContain('Read-only review');let done!:(v:Response)=>void;wire.mockImplementationOnce(()=>new Promise(y=>{done=y;}));click(button(h,'Review approval request'));
  rerender(h,<ReviewedExecutionApproval scope={scopeB}/>);act(()=>done(success({...pending(),principalId:'different'})));await flush();expect(buttons(h).some(b=>b.textContent==='Confirm my approval')).toBe(false);expect(wire.mock.calls.every(c=>c[1]?.method==='GET')).toBe(true);
 });
});
