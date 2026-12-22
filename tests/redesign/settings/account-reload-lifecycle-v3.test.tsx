import { StrictMode, act } from "react";
import { describe, expect, it, vi } from "vitest";
import { mount, rerender } from "../../screens/platform/render";
import { ScopedWorkspaceConnections } from "@/app/(product)/p/[slug]/settings/scoped-workspace-connections";
import { ACCOUNT_READ_TIMEOUT_MS, useAccountReload } from "@/app/(product)/p/[slug]/settings/use-account-reload";

const readApi = vi.hoisted(()=>vi.fn());
vi.mock("@/lib/client/api",async real=>({...await real<object>(),api:readApi}));
vi.mock("@/app/(product)/p/[slug]/settings/access",()=>({useGate:()=>()=>undefined}));
function gate<T>() {let resolve!:(value:T)=>void,reject!:(e:unknown)=>void;const promise=new Promise<T>((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject};}
function reader(){const pending:ReturnType<typeof gate<string>>[]=[];return {pending,read:vi.fn((_signal?:AbortSignal)=>{void _signal;const x=gate<string>();pending.push(x);return x.promise;})};}
const flush=()=>act(async()=>{await Promise.resolve();});
function Pane({scope,read}:{scope:string;read:(signal?:AbortSignal)=>Promise<string>}) {
  const s=useAccountReload(scope,read);
  const denied=!!s.error && typeof s.error==='object' && 'status' in s.error && [401,403].includes(Number(s.error.status));
  return <><button data-outside>Other settings</button>
    <p role="status">{s.pending?'Reloading':s.restored?'Accounts reloaded':s.failedAgain?'Reload unsuccessful':''}</p>
    {s.phase==='error'?<><p role="alert">Cloud accounts unavailable</p>{denied ? <h2 ref={s.restoredRef} tabIndex={-1}>Access required</h2>:<button ref={s.reloadRef} onClick={s.reload} aria-disabled={s.pending}>Reload accounts</button>}
      {s.lastGood && <span data-stale>{s.lastGood}</span>}</>:s.phase==='ready'?<h2 ref={s.restoredRef} tabIndex={-1}>{s.data}</h2>:<span>Loading accounts</span>}
    <button data-background onClick={s.revalidate}>Read again in background</button></>;
}
function show(scope:string,read:(signal?:AbortSignal)=>Promise<string>){return <StrictMode><Pane scope={scope} read={read}/></StrictMode>;}
const getRetry=(h:HTMLElement)=>[...h.querySelectorAll<HTMLButtonElement>('button')].find(b=>b.textContent==='Reload accounts')!;
const outside=(h:HTMLElement)=>h.querySelector<HTMLButtonElement>('[data-outside]')!;
const passive=(h:HTMLElement)=>act(()=>h.querySelector<HTMLButtonElement>('[data-background]')!.click());
async function startFailed(){const r=reader(),el=mount(show('workspace1/principalA/admin',r.read));await flush();
  expect(r.pending).toHaveLength(1);await act(async()=>{r.pending[0].reject({status:503});});return {...r,el};}

describe('awaited read-only account recovery focus and scope',()=>{
  it('two activations before React repaints make one read; success restores focus to the recovered heading and announces only once',async()=>{
    const x=await startFailed(),button=getRetry(x.el);button.focus();
    act(()=>{button.click();button.click();});expect(x.read).toHaveBeenCalledTimes(2);
    expect(x.el.querySelector('[role=status]')?.textContent).toBe('Reloading');
    expect(button.getAttribute('aria-disabled')).toBe('true');expect(document.activeElement).toBe(button);
    await act(async()=>{x.pending[1].resolve('Workspace cloud accounts');});
    expect(document.activeElement).toBe(x.el.querySelector('h2'));expect(x.el.querySelectorAll('[role=status]')).toHaveLength(1);
    expect(x.el.querySelector('[role=status]')?.textContent).toBe('Accounts reloaded');expect(x.el.querySelector('[role=alert]')).toBeNull();
  });
  it('never steals focus if the user leaves during a read or a later read finishes passively',async()=>{
    const x=await startFailed();const retry=getRetry(x.el);retry.focus();act(()=>retry.click());
    const elsewhere=outside(x.el);elsewhere.focus();
    await act(async()=>{x.pending[1].resolve('New account records');});expect(document.activeElement).toBe(elsewhere);
    passive(x.el);await act(async()=>{x.pending[2].resolve('Even newer records');});
    expect(document.activeElement).toBe(elsewhere);expect(x.el.querySelector('[role=status]')?.textContent).toBe('');
  });
  it('a same-scope transient read may expose stale data only as lastGood; 401/403/404 or unknown clears it and a later success is fresh',async()=>{
    for(const error of [{status:401},{status:403},{status:404},new Error('opaque')]){
      const x=reader(),el=mount(show('s/a',x.read));await flush();await act(async()=>{x.pending[0].resolve('previous authorized account');});
      passive(el);await act(async()=>{x.pending[1].reject({status:503});});expect(el.querySelector('h2')).toBeNull();expect(el.querySelector('[data-stale]')?.textContent).toBe('previous authorized account');
      act(()=>getRetry(el).click());await act(async()=>{x.pending[2].reject(error);});expect(el.querySelector('[data-stale]')).toBeNull();expect(el.querySelector('[role=status]')?.textContent).toBe('Reload unsuccessful');
      passive(el);await act(async()=>{x.pending[3].resolve('New inventory');});expect(el.querySelector('h2')?.textContent).toBe('New inventory');
    }
  });
  it('new actor/scope hides old state on the first render and stale or ABA responses cannot win',async()=>{
    const a=reader(),b=reader();const el=mount(show('w/A',a.read));await flush();
    await act(async()=>{a.pending[0].resolve('A private fixture');});passive(el);
    rerender(el,show('w/B',b.read));expect(a.read.mock.calls[1][0]?.aborted).toBe(true);expect(el.textContent).not.toContain('A private fixture');await flush();
    rerender(el,show('w/A',a.read));expect(b.read.mock.calls[0][0]?.aborted).toBe(true);await flush();
    await act(async()=>{a.pending[1].resolve('Older A response');b.pending[0].resolve('B late');});
    expect(el.textContent).not.toContain('Older A');expect(el.textContent).not.toContain('B late');
    await act(async()=>{a.pending[2].resolve('New A');});expect(el.querySelector('h2')?.textContent).toBe('New A');
  });
  it('only foreground visibility revalidates, deduplicates consecutive wakeups and does not announce an explicit recovery',async()=>{
    const src=reader();const el=mount(show('s/a',src.read));await flush();await act(async()=>{src.pending[0].resolve('Known');});
    const original=Object.getOwnPropertyDescriptor(document,'visibilityState');let state:DocumentVisibilityState='hidden';
    Object.defineProperty(document,'visibilityState',{configurable:true,get:()=>state});
    try {
      act(()=>document.dispatchEvent(new Event('visibilitychange')));expect(src.pending).toHaveLength(1);
      state='visible';act(()=>{document.dispatchEvent(new Event('visibilitychange'));document.dispatchEvent(new Event('visibilitychange'));});expect(src.pending).toHaveLength(2);
      outside(el).focus();await act(async()=>{src.pending[1].resolve('Updated while away');});expect(el.querySelector('h2')?.textContent).toBe('Updated while away');
      expect(document.activeElement).toBe(outside(el));expect(el.querySelector('[role=status]')?.textContent).toBe('');
    } finally { if(original) Object.defineProperty(document,'visibilityState',original); else Reflect.deleteProperty(document,'visibilityState'); }
  });
  it('explicit access loss moves focus to the denial heading (not a success); a prior voluntary focus move is respected',async()=>{
    for (const leave of [false,true]) {
      const x=await startFailed();const retry=getRetry(x.el);retry.focus();act(()=>retry.click());if(leave)outside(x.el).focus();
      await act(async()=>{x.pending[1].reject({status:403});});expect(x.el.querySelector('h2')?.textContent).toBe('Access required');
      expect(document.activeElement).toBe(leave?outside(x.el):x.el.querySelector('h2'));expect(getRetry(x.el)).toBeUndefined();
      expect(x.el.querySelector('[role=status]')?.textContent).not.toContain('Accounts reloaded');
    }
  });
  it('the real scoped Settings panel forwards focus on a fresh response and on a 403; neither makes a provider check',async()=>{
    for(const allowed of [true,false]) {
      const one=gate<unknown>(),two=gate<unknown>(),onScopeLost=vi.fn();readApi.mockReset().mockImplementationOnce(()=>one.promise).mockImplementationOnce(()=>two.promise);
      const el=mount(<ScopedWorkspaceConnections workspaceId="s1" projectWorkspaceId="s1" projectId="p1" principalId="member1" slug="project-one" environmentId="preview" role="admin" onScopeLost={onScopeLost} connections={[]} providers={[]} providerById={new Map()} refresh={vi.fn()}/>);await flush();
      await act(async()=>{one.reject({status:503});});const retry=getRetry(el);expect(retry).toBeTruthy();retry.focus();act(()=>{retry.click();retry.click();});
      expect(readApi).toHaveBeenCalledTimes(2);expect(retry.getAttribute('aria-busy')).toBe('true');expect(retry.getAttribute('aria-disabled')).toBe('true');
      for(const [url,opts] of readApi.mock.calls){expect(url).toMatch(/^\/api\/projects\/p1\/cloud-account-overview\?/);expect(opts.method).toBe('GET');}
      await act(async()=>{if(!allowed)two.reject({status:403});else two.resolve({workspaceId:'s1',projectId:'p1',principalId:'member1',role:'admin',observedAt:new Date().toISOString(),inventory:{state:'known',savedAws:0,selectableAws:0,needsAttentionAws:0,revokedAws:0,otherSaved:0}});});
      expect(document.activeElement).toBe(el.querySelector('h2'));expect(el.querySelector('h2')?.textContent).toBe('Workspace cloud accounts');
      expect(el.querySelectorAll('[role=alert] button,[role=alert] summary')).toHaveLength(0);
      const live=[...el.querySelectorAll('[role=status],[aria-live=polite]')].filter(n=>n.textContent);expect(live).toHaveLength(1);
      expect(onScopeLost).toHaveBeenCalledTimes(allowed?0:1);
      if(allowed)expect(live[0].textContent).toMatch(/workspace.*reloaded/i);else {expect(el.textContent).toMatch(/access/);expect(el.querySelector('a[href^="/workspace/cloud-accounts"]')).toBeNull();}
    }
  });
  it('a hung read times out and aborts without applying a late answer; a new deliberate reload is still possible',async()=>{
    vi.useFakeTimers();
    try {
      const x=await startFailed(),retry=getRetry(x.el);retry.focus();act(()=>retry.click());
      const signal=x.read.mock.calls[1][0];expect(signal?.aborted).toBe(false);
      await act(async()=>{await vi.advanceTimersByTimeAsync(ACCOUNT_READ_TIMEOUT_MS+1);});
      expect(signal?.aborted).toBe(true);expect(getRetry(x.el).getAttribute('aria-disabled')).toBe('false');
      expect(document.activeElement).toBe(retry);expect(x.el.querySelector('[role=status]')?.textContent).toBe('Reload unsuccessful');
      await act(async()=>{x.pending[1].resolve('Timed out private fixture');});expect(x.el.textContent).not.toContain('Timed out private fixture');
      act(()=>retry.click());expect(x.read).toHaveBeenCalledTimes(3);await act(async()=>{x.pending[2].resolve('New response');});
      expect(x.el.querySelector('h2')?.textContent).toBe('New response');
    } finally {vi.useRealTimers();}
  });
});
