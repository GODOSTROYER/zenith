/** The pasted legacy first-service route uses the real scoped attempt reader. No live services. */
import {act} from 'react';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {SetupDeployScreen} from '@/app/(product)/p/[slug]/setup/deploy/[deploymentId]/setup-deploy-screen';
import {mount,text} from '../../screens/platform/render';
import type {Deployment} from '@/lib/domain/types';

const fixture=vi.hoisted(()=>({project:'project',workspace:'team',actor:'person',env:'stage',role:'admin',configured:true,replace:vi.fn()}));
vi.mock('next/navigation',()=>({useSearchParams:()=>new URLSearchParams({env:fixture.env}),useRouter:()=>({push:vi.fn(),replace:fixture.replace})}));
vi.mock('next/link',()=>({default:({children,prefetch,...p}:React.ComponentProps<'a'>&{prefetch?:boolean})=><a {...p} data-prefetch={prefetch===false?'off':undefined}>{children}</a>}));
vi.mock('@/components/screens/project-data',()=>({useSelectedEnv:()=>({projectId:fixture.project,
 data:{project:{id:fixture.project,workspaceId:fixture.workspace},environments:[{id:'stage',projectId:'project',name:'Staging',connectionId:'local',class:'staging'}],revisions:[],changesets:{}}})}));
