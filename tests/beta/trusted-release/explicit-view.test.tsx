// @vitest-environment jsdom
import {describe,it,expect,vi,afterEach} from 'vitest';
import {act} from 'react';
import {createRoot,type Root} from 'react-dom/client';
(globalThis as {IS_REACT_ACT_ENVIRONMENT?:boolean}).IS_REACT_ACT_ENVIRONMENT=true;
let root:Root|undefined,host:HTMLDivElement|undefined;const mount=(el:React.ReactNode)=>{if(!root){host=document.createElement('div');document.body.append(host);root=createRoot(host);}act(()=>root!.render(el));};
const text=()=>host?.textContent??'',button=(label:string)=>Array.from(host?.querySelectorAll('button')??[]).find(e=>e.textContent===label);
const link=()=>host?.querySelector('a');

import type {Deployment} from '@/lib/domain/types';
import {ExplicitReleaseView} from '@/components/deploy/run/explicit-release-view';
const ctx=vi.hoisted(()=>({role:'viewer',foreign:false,result:null as Record<string,unknown>|null,calls:[] as string[],refresh:vi.fn()}));
vi.mock('@/components/shell/shell-context',()=>({useShell:()=>({boot:{workspace:{id:'w-1'},user:{id:'u-1'},role:ctx.role}})}));
vi.mock('@/lib/client/api',()=>({useJson:(path:string)=>{ctx.calls.push(path);const q=new URL(path,'http://test.local').searchParams;
 return {loading:false,error:null,refresh:ctx.refresh,data:{page:{source:q.get('source'),after:Number(q.get('after'))},scope:{role:ctx.role,workspaceId:'w-1',principalId:'u-1',projectId:ctx.foreign?'wrong':'p-1',environmentId:'e-1',deploymentId:'d-1',revisionId:'r-1',operationId:'op-1'},result:ctx.result&&{...ctx.result,journal:{kind:q.get('source'),state:'unavailable',entries:[],after:null}}}};}}));
vi.mock('@/components/deploy/run/reviewed-approval',()=>({ReviewedExecutionApproval:()=> <button>Review existing approval</button>}));
vi.mock('@/components/deploy/run/reviewed-rollback',()=>({ReviewedRollback:()=> <button>Review exact retained release</button>}));
const d={id:'d-1',projectId:'p-1',environmentId:'e-1',operationId:'op-1',revisionId:'r-1',executionProtocol:'explicit-v1'} as Deployment;
const base={mode:'customer-owned',state:'running',steps:[],serving:{state:'unverified'},recovery:'prior-not-proven',cleanup:{resources:'not-confirmed',billing:{state:'not-confirmed'}},monitoring:null};
afterEach(()=>{if(root)act(()=>root!.unmount());host?.remove();root=undefined;host=undefined;ctx.calls=[];ctx.role='viewer';ctx.foreign=false;ctx.result=null;});
describe('canonical deployment details from saved scoped observations only',()=>{
 const page=()=>mount(<ExplicitReleaseView deployment={d}/>);
 it.each(['customer-owned','zenith-managed'])('never produces HTTPS, rollback or spend claims for a pending %s run',mode=>{ctx.result={...base,mode};page();
 expect(text()).toContain('Not verified for this revision.');expect(link()).toBeNull();expect(button('Review exact retained release')).toBeUndefined();
 act(()=>button('Sealed build output')!.click());expect(ctx.calls.at(-1)).toContain('source=build');expect(ctx.calls.every(x=>x.startsWith('/api/deployments/d-1/verified-release?'))).toBe(true);});
 it('offers recorded origin only when still current; restore needs a current authorized actor and retained predecessor',()=>{ctx.role='admin';ctx.result={...base,state:'verified',serving:{state:'last-verified',observedAt:'2026-11-01T00:00:00Z',url:'https://site.example.test'},recovery:'retained-recheck-required'};page();expect(link()?.getAttribute('href')).toBe('https://site.example.test');expect(button('Review exact retained release')).toBeDefined();
 ctx.role='viewer';page();expect(button('Review exact retained release')).toBeUndefined();ctx.role='admin';ctx.result={...ctx.result,serving:{state:'historical',observedAt:'2026-11-01T00:00:00Z'}};page();expect(link()).toBeNull();expect(button('Review exact retained release')).toBeUndefined();});
 it('suppresses mismatched response, unknown actor, and all stale retained controls',()=>{ctx.foreign=true;ctx.role='admin';ctx.result={...base,state:'verified',serving:{state:'last-verified',url:'https://foreign.example.test'},recovery:'retained-recheck-required'};page();
 expect(text()).toContain('Evidence unavailable for this release.');expect(link()).toBeNull();ctx.role='';page();expect(text()).toContain('Release evidence unavailable');});
 it('labels saved previous build as retained and never calls it new provider output',()=>{ctx.result={...base,intent:'rollback',steps:[{stage:'build',state:'observed',retained:true},{stage:'publish',state:'observed',retained:true}]};page();expect(text()).toContain('Prior build record');expect(text()).toContain('Retained; not rebuilt');act(()=>button('Sealed build output')!.click());expect(text()).toContain('No new build ran for this rollback.');});
 it('distinguishes independent approval from a started release and suppresses review for the requester or viewer',()=>{ctx.role='editor';ctx.result={...base,state:'approval_pending',canReviewApproval:false};page();expect(text()).toContain('Awaiting independent approval');expect(button('Review existing approval')).toBeUndefined();
 ctx.result={...ctx.result,canReviewApproval:true};page();expect(button('Review existing approval')).toBeDefined();ctx.role='viewer';page();expect(button('Review existing approval')).toBeUndefined();});
});
