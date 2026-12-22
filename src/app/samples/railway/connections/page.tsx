import type {Metadata} from 'next';
import {ArrowLeft,ChevronDown} from 'lucide-react';
import {requireProductPageAccess} from '@/lib/waitlist/enforcement';
import {externalConnectionRecipes,externalRecipePresentation,type ExternalRecipePresentation} from '@/lib/view/external-connection-recipes';

export const metadata:Metadata={title:'External connection guides · Zenith'};
export const dynamic='force-dynamic';
const focus='rounded-ctl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus';
function GuideRow({recipe:r,anchor=false}:{recipe:ExternalRecipePresentation;anchor?:boolean}){
  return <li id={anchor?r.family:undefined} tabIndex={anchor?-1:undefined} className={focus+' scroll-mt-6 border-b border-line'}><details name="railway-connection-guide" className="group">
    <summary className={focus+' grid min-h-12 cursor-pointer list-none grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 px-2 py-2 hover:bg-bg1 sm:grid-cols-[minmax(0,1fr)_auto_auto] [&::-webkit-details-marker]:hidden'}>
      <span className="text-[14px] font-medium"><span>{r.title}</span><span className="block text-xs font-normal text-ink-mute sm:hidden">{r.statusLabel}</span></span><span className="hidden text-xs text-ink-mute sm:block">{r.statusLabel}</span><ChevronDown aria-hidden="true" size={15} className="text-ink-mute group-open:rotate-180"/></summary>
    <div className="mb-3 rounded-ctl border border-line bg-bg1 px-4 py-3"><ul aria-label={'Requirements for '+r.title} className="list-disc space-y-1 pl-4 text-[13px] leading-5 text-ink marker:text-ink-mute">{r.requirements.map(t=><li key={t}>{t}</li>)}</ul><p className="mt-2 text-xs leading-5 text-ink-mute">{r.scopeNote}</p></div>
  </details></li>;
}
export default async function RailwayConnectionsPage(){
  await requireProductPageAccess();
  const recipes=externalConnectionRecipes.map(r=>externalRecipePresentation(r.id)).filter(r=>r!==undefined);
  return <main id="main" className="min-h-screen bg-bg0 px-5 py-7 text-ink sm:px-10 lg:px-16"><div className="mx-auto max-w-4xl">
    <nav aria-label="Guide navigation"><a href="/samples/railway" className={focus+' inline-flex min-h-10 items-center gap-2 text-sm font-medium text-ink-mute underline underline-offset-4 hover:text-ink'}><ArrowLeft size={15} aria-hidden="true"/>Back to Railway templates</a></nav>
    <header className="mb-8 mt-7 max-w-2xl"><h1 className="app-page-title">External connection guides</h1>
      <p className="mt-2 text-sm leading-6 text-ink-mute">Use these checklists for a service you already run. They don’t test a connection, save credentials or enable a deployment.</p></header>
    <section id="postgres" aria-labelledby="postgres-guides" tabIndex={-1} className={focus+' mb-7 scroll-mt-6'}>
      <h2 id="postgres-guides" className="mb-2 text-base font-semibold tracking-tight">PostgreSQL connection modes</h2>
      <ul className="border-t border-line">{recipes.filter(r=>r.family==='postgres').map(r=><GuideRow key={r.id} recipe={r}/>)}</ul>
    </section>
    <section aria-labelledby="other-guides" className="mb-7">
      <h2 id="other-guides" className="mb-2 text-base font-semibold tracking-tight">Other connection and storage guides</h2>
      <ul className="border-t border-line">{recipes.filter(r=>r.family!=='postgres').map(r=><GuideRow key={r.id} recipe={r} anchor/>)}</ul>
    </section>
  </div></main>;
}