vi.mock('@/components/shell/shell-context',()=>({useShell:()=>({boot:{workspace:{id:fixture.workspace},user:{id:fixture.actor},auth:{configured:fixture.configured},role:fixture.role,connections:[],catalog:[]}})}));
vi.mock('@/components/shell/use-project-href',()=>({useProjectHref:()=>(v?:string,params?:Record<string,string>)=>'/p/portfolio/'+(v??'')+(params?'?'+new URLSearchParams(params):'')}));
vi.mock('@/components/deploy/caller-role',()=>({useRequiredRole:()=>'editor'}));
const requests:string[]=[];const streams:string[]=[];
class Events{
 static readonly CLOSED=2;onopen:(()=>void)|null=null;onerror:(()=>void)|null=null;onmessage:(()=>void)|null=null;
 constructor(url:string){streams.push(url);}addEventListener(){}close(){}
}
const wire=vi.fn<typeof fetch>();
const stamp='2026-12-01T10:00:00Z';
const row=(id:string,fields:Partial<Deployment>={})=>({id,environmentId:'stage',projectId:'project',revisionId:'rev',status:'planning',createdAt:stamp,actor:{id:'person',type:'user',name:'Member'},changeSummary:'Test',estCostDeltaUsd:0,executor:'workflow',outputs:[],steps:[],guidedReviewHeld:true,...fields});
const payload=(id:string,fields:Partial<Deployment>={},env='stage')=>({scope:{workspaceId:'team',projectId:'project',environmentId:env,deploymentId:id},deployment:row(id,fields)});
const response=(body:unknown)=>new Response(JSON.stringify(body),{headers:{'content-type':'application/json'}});
beforeEach(()=>{requests.length=0;streams.length=0;wire.mockReset();fixture.replace.mockClear();Object.assign(fixture,{project:'project',workspace:'team',actor:'person',env:'stage',role:'admin',configured:true});vi.stubGlobal('fetch',wire);vi.stubGlobal('EventSource',Events);});
afterEach(()=>{vi.unstubAllGlobals();});
describe('legacy setup held-record admission',()=>{
 it.each(['planning','cancelled'] as const)('opens a stored %s hold without streaming, reading a revision, or offering a retry',async status=>{
  const id='held-'+status;wire.mockImplementation(async raw=>{const url=new URL(String(raw),'http://localhost');requests.push(url.pathname);expect(Object.fromEntries(url.searchParams)).toMatchObject({workspace:'team',principal:'person',project:'project',env:'stage'});return response(payload(id,{status,...(status==='cancelled'?{endedAt:stamp}:{})}));});
  const el=mount(<SetupDeployScreen deploymentId={id}/>);await act(async()=>{await new Promise(r=>setTimeout(r,0));});await vi.waitFor(()=>expect(el.textContent).toContain('View local hold'));
  expect(requests).toEqual(['/api/deployments/'+id]);expect(streams).toEqual([]);expect(text(el)).not.toMatch(/Deploying revision|Retry deployment|Deployment run completed/);
  expect(el.querySelector('a[href*="view=details"]')?.getAttribute('href')).toBe('/p/portfolio/deploys/'+id+'?env=stage&view=details');
 });
 it('never opens a raw stream before the exact scoped attempt is accepted, nor for a foreign non-held record',async()=>{
  const id='foreign-setup',raw=payload(id,{guidedReviewHeld:false,status:'applying'},'another');
  let finish!:(v:Response)=>void;wire.mockImplementationOnce(()=>new Promise(r=>{finish=r;}));const el=mount(<SetupDeployScreen deploymentId={id}/>);
  expect(streams).toHaveLength(0);await act(async()=>{finish(response(raw));});await vi.waitFor(()=>expect(text(el)).toMatch(/Deployment not found/));
  expect(streams).toHaveLength(0);expect(wire).toHaveBeenCalledTimes(1);expect(el.querySelector('a[href*="view=details"]')).toBeNull();
 });
 it.each(['planning','awaiting_approval','applying','verifying','succeeded','cancelled'] as const)('pasted explicit-v1 %s uses only the exact verified record and never the legacy status/stream/controls',async status=>{
  const id='native-'+status,url='/p/portfolio/deploys/'+id+'?env=stage&view=details';
  wire.mockImplementation(async raw=>{const u=new URL(String(raw),'http://localhost');requests.push(u.pathname);return response(payload(id,{status,guidedReviewHeld:false,executionProtocol:'explicit-v1',operationId:'op-registered'}));});
  const h=mount(<SetupDeployScreen deploymentId={id}/>);await vi.waitFor(()=>expect(fixture.replace).toHaveBeenCalledExactlyOnceWith(url));
  expect(h.querySelector('a[data-prefetch="off"]')?.getAttribute('href')).toBe(url);
  expect(requests).toEqual(['/api/deployments/'+id]);expect(streams).toEqual([]);expect(h.querySelectorAll('button')).toHaveLength(0);
  expect(text(h)).not.toMatch(/Deploying service|Approve and apply|Retry deployment|Website is live|Deployment run completed/);
 });
 it.each(['foreign','malformed','unsigned','no-role'] as const)('never redirects rejected explicit %s records or leaks legacy output',async reason=>{
  const id='private-'+reason;fixture.configured=reason!=='unsigned';fixture.role=reason==='no-role'?'none':'admin';
  wire.mockImplementation(async raw=>{requests.push(new URL(String(raw),'http://localhost').pathname);return response(payload(id,{guidedReviewHeld:false,executionProtocol:'explicit-v1',operationId:reason==='malformed'?undefined:'native-operation'},reason==='foreign'?'another':'stage'));});
  const h=mount(<SetupDeployScreen deploymentId={id}/>);await vi.waitFor(()=>expect(text(h)).toMatch(/Deployment (not found|record unavailable)/));
  expect(fixture.replace).not.toHaveBeenCalled();expect(h.querySelector('a[href*="view=details"]')).toBeNull();expect(streams).toEqual([]);expect(requests).toEqual(['/api/deployments/'+id]);
 });
 it('stops the legacy deployment poll for an explicit run even if navigation is delayed; an ordinary active run still polls',async()=>{
  const native='explicit-no-poll',ordinary='ordinary-needs-poll';
  wire.mockImplementation(async raw=>{const path=new URL(String(raw),'http://localhost').pathname;requests.push(path);
   if(path.startsWith('/api/revisions/'))return response({revision:{id:'rev',projectId:'project',number:1,manifest:{version:1,services:[],resources:[]}}});
   const id=path.split('/').at(-1)!;return response(payload(id,{guidedReviewHeld:false,status:'applying',...(id===native?{executionProtocol:'explicit-v1',operationId:'real-op'}:{})}));});
  mount(<SetupDeployScreen deploymentId={native}/>);mount(<SetupDeployScreen deploymentId={ordinary}/>);
  await vi.waitFor(()=>expect(fixture.replace).toHaveBeenCalledTimes(1));await vi.waitFor(()=>expect(streams.some(x=>x.includes(ordinary))).toBe(true));
  await act(async()=>{await new Promise(done=>setTimeout(done,1800));});
  expect(requests.filter(x=>x==='/api/deployments/'+native)).toHaveLength(1);expect(requests.filter(x=>x==='/api/deployments/'+ordinary).length).toBeGreaterThan(1);
  expect(streams.some(x=>x.includes(native))).toBe(false);
 });
 it('a regular unheld run may subscribe only after the verified scoped metadata arrives',async()=>{
  const id='real-dev-attempt';let finish!:(v:Response)=>void;wire.mockImplementation(raw=>{const u=new URL(String(raw),'http://localhost');requests.push(u.pathname);return u.pathname.startsWith('/api/revisions/')?Promise.resolve(response({revision:{id:'rev',projectId:'project',number:1,manifest:{version:1,services:[],resources:[]}}})):new Promise(r=>{finish=r;});});
  mount(<SetupDeployScreen deploymentId={id}/>);expect(streams).toHaveLength(0);await act(async()=>{finish(response(payload(id,{guidedReviewHeld:false,status:'applying'})));});
  await vi.waitFor(()=>expect(streams.some(url=>url.startsWith('/api/deployments/'+id+'/events'))).toBe(true));expect(requests.some(u=>u.startsWith('/api/revisions/'))).toBe(true);
 });
});
