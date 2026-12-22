/**
 * Real three-page navigation, static marketplace snapshot + recipe registry and actual
 * invite-only enforcement. Only the signed session/canonical account, private invite store
 * and framework redirect are fixtures. No live network, test connection or cloud action.
 */
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import SamplesPage from '@/app/samples/page';
import DirectoryPage from '@/app/samples/railway/page';
import ConnectionsPage from '@/app/samples/railway/connections/page';
import {click,mount,text,type} from '../../screens/platform/render';

const fx=vi.hoisted(()=>({
  actor:'viewer-a' as string|null, allow:true,
  canonical:vi.fn(async (id:string)=>({error:null,data:{user:{id,email:id+'@fixture.invalid',created_at:'2026-01-10T12:00:00Z',email_confirmed_at:'2026-01-10T12:01:00Z'}}})),
  admitted:vi.fn(async (email:string)=>email.length>0),
  redirect:vi.fn((href:string):never=>{throw new Error('product redirect '+href);}),
}));
vi.mock('@/lib/auth/session',()=>({getSessionUser:async()=>fx.actor?{id:fx.actor,email:fx.actor+'@fixture.invalid'}:null}));
vi.mock('@/lib/supabase/admin',()=>({createAdminClient:()=>({auth:{admin:{getUserById:fx.canonical}}})}));
vi.mock('@/lib/waitlist/repository',()=>({waitlistRepository:async()=>({admitted:fx.admitted})}));
vi.mock('next/navigation',()=>({redirect:fx.redirect}));
const outbound=vi.fn(()=>{throw new Error('Browsing should not contact a provider, application, or execution API');});
const finder=(el:HTMLElement,href:string)=>[...el.querySelectorAll<HTMLAnchorElement>('a')].find(a=>a.getAttribute('href')===href);
const pages=[['samples',SamplesPage],['directory',DirectoryPage],['recipes',ConnectionsPage]] as const;
beforeEach(()=>{
  vi.stubEnv('ZENITH_BETA_PROFILE','aws-private');vi.stubEnv('ZENITH_WAITLIST_GATE_ENABLED','1');
  vi.stubEnv('ZENITH_WAITLIST_ENABLED','0');vi.stubEnv('ZENITH_WAITLIST_ADMIN_IDS','');
  vi.stubGlobal('fetch',outbound);vi.clearAllMocks();
  fx.actor='viewer-a';fx.allow=true;
  fx.admitted.mockImplementation(async email=>fx.allow&&email==='viewer-a@fixture.invalid');
});
afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs();});

describe('actual external-first directory journey remains planning-only',()=>{
  it.each(pages)('rechecks current invitation on the %s page; sign-out, revocation and a different actor cannot inherit it',async (_name,page)=>{
    expect(typeof (await page())).toBe('object');expect(fx.admitted).toHaveBeenLastCalledWith('viewer-a@fixture.invalid');
    fx.allow=false;await expect(page()).rejects.toThrow('product redirect /waitlist');
    fx.allow=true;fx.actor='viewer-b';await expect(page()).rejects.toThrow('product redirect /waitlist');
    fx.actor=null;await expect(page()).rejects.toThrow('product redirect /login');
    expect(fx.canonical).toHaveBeenCalledTimes(3);expect(outbound).not.toHaveBeenCalled();
  });
  it('reaches an actual existing-Postgres checklist from the source listing, not a synthetic form or active connection',async()=>{
    const samples=mount(await SamplesPage());expect(finder(samples,'/samples/railway')).toBeTruthy();
    const dir=mount(await DirectoryPage());
    const filter=[...dir.querySelectorAll<HTMLButtonElement>('button')].find(b=>text(b).startsWith('External candidates'));expect(filter).toBeTruthy();click(filter!);
    const search=dir.querySelector<HTMLInputElement>('input[aria-label="Search Railway templates"]');expect(search).toBeTruthy();type(search!,'PostgreSQL');
    const row=[...dir.querySelectorAll<HTMLElement>('ol details')].find(d=>d.querySelector('a[href="https://railway.com/deploy/postgres"]'));
    expect(row).toBeTruthy();const summary=row!.querySelector('summary')!;click(summary);
    const jump=finder(row!,'/samples/railway/connections#postgres');expect(jump).toBeTruthy();
    const recipes=mount(await ConnectionsPage()),group=recipes.querySelector<HTMLElement>('#postgres');expect(group).toBeTruthy();
    // The fragment may target the actual heading or its surrounding semantic group.
    const near=group!.matches('section,article,li,details')?group!:group!.closest('section,article,li,details')??group!.parentElement!;
    expect(text(near)).toMatch(/direct/i);expect(text(near)).toMatch(/session pooler/i);expect(text(near)).toMatch(/transaction pooler/i);
    expect(text(near)).toContain('5432');expect(text(near)).toContain('6543');expect(text(near)).toMatch(/TLS/i);
    expect(text(near)).toMatch(/not supported for release/i);expect(text(near)).toMatch(/requires qualification/i);
    expect(recipes.querySelector('form,input[type="password"],input[type="url"],textarea')).toBeNull();
    expect([...recipes.querySelectorAll('button,a')].map(text)).not.toContain('Test connection');
    expect(outbound).not.toHaveBeenCalled();
  });
  it('differentiates the Supabase product from full-platform or app-deployment authority and never calls the template',async()=>{
    const dir=mount(await DirectoryPage()),search=dir.querySelector<HTMLInputElement>('input[aria-label="Search Railway templates"]')!;type(search,'Supabase');
    const row=dir.querySelector<HTMLElement>('ol details');expect(row).toBeTruthy();click(row!.querySelector('summary')!);
    const link=finder(row!,'/samples/railway/connections#supabase-auth');expect(link).toBeTruthy();
    const guide=mount(await ConnectionsPage()),group=guide.querySelector<HTMLElement>('#supabase-auth');expect(group).toBeTruthy();
    const near=group!.matches('section,article,li,details')?group!:group!.closest('section,article,li,details')??group!.parentElement!;
    expect(text(near)).toMatch(/gateway/i);expect(text(near)).toMatch(/signup|sign-up/i);expect(text(near)).toMatch(/admin/i);expect(text(near)).toMatch(/requires qualification/i);
    for(const e of [dir,guide]){
      expect(e.querySelector('input[type="password"],iframe,form[action]')).toBeNull();
      expect([...e.querySelectorAll('a')].filter(a=>a.href.startsWith('https://')).every(a=>a.rel.includes('noreferrer')&&a.target==='_blank')).toBe(true);
    }
    expect(outbound).not.toHaveBeenCalled();
  });
});
