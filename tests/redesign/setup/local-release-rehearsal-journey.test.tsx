/** Real rehearsal UI, synthetic same-origin transport only; no browser account, AWS, or deploy action. */
import { act } from 'react';
import { afterEach,beforeEach,describe,expect,it,vi } from 'vitest';
import { LocalReleaseRehearsal } from '@/app/(product)/p/[slug]/setup/review/local-release-rehearsal';
import { button,buttons,click,flush,mount,rerender,text } from '../../screens/platform/render';

const scope={workspaceId:'team',principalId:'person',projectId:'portfolio',environmentId:'staging'};
const href='/p/portfolio/deploys?env=staging',route='/api/beta/release-rehearsal';
const proof=()=>({...scope,ok:true,dispatchEnabled:false,mode:'customer-owned',region:'us-east-1',source:{serviceId:'web',commitSha:'a'.repeat(40)},reserved:{buildSlots:1,runtimeTasks:2,upperCostMilliUsd:1350},reviewDigest:'a'.repeat(64),validUntil:new Date(Date.now()+60000).toISOString()});
const result=(state='reserved')=>({...proof(),deploymentId:'d1',revisionId:'r1',dispatchId:'o1',generation:1,state});
const wire=vi.fn<typeof fetch>();
const response=(data:unknown,status=200)=>new Response(JSON.stringify(data),{status});
const receipt=(data:unknown,status=200)=>wire.mockResolvedValueOnce(response(data,status));
const show=(s=scope)=><LocalReleaseRehearsal key={s.principalId+'|'+s.projectId+'|'+s.environmentId} scope={s} historyHref={href} projectSlug="portfolio"/>;
const open=()=>{const host=mount(show());click(host.querySelector('summary')!);return host;};
async function accepted(host:HTMLElement){receipt(proof());click(button(host,'Check local release'));await flush();}
async function hold(host:HTMLElement){await accepted(host);receipt(result());click(button(host,'Reserve locally'));await flush();}
beforeEach(()=>{wire.mockReset();vi.stubGlobal('fetch',wire);});
afterEach(()=>{vi.unstubAllGlobals();vi.useRealTimers();});
describe('explicitly local release rehearsal',()=>{
 it('is passive on mount/disclosure, asks for just the selected signed scope, and states bounded source, region and spend',async()=>{
  const h=open();expect(wire).not.toHaveBeenCalled();await accepted(h);
  const [url,opts]=wire.mock.calls[0],u=new URL(String(url),'http://localhost');expect(u.pathname).toBe(route);expect(Object.fromEntries(u.searchParams)).toEqual(scope);expect(opts?.method).toBe('GET');expect(opts?.body).toBeUndefined();
  expect(text(h)).toMatch(/Your AWS account.*us-east-1/i);expect(h.querySelector('code')?.title).toBe('a'.repeat(40));expect(text(h)).toMatch(/\$1\.35.*no spend authorized/);
  expect(h.querySelector('a')?.getAttribute('href')).toBe(href);expect(wire).toHaveBeenCalledTimes(1);
 });
 it('preserves actual managed mode and suppresses duplicate reserve while pending; cancelled is the only released state',async()=>{
  const h=open();receipt({...proof(),mode:'zenith-managed'});click(button(h,'Check local release'));await flush();expect(text(h)).toContain('Zenith-managed AWS');
  let resolve!: (r:Response)=>void;wire.mockImplementationOnce(()=>new Promise(r=>{resolve=r;}));const b=button(h,'Reserve locally');
  act(()=>{b.click();b.click();});expect(wire).toHaveBeenCalledTimes(2);
  expect(JSON.parse(String(wire.mock.calls[1][1]?.body))).toEqual({...scope,operation:'reserve',reviewDigest:'a'.repeat(64),expectedMode:'zenith-managed'});
  resolve(response({...result(),mode:'zenith-managed'}));await flush();expect(text(h)).toContain('Recorded locally. No deployment started.');expect(h.querySelector('a')?.getAttribute('href')).toBe('/p/portfolio/deploys/d1?env=staging&view=details');
  click(button(h,'Release local hold'));expect(wire).toHaveBeenCalledTimes(2);click(button(h,'Keep hold'));click(button(h,'Release local hold'));
  receipt({...result('cancelled'),mode:'zenith-managed'});click(button(h,'Confirm release of hold'));await flush();
  expect(JSON.parse(String(wire.mock.calls[2][1]?.body))).toEqual({...scope,operation:'cancel',deploymentId:'d1'});
  expect(text(h)).toContain('Local hold released. No deployment started.');expect(buttons(h)).toHaveLength(0);
 });
 it('does not misreport cleanup or released capacity when a claimed hold needs reconciliation',async()=>{
  const h=open();await hold(h);click(button(h,'Release local hold'));receipt(result('reconciliation_required'));click(button(h,'Confirm release of hold'));await flush();expect(text(h)).toContain('Capacity has not been released.');expect(text(h)).not.toContain('Local hold released.');
 });
 it('withdraws a review on expiry and cannot reserve it even on a click at the deadline',async()=>{
  const h=open();vi.useFakeTimers();const now=Date.now();vi.setSystemTime(now);receipt({...proof(),validUntil:new Date(now+1000).toISOString()});click(button(h,'Check local release'));await flush();const b=button(h,'Reserve locally');
  vi.setSystemTime(now+1000);click(b);expect(wire).toHaveBeenCalledTimes(1);await act(async()=>{await vi.advanceTimersByTimeAsync(1000);});expect(text(h)).toContain('This review expired.');expect(wire).toHaveBeenCalledTimes(1);
 });
 it('discards foreign or malformed positive receipts, unsupported holds and denied old account details',async()=>{
  const h=open();receipt({...proof(),workspaceId:'other'});click(button(h,'Check local release'));await flush();expect(h.querySelector('code')).toBeNull();expect(buttons(h).map(text)).not.toContain('Reserve locally');
  await accepted(h);receipt({...result(),source:{serviceId:'other',commitSha:'b'.repeat(40)}});click(button(h,'Reserve locally'));await flush();expect(text(h)).toMatch(/outcome is unconfirmed/i);expect(text(h)).not.toContain('Recorded locally.');
  await hold(h);click(button(h,'Release local hold'));receipt({ok:false,code:'denied',dispatchEnabled:false},403);click(button(h,'Confirm release of hold'));await flush();expect(h.querySelector('code')).toBeNull();expect(text(h)).not.toContain('Local hold released.');
 });
 it('returns actionable scoped reasons and an explicit authenticator handoff without echoing arbitrary service diagnostics',async()=>{
  const h=open();receipt({ok:false,code:'source_unavailable',diagnostic:'private-test-field',dispatchEnabled:false});click(button(h,'Check local release'));await flush();expect(text(h)).toContain('stage the exact commit again');expect(text(h)).not.toContain('private-test-field');
  await accepted(h);receipt({ok:false,code:'mfa_required'},403);click(button(h,'Reserve locally'));await flush();expect(h.querySelector('a[href="/account/mfa/challenge"]')).not.toBeNull();expect(text(h)).not.toContain('Recorded locally.');
 });
 it('discards a delayed prior actor result; bounded hang leaves an explicit retry and never places a hold',async()=>{
  const h=open();let done!:(r:Response)=>void;wire.mockImplementationOnce(()=>new Promise(r=>{done=r;}));click(button(h,'Check local release'));const oldSignal=wire.mock.calls[0][1]?.signal;rerender(h,show({...scope,principalId:'second'}));expect(oldSignal?.aborted).toBe(true);done(response(proof()));await flush();expect(h.querySelector('code')).toBeNull();expect(wire).toHaveBeenCalledTimes(1);
  vi.useFakeTimers();wire.mockImplementationOnce(()=>new Promise(()=>{}));click(button(h,'Check local release'));await act(async()=>{await vi.advanceTimersByTimeAsync(15000);});expect(text(h)).toContain('could not be verified');expect(button(h,'Check local release').disabled).toBe(false);expect(wire.mock.calls.every(c=>c[1]?.method==='GET')).toBe(true);
 });
});

