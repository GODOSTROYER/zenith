import { Fragment } from "react";
import { ArrowLeft, ArrowRight, Boxes, Braces, ChevronDown, Database, Globe2, Layers3, ListChecks, Mail, Timer } from "lucide-react";
import type { Metadata } from "next";
import { requireProductPageAccess } from "@/lib/waitlist/enforcement";
import { sampleCatalog, type PreviewNode } from "./catalog";
import { GITHUB_STARTER_GUIDES_HREF } from "@/lib/templates/github-starter-recipes";

export const metadata: Metadata = {title:"Sample projects"};
const focus="rounded-ctl focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-focus";
const iconFor={web:Braces,worker:Layers3,cron:Timer,static:Globe2,postgres:Database,redis:Database,object_store:Boxes,queue:ListChecks,email:Mail};
function Part({node}:{node:PreviewNode}) {
  const Icon=iconFor[node.kind];
  return <span className="inline-flex min-h-11 items-center gap-2 rounded-ctl border border-line bg-bg0 px-3 text-[13px] font-medium text-ink">
    <Icon size={15} className="text-ink-mute" aria-hidden="true"/>{node.name}
  </span>;
}
const amount=(value:number,noun:string)=>`${value} ${noun}${value===1?"":"s"}`;

/** Static product content behind the existing admission gate, separate from shell/bootstrap,
 * auth grants, sample setup and cloud provider access. Plain anchors never prefetch setup. */
export default async function SampleProjectsPage() {
  await requireProductPageAccess();
  const samples=sampleCatalog();
  return <main id="main" className="min-h-screen bg-bg0 px-5 py-7 text-ink sm:px-10 lg:px-16">
    <div className="mx-auto max-w-5xl">
      <nav aria-label="Sample navigation">
        <a className={focus+" inline-flex min-h-9 items-center gap-2 text-sm font-medium text-ink-mute underline underline-offset-4 hover:text-ink"} href="/overview">
          <ArrowLeft size={15} aria-hidden="true"/>Back to workspace
        </a>
      </nav>
      <header className="mb-7 mt-8 max-w-2xl">
        <h1 className="app-page-title text-ink">Explore sample projects</h1>
        <p className="mt-3 text-sm leading-6 text-ink-mute">See how an app fits together before you connect a provider. Browsing won’t create a project.</p>
      </header>
      <aside aria-label="GitHub starter guides" className="mb-4 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <a className={focus+" inline-flex min-h-10 items-center gap-2 text-sm font-medium text-signal-text underline underline-offset-4 hover:text-ink"} href={GITHUB_STARTER_GUIDES_HREF}>Explore GitHub starter guides<ArrowRight size={14} aria-hidden="true"/></a>
        <p className="text-xs text-ink-mute">Five checklists for a web app in your own repository.</p>
      </aside>
      <aside aria-label="Third-party template directory" className="mb-6 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-y border-line px-1 py-2">
        <a className={focus+" inline-flex min-h-10 items-center gap-2 text-sm font-medium text-signal-text underline underline-offset-4 hover:text-ink"} href="/samples/railway">Browse Railway templates<ArrowRight size={14} aria-hidden="true"/></a>
        <p className="text-xs text-ink-mute">Third-party listings and external connection requirements.</p>
      </aside>
      <section aria-label="Sample architectures" className="divide-y divide-line border-y border-line">
        {samples.map((sample,i)=><details key={sample.id} name="sample-project" open={i===0} className="group">
          <summary className={focus+" grid min-h-14 cursor-pointer list-none grid-cols-[minmax(0,1fr)_auto] items-center gap-x-6 px-1 py-3 hover:text-ink sm:grid-cols-[minmax(0,1fr)_auto_auto] [&::-webkit-details-marker]:hidden"}>
            <span className="text-base font-medium tracking-tight">{sample.name}</span>
            <span className="hidden text-xs text-ink-mute sm:block">{amount(sample.services,"service")} · {amount(sample.resources,"resource")}</span>
            <ChevronDown size={16} aria-hidden="true" className="text-ink-mute group-open:rotate-180"/>
          </summary>
          <div className="mb-4 grid gap-4 rounded-panel border border-line bg-bg1 p-4 sm:px-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.8fr)] lg:items-center lg:gap-7">
            <div>
              <p className="text-sm leading-6 text-ink">{sample.intent}</p>
              <p className="mt-1 text-xs text-ink-mute">{sample.routes?amount(sample.routes,"route")+" in this sample":"No route in this sample"}</p>
            </div>
            <div>
              <div role="group" aria-label={sample.linked?"Example dependency path":"Components in this sample"} className="flex flex-wrap items-center gap-2">
                {sample.path.map((n,idx)=><Fragment key={n.kind+"-"+idx}>{idx>0 && sample.linked&&<><ArrowRight size={13} aria-hidden="true" className="text-ink-mute"/><span className="sr-only">depends on</span></>}
                  <Part node={n}/></Fragment>)}
              </div>
              {sample.other.length>0&&<p className="mt-2 text-xs leading-5 text-ink-mute">Also included: {sample.other.map(n=>n.name).join(", ")}.</p>}
            </div>
          </div>
        </details>)}
      </section>
      <footer className="mt-6 flex flex-wrap items-center gap-x-5 gap-y-1">
        <a className={focus+" inline-flex min-h-10 items-center gap-2 font-medium text-signal-text underline underline-offset-4 hover:text-ink"} href="/onboarding?step=2">
          Set up a sample<ArrowRight size={14} aria-hidden="true"/>
        </a>
        <p className="text-xs leading-5 text-ink-mute">Setup requires a workspace and provider. Choose a sample there.</p>
      </footer>
    </div>
  </main>;
}
