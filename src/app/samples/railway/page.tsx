import type {Metadata} from 'next';
import {ArrowLeft, ArrowUpRight} from 'lucide-react';
import {requireProductPageAccess} from '@/lib/waitlist/enforcement';
import {railwayDirectorySnapshot} from '@/lib/templates/railway-directory';
import {RailwayDirectoryView} from './railway-directory-view';
import {GITHUB_STARTER_GUIDES_HREF} from '@/lib/templates/github-starter-recipes';

export const metadata:Metadata={title:'Railway templates · Zenith'};
export const dynamic='force-dynamic';
const link='inline-flex min-h-10 items-center gap-2 rounded-ctl text-sm font-medium text-ink-mute underline underline-offset-4 hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus';

export default async function RailwayDirectoryPage(){
  await requireProductPageAccess();
  // Only a versioned, first-party snapshot is read. No request to third parties,
  // activity on an external account or live repository/workspace data on view.
  const [rows,method]=await Promise.all([import('@/lib/templates/railway-top100.json'),import('@/lib/templates/railway-top100-method.json')]);
  const directory=railwayDirectorySnapshot(rows.default,method.default);
  return <main id="main" className="min-h-screen bg-bg0 px-5 py-7 text-ink sm:px-10 lg:px-16"><div className="mx-auto max-w-5xl">
    <nav aria-label="Template navigation" className="flex flex-wrap items-center justify-between gap-x-4"><a href="/samples" className={link}><ArrowLeft size={15} aria-hidden="true"/>Back to sample projects</a>
      <a href={GITHUB_STARTER_GUIDES_HREF} className={link}>Zenith GitHub starter guides</a></nav>
    <header className="mb-6 mt-7 max-w-2xl"><h1 className="app-page-title text-ink">Railway templates</h1>
      <p className="mt-2 text-sm leading-6 text-ink-mute">{directory ? `Browse ${directory.entries.length} third-party listings from Railway. ` : 'This is a third-party directory. '}A listing is not a verified Zenith deployment template or connection.</p></header>
    {directory?<RailwayDirectoryView directory={directory}/>:<section aria-label="Directory unavailable" className="rounded-panel border border-line p-5"><h2 className="font-medium">Template list unavailable</h2><p className="mt-1 text-sm text-ink-mute">The complete snapshot couldn’t be verified.</p><a href="https://railway.com/deploy" rel="external noreferrer noopener" target="_blank" className={link}>Browse Railway’s marketplace<span className="sr-only"> (opens in a new tab)</span><ArrowUpRight size={14} aria-hidden="true"/></a></section>}
  </div></main>;
}
