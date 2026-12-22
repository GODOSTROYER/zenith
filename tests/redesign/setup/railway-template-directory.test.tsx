import {act} from 'react';
import {afterEach,describe,expect,it,vi} from 'vitest';
import {button,click,mount,type} from '../../screens/platform/render';
import RailwayDirectoryPage from '@/app/samples/railway/page';
import RailwayConnectionsPage from '@/app/samples/railway/connections/page';
import SamplesPage from '@/app/samples/page';
import {railwayGuideLink} from '@/app/samples/railway/guide-links';
import {matchRailwayEntries,railwayDirectorySnapshot} from '@/lib/templates/railway-directory';
import actual from '@/lib/templates/railway-top100.json';
import method from '@/lib/templates/railway-top100-method.json';

const gate=vi.hoisted(()=>vi.fn(async()=>{}));
vi.mock('@/lib/waitlist/enforcement',()=>({requireProductPageAccess:gate}));
afterEach(()=>{gate.mockReset();vi.unstubAllGlobals();});
const select=(el:HTMLSelectElement,value:string)=>act(()=>{el.value=value;el.dispatchEvent(new Event('change',{bubbles:true}));});
const rows=(el:HTMLElement)=>Array.from(el.querySelectorAll('ol[aria-label="Directory results"] > li'));
const findSource=(el:HTMLElement,code:string)=>el.querySelector(`a[href="https://railway.com/deploy/${code}"]`)?.closest('details');
const unsafeSelector='input[type=password],form,iframe,script,img,a[download]';

