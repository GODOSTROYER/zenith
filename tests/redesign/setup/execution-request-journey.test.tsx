import {act} from 'react';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {ExecutionRequest} from '@/app/(product)/p/[slug]/setup/review/execution-request';
import {button,buttons,click,flush,mount,rerender,text} from '../../screens/platform/render';
const s={workspaceId:'team',principalId:'person',projectId:'portfolio',environmentId:'staging'},wire=vi.fn<typeof fetch>(),id='130ccd9f-3747-4e3c-b617-f6ca45044abd';
const rev=(mode='customer-owned')=>({...s,ok:true,mode,source:{serviceId:'web',commitSha:'a'.repeat(40)},region:'us-east-1',previousRevisionId:null,validUntil:new Date(Date.now()+120000).toISOString(),upperCostMilliUsd:1200,requestEnabled:true,configuration:{plainCount:1,secretCount:1,externalCount:1,port:8080,healthPath:'/ready'},executionReviewToken:'b'.repeat(64)});
const ok=(x:object)=>new Response(JSON.stringify(x)),ret=(x:object)=>wire.mockResolvedValueOnce(ok(x)),ack=(r=rev())=>({...r,requestId:id,state:'queued',deploymentId:'run',revisionId:'rev',operationId:'op'});
const show=(p=s,gateOpen=true)=><ExecutionRequest scope={p} envName="Staging" slug="portfolio" gateOpen={gateOpen}/>;
async function review(h:HTMLElement,r=rev()){ret(r);click(button(h,'Review AWS deployment'));await flush();}
beforeEach(()=>{wire.mockReset();sessionStorage.clear();vi.spyOn(crypto,'randomUUID').mockReturnValue(id);vi.stubGlobal('fetch',wire);});
afterEach(()=>{vi.restoreAllMocks();vi.unstubAllGlobals();vi.useRealTimers();});
describe('explicit user deploy, never on GitHub import or page open',()=>{
 it('holds uncommissioned without reads, writes or a Deploy affordance',()=>{const h=mount(show(s,false));expect(text(h)).toContain('not enabled');expect(buttons(h)).toHaveLength(0);expect(wire).not.toHaveBeenCalled();});
 it.each(['customer-owned','zenith-managed'])('requires reviewed exact scope and one explicit click for %s',async mode=>{
  const h=mount(show()),r=rev(mode);expect(wire).not.toHaveBeenCalled();await review(h,r);
  expect(wire.mock.calls[0][1]?.method).toBe('GET');expect(text(h)).toMatch(/Commit a{12}.*1 secret reference.*1 external connection/);expect(text(h)).toContain('USD 1.200');
  const c=button(h,'Deploy to Staging');let resolve!:(v:Response)=>void;wire.mockImplementationOnce(()=>new Promise(r=>{resolve=r;}));act(()=>{c.click();c.click();});expect(wire).toHaveBeenCalledTimes(2);
  expect(JSON.parse(String(wire.mock.calls[1][1]?.body))).toEqual({...s,operation:'deploy',requestId:id,expectedMode:mode,executionReviewToken:r.executionReviewToken});
  resolve(ok(ack(r)));await flush();expect(text(h)).toContain('Deployment request queued');expect(text(h)).not.toMatch(/website is live|website is deployed/);
  expect(h.querySelector('a')?.getAttribute('href')).toBe('/p/portfolio/deploys/run?env=staging&view=details');
 });
 it('never labels wrong scope, changed source, wrong AWS ownership or wrong request as accepted',async()=>{
  for(const patch of [{environmentId:'other'},{source:{serviceId:'web',commitSha:'c'.repeat(40)}},{mode:'zenith-managed'},{requestId:'b22f0232-15ea-4b7d-97ba-f54cbbaafdf0'}]){
   sessionStorage.clear();const h=mount(show());await review(h);ret({...ack(),...patch});click(button(h,'Deploy to Staging'));await flush();expect(text(h)).toContain('Outcome unconfirmed');expect(text(h)).not.toContain('Deployment request queued');}
 });
 it('recovers an unknown result with exact same request ID (even after reload), no automatic POST',async()=>{
  const h=mount(show());await review(h);wire.mockRejectedValueOnce(Error('opaque transport'));click(button(h,'Deploy to Staging'));await flush();expect(text(h)).toContain('Outcome unconfirmed');
  const next=mount(show());expect(wire).toHaveBeenCalledTimes(2);ret(ack());click(button(next,'Check existing request'));await flush();expect(new URL(String(wire.mock.calls[2][0]),'http://localhost').searchParams.get('requestId')).toBe(id);expect(wire.mock.calls[2][1]?.method).toBe('GET');expect(text(next)).toContain('Deployment request queued');});
 it('read-only review displays no submit, expired or cross-actor review cannot be used',async()=>{const h=mount(show());await review(h,{...rev(),requestEnabled:false});expect(text(h)).toContain('Read-only review');expect(buttons(h).filter(b=>/Deploy to /.test(b.textContent??''))).toHaveLength(0);rerender(h,show({...s,principalId:'other'}));await review(h,{...rev(),validUntil:new Date(Date.now()-1).toISOString()});expect(text(h)).toContain('No deployment was requested');expect(wire.mock.calls.every(([,o])=>o?.method==='GET')).toBe(true);});
 it('cancels only after a second action and never implies verified teardown on uncertain state',async()=>{const h=mount(show());await review(h);ret(ack());click(button(h,'Deploy to Staging'));await flush();click(button(h,'Cancel queued request'));expect(wire).toHaveBeenCalledTimes(2);ret({...ack(),state:'reconciliation_required'});click(button(h,'Confirm cancellation'));await flush();expect(text(h)).toContain('Capacity stays reserved');expect(text(h)).not.toContain('Request cancelled');});
});
