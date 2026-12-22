import {afterEach,expect,it,vi} from 'vitest';
import {mount,rerender,click,flush,button,buttons,text} from '../../screens/platform/render';
import {CustomerDestinationDialog} from '@/app/(product)/p/[slug]/cloud-accounts/_components/customer-destination-dialog';
const scope={workspaceId:'ws',principalId:'a',projectId:'p',environmentId:'e',productConnectionId:'named'};
const fixture=()=>({...scope,ok:true,mode:'customer-owned',dispatchEnabled:false,state:'available',accountLabel:'Engineering AWS',accountSuffix:'3333',region:'ap-south-1',previousRegion:'local',previousDestination:'local-sandbox',choiceDigest:'4'.repeat(64),validUntil:new Date(Date.now()+60000).toISOString(),requestEnabled:true});
const show=(s=scope)=><CustomerDestinationDialog key={JSON.stringify(s)} scope={s} label="Engineering AWS" onClose={()=>{}} onSaved={()=>{}}/>;
afterEach(()=>vi.unstubAllGlobals());
it('nothing moves on open; user sees named FROM→TO and only deliberate save can POST the exact signed target token',async()=>{
 const data=fixture(),calls=vi.fn(async(_u:unknown,r?:RequestInit)=>Response.json(r?.method==='POST'?{...data,state:'selected'}:data));vi.stubGlobal('fetch',calls);
 mount(show());await flush();expect(calls).toHaveBeenCalledTimes(1);let d=document.querySelector('[role=dialog]')!;expect(text(d)).toContain('Local Sandbox');expect(text(d)).toContain('Engineering AWS · •••• 3333 · ap-south-1');
 const [u,first]=calls.mock.calls[0];const url=new URL(String(u),'http://localhost');expect(url.pathname).toBe('/api/beta/execution-requests');expect(Object.fromEntries(url.searchParams)).toEqual({...scope,view:'customer-target'});expect(first?.method).toBe('GET');
 click(button(d,'Save customer AWS target'));await flush();expect(calls).toHaveBeenCalledTimes(2);const [dest,req]=calls.mock.calls[1];expect(dest).toBe('/api/beta/execution-requests');expect(req?.method).toBe('POST');expect(JSON.parse(String(req?.body))).toEqual({...scope,operation:'select-customer-target',choiceDigest:data.choiceDigest});
 d=document.querySelector('[role=dialog]')!;expect(text(d)).toContain('Customer AWS target saved. Nothing was deployed.');expect(buttons(d).some(v=>text(v).includes('Save customer AWS'))).toBe(false);
});
it.each([['other principal',{principalId:'other'}],['wrong account',{productConnectionId:'other'}],['missing explicit commission',{requestEnabled:false}],['expired login decision',{validUntil:'2000-01-01T00:00:00.000Z'}],['raw ID as name',{accountLabel:'AWS 333333333333'}],['direct output claim',{dispatchEnabled:true}]])('refuses %s without a write',async(_why,patch)=>{
 const calls=vi.fn(async()=>Response.json({...fixture(),...patch as Record<string,unknown>}));vi.stubGlobal('fetch',calls);mount(show());await flush();
 expect(buttons(document.body).some(v=>text(v).includes('Save customer AWS'))).toBe(false);expect(text(document.body)).not.toContain('333333333333');expect(calls).toHaveBeenCalledTimes(1);
});
it('does not revive a previous saved user account when resolution races a subject change',async()=>{
 let done:(r:Response)=>void=()=>{};const calls=vi.fn().mockImplementationOnce(()=>new Promise<Response>(r=>{done=r;})).mockResolvedValueOnce(Response.json({...fixture(),principalId:'b',accountLabel:'Other name'}));vi.stubGlobal('fetch',calls);
 const box=mount(show());rerender(box,show({...scope,principalId:'b'}));await flush();done(Response.json(fixture()));await flush();
 expect(buttons(document.body).some(v=>text(v).includes('Save customer AWS'))).toBe(false);expect(text(document.body)).not.toContain('•••• 3333');expect(calls).toHaveBeenCalledTimes(2);
});