describe('read-only external-first Railway template directory',()=>{
  it('uses the actual immutable top 100: preserves authentic case-sensitive source IDs, reported counters and ties; never renumbers by connection fit',()=>{
    const d=railwayDirectorySnapshot(actual,method)!;expect(d.entries).toHaveLength(100);
    expect(d.entries.filter(r=>r.externalConnection)).toHaveLength(20);expect(new Set(d.entries.map(r=>r.sourceUrl)).size).toBe(100);
    expect(d.entries[0]).toMatchObject({rank:1,name:'PostgreSQL',publishedProjects:403305});
    expect(d.entries[2]).toMatchObject({rank:3,name:'n8n (w/ workers)',externalConnection:false});
    const external=matchRailwayEntries(d.entries,'','','all','external');expect(external[2].rank).toBe(4);
    expect(matchRailwayEntries(d.entries,'dirECTUS','','all','rank').map(r=>r.sourceUrl)).toEqual(['https://railway.com/deploy/2fy758','https://railway.com/deploy/directus-official']);
    expect(matchRailwayEntries(d.entries,'n8n','Storage','external','rank')).toEqual([]);
  });
  it('never uses an incomplete list, foreign URL, inconsistent counter or duplicate rank as a complete verified marketplace snapshot',()=>{
    const patch=(a:Record<string,unknown>)=>[Object.assign({},actual[0],a),...actual.slice(1)];
    for(const input of [actual.slice(1),patch({rank:2}),patch({sourceUrl:'https://railway.com.evil.invalid/deploy/postgres'}),patch({sourceUrl:'https://x@railway.com/deploy/postgres'}),patch({sourceUrl:actual[1].sourceUrl}),patch({sourceUrl:'https://railway.com/deploy/postgres?token=not-real'})])expect(railwayDirectorySnapshot(input,method)).toBeNull();
    expect(railwayDirectorySnapshot(actual,{...method,snapshotDate:'2026-02-30'})).toBeNull();
    expect(railwayDirectorySnapshot(actual,{...method,usageEvidence:method.usageEvidence.map((x,i)=>i===1?{...x,projects:500000}:x)})).toBeNull();
    expect(railwayDirectorySnapshot(actual,{...method,usageEvidence:method.usageEvidence.map((x,i)=>i===0?{...x,code:'other-record'}:x)})).toBeNull();
  });
  it('gates both exact destinations, and never renders or performs discovery before authorization',async()=>{
    const io=vi.fn(()=>{throw Error('no provider discovery');});vi.stubGlobal('fetch',io);
    for(const page of [RailwayDirectoryPage,RailwayConnectionsPage]){gate.mockRejectedValueOnce(new Error('Admission required'));await expect(page()).rejects.toThrow('Admission required');}
    expect(gate).toHaveBeenCalledTimes(2);expect(io).not.toHaveBeenCalled();
  });
  it('navigates from the original 7 samples through real catalog ranks, external filtering, category/search and paging without requests, credentials or deploy actions',async()=>{
    const io=vi.fn(()=>{throw Error('no provider or workspace calls');});vi.stubGlobal('fetch',io);
    const home=mount(await SamplesPage());expect(home.querySelectorAll('details')).toHaveLength(7);expect(home.querySelector('a[href="/samples/railway"]')).not.toBeNull();
    const host=mount(await RailwayDirectoryPage());expect(host.querySelector('h1')?.textContent).toBe('Railway templates');expect(rows(host)).toHaveLength(15);
    expect(host.querySelector('header p')?.textContent).toContain('100 third-party listings from Railway. A listing is not a verified Zenith deployment template or connection.');
    expect(host.querySelector('time')?.dateTime).toBe('2026-12-22');expect(host.textContent).toMatch(/project count/i);expect(host.textContent).toContain('8,574');
    expect(rows(host)[2].textContent).toContain('MongoDB');expect(rows(host)[2].textContent).toContain('#4');
    const pg=findSource(host,'postgres')!;click(pg.querySelector('summary')!);expect(pg.open).toBe(true);
    expect(pg.textContent).toContain('403,305');expect(pg.querySelector('a[href="/samples/railway/connections#postgres"]')).not.toBeNull();
    const source=pg.querySelector('a[href="https://railway.com/deploy/postgres"]')!;expect(source.getAttribute('target')).toBe('_blank');expect(source.getAttribute('rel')).toContain('noreferrer');
    click(button(host,'External candidates'));expect(host.querySelector('[role=status]')?.textContent).toBe('1–15 of 20 templates · Page 1 of 2');
    click(button(host,'Next page'));expect(rows(host)).toHaveLength(5);expect(host.querySelector('[role=status]')?.textContent).toContain('16–20');
    click(button(host,'Next page'));expect(rows(host)).toHaveLength(5);
    click(button(host,'Reference only'));expect(host.querySelector('[role=status]')?.textContent).toBe('1–15 of 80 templates · Page 1 of 6');expect(rows(host)[0].textContent).toContain('n8n (w/ workers)');
    const search=host.querySelector<HTMLInputElement>('input[type=search]')!;type(search,'postgres');select(host.querySelectorAll('select')[0],'Automation');expect(rows(host)).toHaveLength(0);
    click(button(host,'Clear filters'));expect(document.activeElement).toBe(search);expect(rows(host)).toHaveLength(15);
    select(host.querySelectorAll('select')[1],'rank');expect(rows(host)[2].textContent).toContain('n8n (w/ workers)');
    type(search,'Directus');expect(rows(host)).toHaveLength(2);expect(rows(host)[0].textContent).toContain('#33');expect(rows(host)[1].textContent).toContain('#99');
    expect(host.querySelector(unsafeSelector)).toBeNull();expect([...host.querySelectorAll('button')].map(x=>x.textContent).join(' ')).not.toMatch(/\b(deploy|install|connect now|authorize)\b/i);
    expect(gate).toHaveBeenCalledTimes(2);expect(io).not.toHaveBeenCalled();
  });
  it('reaches the real 12 guide disclosures; no supplied address, checked account, provider grant or shortcut to cloud deployment',async()=>{
    const io=vi.fn(()=>{throw Error('no third-party reads');});vi.stubGlobal('fetch',io);
    const host=mount(await RailwayConnectionsPage());expect(host.querySelector('h1')?.textContent).toBe('External connection guides');expect(host.querySelectorAll('details')).toHaveLength(12);
    expect(host.querySelector('#postgres')?.querySelectorAll('summary')).toHaveLength(3);
    const entries=[...host.querySelectorAll('#postgres details')];expect(entries[0].textContent).toMatch(/direct.*Requires qualification.*5432/s);expect(entries[1].textContent).toMatch(/session pooler.*Requires qualification/s);expect(entries[2].textContent).toMatch(/transaction pooler.*Not supported for release.*6543/s);
    expect(host.querySelector('#supabase-auth')?.textContent).toMatch(/Supabase Auth.*Requires qualification.*Never use a service-role key/s);
    expect(host.querySelector('#redis')?.textContent).toContain('Not supported for release');expect(host.querySelector('#mysql')?.textContent).toContain('Not supported for release');
    expect(railwayGuideLink({externalConnection:true,sourceUrl:'https://railway.com/deploy/mongo'})?.href).toBe('/samples/railway/connections');
    expect(railwayGuideLink({externalConnection:true,sourceUrl:'https://railway.com/deploy/SMKOEA'})?.href).toBe('/samples/railway/connections');
    expect(railwayGuideLink({externalConnection:false,sourceUrl:'https://railway.com/deploy/postgres'})).toBeNull();
    for(const item of actual){const link=railwayGuideLink(item);if(link?.href.includes('#'))expect(host.querySelector(link.href.slice(link.href.indexOf('#')))).not.toBeNull();}
    expect(host.querySelector('input,textarea,select,button,'+unsafeSelector)).toBeNull();expect(io).not.toHaveBeenCalled();
  });
});