describe('operator-assigned managed destination choice',()=>{
 const target=(state='available')=>({...scope,ok:true,mode:'zenith-managed',previousDestination:'local-sandbox',previousRegion:'local',region:'us-west-2',bindingVersion:2,choiceDigest:'d'.repeat(64),state,validUntil:new Date(Date.now()+60000).toISOString(),dispatchEnabled:false});
 const view=()=>mount(<LocalReleaseRehearsal scope={scope} historyHref={href} canSelectManaged/>);
 it('only prompts on explicit request, shows exactly the assigned pool and requires a separate selection and later release review',async()=>{
  const h=view();click(h.querySelector('summary')!);click(h.querySelectorAll('summary')[1]);
  expect(wire).not.toHaveBeenCalled();receipt(target());click(button(h,'Check managed destination'));await flush();
  expect(new URL(String(wire.mock.calls[0][0]),'http://localhost').searchParams.get('view')).toBe('managed-target');
  expect(text(h)).toMatch(/Current: Local Sandbox · local.*Proposed: Zenith-managed AWS · us-west-2.*shared local Sandbox connection stays available.*It has not been selected/i);expect(wire.mock.calls.every(a=>a[1]?.method==='GET')).toBe(true);
  await accepted(h);receipt(target('selected'));click(button(h,'Use Zenith-managed AWS'));await flush();
  expect(JSON.parse(String(wire.mock.calls[2][1]?.body))).toEqual({...scope,operation:'select-managed-target',choiceDigest:'d'.repeat(64)});
  expect(text(h)).toContain('Selected for this environment only.');expect(buttons(h).map(text)).not.toContain('Reserve locally');
  expect(wire.mock.calls.filter(c=>c[1]?.method==='POST')).toHaveLength(1);expect(h.querySelector('code')).toBeNull();
 });
 it('does not call a changed same-region, same-version consent receipt a saved destination',async()=>{
  const h=view();receipt(target());click(button(h,'Check managed destination'));await flush();
  receipt({...target('selected'),choiceDigest:'e'.repeat(64)});click(button(h,'Use Zenith-managed AWS'));await flush();expect(text(h)).toContain('Selection was not confirmed.');expect(text(h)).not.toContain('Selected for this environment only.');
 });
 it('holds editor UX and expired/changed/foreign assignments, displaying no account credential or fabricated saved status',async()=>{
  const editor=open();expect(text(editor)).not.toContain('Check managed destination');const h=view();receipt({...target(),workspaceId:'other'});click(button(h,'Check managed destination'));await flush();
  expect(text(h)).not.toContain('pool-west');expect(buttons(h).map(text)).not.toContain('Use Zenith-managed AWS');
  receipt({...target(),validUntil:new Date(Date.now()-1000).toISOString()});click(button(h,'Check managed destination'));await flush();expect(text(h)).toContain('The assignment expired.');
  receipt({...target(),managedTargetId:'arn:aws:iam::123456789012:role/customer'});click(button(h,'Check managed destination'));await flush();expect(text(h)).not.toContain('123456789012');
  receipt({ok:false,code:'review_changed',dispatchEnabled:false});click(button(h,'Use Zenith-managed AWS'));await flush();expect(text(h)).toContain('The assignment changed.');expect(text(h)).not.toContain('Selected for this environment only.');
 });
});
