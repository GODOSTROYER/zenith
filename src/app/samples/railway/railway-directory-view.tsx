'use client';
import {useLayoutEffect,useMemo,useRef,useState} from 'react';
import {ArrowLeft,ArrowRight,ArrowUpRight,Box,ChevronDown,Info,Link2} from 'lucide-react';
import {GUIDES_HREF,railwayGuideLink} from './guide-links';
import {SearchField} from '@/components/ui/search-field';
import {DIRECTORY_PAGE_SIZE,matchRailwayEntries,type ConnectionFilter,type DirectoryOrder,type RailwayDirectory,type RailwayTemplate} from '@/lib/templates/railway-directory';

const focus='rounded-ctl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus';
const link=focus+' inline-flex min-h-10 items-center gap-1.5 text-sm font-medium text-signal-text underline underline-offset-4 hover:text-ink';
const select=focus+' min-h-11 w-full cursor-pointer border border-control-line bg-bg2 px-3 text-sm font-medium text-ink';
const pager=focus+' inline-flex min-h-10 items-center gap-1.5 px-2 text-sm font-medium hover:underline aria-disabled:text-ink-mute aria-disabled:no-underline';
const label='mb-1 block text-xs font-medium text-ink-mute';
const safeDate=(s:string)=>new Intl.DateTimeFormat('en-GB',{timeZone:'UTC',day:'numeric',month:'short',year:'numeric'}).format(new Date(s+'T00:00:00Z'));
function SourceLink({entry}:{entry:RailwayTemplate}){
  return <a href={entry.sourceUrl} target="_blank" rel="noopener noreferrer external" className={link}>View on Railway<span className="sr-only">: {entry.name} (opens in a new tab)</span><ArrowUpRight size={15} aria-hidden="true"/></a>;
}
function Entry({entry}:{entry:RailwayTemplate}){
  const Icon=entry.externalConnection?Link2:Box;
  const guide=railwayGuideLink(entry);
  const note=entry.notes?.replace(/ Candidate only; availability needs separate verification\.$/u,'');
  return <li value={entry.rank} className="border-b border-line"><details name="railway-template-details" className="group">
    <summary className={focus+' grid min-h-14 cursor-pointer list-none grid-cols-[2.3rem_minmax(0,1fr)_auto] items-center gap-x-2 px-1 py-2 hover:bg-bg1 sm:grid-cols-[2.9rem_minmax(0,1.3fr)_minmax(8rem,0.65fr)_minmax(9rem,0.55fr)_auto] sm:gap-x-3 [&::-webkit-details-marker]:hidden'}>
      <span className="font-mono text-xs tabular-nums text-ink-mute"><span className="sr-only">Source position </span>#{entry.rank}</span>
      <span className="min-w-0"><span className="block break-words text-[15px] font-medium tracking-tight text-ink">{entry.name}</span><span className="text-xs text-ink-mute sm:hidden">{entry.category} · {entry.externalConnection?'External candidate':'Reference only'}</span></span>
      <span className="hidden text-[13px] text-ink-mute sm:block">{entry.category}</span>
      <span className="hidden items-center gap-1.5 text-xs text-ink-mute sm:flex"><Icon size={14} aria-hidden="true"/>{entry.externalConnection?'External candidate':'Reference only'}</span>
      <ChevronDown size={15} className="text-ink-mute group-open:rotate-180" aria-hidden="true"/>
    </summary>
    <div className="mb-3 ml-1 rounded-ctl border border-line bg-bg1 px-4 pt-3 sm:ml-[3.65rem]">
      <h3 className="text-sm font-medium text-ink">{entry.externalConnection?'Using an existing service':'About this template'}</h3>
      {note&&<p className="mt-1 max-w-3xl break-words text-[13px] leading-5 text-ink-mute">{note}</p>}
      <p className="mt-1 max-w-3xl text-[13px] leading-5 text-ink-mute">{entry.externalConnection?
        'Compare the protocol, credentials and network access your app needs. No connection has been tested here.':
        'Read the listing for its services and setup requirements. Inclusion here does not mean Zenith can host this stack.'}</p>
      {entry.publishedProjects!==undefined&&<p className="mt-2 text-xs tabular-nums text-ink-mute">Projects in Railway’s snapshot: {entry.publishedProjects.toLocaleString('en-US')}</p>}
      <div className="flex flex-wrap items-center gap-x-5">{guide&&<a href={guide.href} className={link}>{guide.label}<ArrowRight size={14} aria-hidden="true"/></a>}<SourceLink entry={entry}/></div>
    </div>
  </details></li>;
}

export function RailwayDirectoryView({directory}:{directory:RailwayDirectory}){
  const {entries,method}=directory;
  const [query,setQuery]=useState(''),[category,setCategory]=useState(''),[status,setStatus]=useState<ConnectionFilter>('all');
  const [sort,setSort]=useState<DirectoryOrder>('external'),[page,setPage]=useState(1);
  const search=useRef<HTMLInputElement>(null),resultHeading=useRef<HTMLHeadingElement>(null);
  const requestedPage=useRef<number|null>(null);
  const categories=useMemo(()=>[...new Set(entries.map(e=>e.category))].sort((a,b)=>a.localeCompare(b,'en')),[entries]);
  const countExternal=useMemo(()=>entries.filter(e=>e.externalConnection).length,[entries]);
  const results=useMemo(()=>matchRailwayEntries(entries,query,category,status,sort),[entries,query,category,status,sort]);
  const pageCount=Math.max(1,Math.ceil(results.length/DIRECTORY_PAGE_SIZE)),currentPage=Math.min(page,pageCount);
  const offset=(currentPage-1)*DIRECTORY_PAGE_SIZE, shown=results.slice(offset,offset+DIRECTORY_PAGE_SIZE);
  // Only an explicit page turn moves focus. Typing/filtering must leave the current control alone.
  function turnPage(next:number){
    if(next<1||next>pageCount||next===currentPage)return;
    requestedPage.current=next;
    setPage(next);
  }
  useLayoutEffect(()=>{
    if(requestedPage.current!==currentPage)return;
    requestedPage.current=null;
    const heading=resultHeading.current;
    if(!heading)return;
    heading.focus({preventScroll:true});
    heading.scrollIntoView?.({block:'start',behavior:'instant'});
  },[currentPage]);
  const tabs:readonly [ConnectionFilter,string,number][]=[['all','All templates',entries.length],['external','External candidates',countExternal],['reference','Reference only',entries.length-countExternal]];
  const clear=()=>{setQuery('');setCategory('');setStatus('all');setPage(1);search.current?.focus();};
  const basis=method.rankingBasis==='verified-usage'?'Ranked by published project count':method.rankingBasis==='marketplace-order'?'Marketplace order':'Curated order';
  return <section data-railway-directory aria-label="Template directory" className="pb-8">
    <a href={GUIDES_HREF} className={link+' mb-1'}>Explore external connection guides<ArrowRight size={14} aria-hidden="true"/></a>
    <details className="group mb-5"><summary className={focus+' inline-flex min-h-9 cursor-pointer list-none items-center gap-1.5 text-xs text-ink-mute underline underline-offset-4 [&::-webkit-details-marker]:hidden'}>
      <Info size={14} aria-hidden="true"/> {basis} · <time dateTime={method.snapshotDate}>{safeDate(method.snapshotDate)}</time><span className="sr-only">. About the snapshot</span><ChevronDown size={12} aria-hidden="true" className="group-open:rotate-180"/>
    </summary><div className="mt-1 max-w-3xl border-l-2 border-line pl-3 text-[13px] leading-5 text-ink-mute"><p>{method.rankingMethod}</p>{method.rankingBasis==='verified-usage'&&<p className="mt-1">{method.uniquePublicTemplates?`Top ${entries.length} of ${method.uniquePublicTemplates.toLocaleString('en-US')} listings. `:''}Projects is Railway’s published counter, not a count of active users, verified connections or successful Zenith deployments.</p>}<p className="mt-1">Source positions stay fixed when you filter or reorder the list. An external candidate has a service interface; that is not a verified Zenith connection.</p><a className={link} href={method.sourceUrl} target="_blank" rel="noopener noreferrer external">Ranking source<span className="sr-only"> (opens in a new tab)</span><ArrowUpRight size={14} aria-hidden="true"/></a></div></details>
    <div role="group" aria-label="Filter by connection path" className="mb-4 flex flex-wrap items-center gap-2">
      {tabs.map(([key,name,count])=><button key={key} type="button" aria-pressed={status===key} onClick={()=>{setStatus(key);setPage(1);}}
        className={focus+' inline-flex min-h-10 items-center gap-2 rounded-full border px-3 text-[13px] font-medium '+(status===key?'border-ink bg-ink text-bg0':'border-line text-ink-mute hover:border-control-line hover:text-ink')}>
        {name}<span className="font-mono text-xs tabular-nums" aria-hidden="true">{count}</span></button>)}
    </div>
    <div className="grid gap-3 sm:grid-cols-[minmax(0,1.6fr)_minmax(9rem,0.85fr)_minmax(9rem,0.65fr)]">
      <div><label htmlFor="railway-template-search" className={label}>Search</label><SearchField id="railway-template-search" ref={search} size="lg" label="Search Railway templates" placeholder="Find a template by name or category" value={query} onValueChange={v=>{setQuery(v);setPage(1);}}/></div>
      <label><span className={label}>Category</span><select className={select} value={category} onChange={e=>{setCategory(e.target.value);setPage(1);}}><option value="">All categories</option>{categories.map(c=><option key={c} value={c}>{c}</option>)}</select></label>
      <label><span className={label}>Order</span><select className={select} value={sort} onChange={e=>{setSort(e.target.value==='rank'?'rank':'external');setPage(1);}}><option value="external">External first</option><option value="rank">Source rank</option></select></label>
    </div>
    <h2 ref={resultHeading} tabIndex={-1} className={focus+' my-4 w-fit scroll-mt-4 text-xs font-normal tabular-nums text-ink-mute'}>
      <span className="sr-only">Template results: </span><span role="status" aria-live="polite" aria-atomic="true">{shown.length?`${offset+1}–${offset+shown.length} of ${results.length} templates · Page ${currentPage} of ${pageCount}`:'0 matching templates'}</span>
    </h2>
    {shown.length?<ol aria-label="Directory results" className="border-t border-line">{shown.map(e=><Entry key={e.sourceUrl} entry={e}/>)}</ol>:<div className="rounded-panel border border-line p-5"><h2 className="text-base font-medium">No matches</h2><p className="mt-1 text-sm text-ink-mute">Try a different name or category.</p><button type="button" className={link} onClick={clear}>Clear filters</button></div>}
    {pageCount>1&&<nav aria-label="Template pages" className="mt-3 flex items-center justify-between gap-2"><button type="button" className={pager} aria-disabled={currentPage===1} onClick={()=>turnPage(currentPage-1)}><ArrowLeft size={15} aria-hidden="true"/>Previous page</button><button type="button" className={pager} aria-disabled={currentPage===pageCount} onClick={()=>turnPage(currentPage+1)}>Next page<ArrowRight size={15} aria-hidden="true"/></button></nav>}
    <style>{'@media (forced-colors:active){[data-railway-directory] .ui-input:focus-within{outline:2px solid Highlight;outline-offset:2px}[data-railway-directory] [aria-pressed="true"]{border:2px solid Highlight}}'}</style>
  </section>;
}
