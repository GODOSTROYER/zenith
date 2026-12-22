import { Fragment } from "react";
import type { Metadata } from "next";
import { ArrowLeft, ArrowRight, ChevronDown } from "lucide-react";
import { requireProductPageAccess } from "@/lib/waitlist/enforcement";
import { githubStarterGuide, starterGuideIds, starterImportHandoff, starterLimitCopy, type StarterGuideId } from "@/lib/templates/github-starter-recipes";
import { GUIDES_HREF } from "../railway/guide-links";

export const metadata: Metadata = { title: "GitHub starter guides · Zenith" };
export const dynamic = "force-dynamic";
const focus = "rounded-ctl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus";
const link = focus + " inline-flex min-h-10 items-center gap-2 text-sm font-medium text-ink-mute underline underline-offset-4 hover:text-ink";

function StarterRow({ id }: { id: StarterGuideId }) {
  const guide = githubStarterGuide(id);
  const db = guide.data.kind === "existing-postgresql";
  const layout = guide.exampleLayout;
  return <li className="border-b border-line"><details id={id} name="github-starter" open={id === starterGuideIds[0]} className="group scroll-mt-6">
    <summary className={focus + " grid min-h-14 cursor-pointer list-none grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 px-2 py-2 hover:bg-bg1 sm:grid-cols-[minmax(0,1fr)_auto_auto] [&::-webkit-details-marker]:hidden"}>
      <span className="font-medium">{guide.title}</span>
      <span className="hidden text-xs text-ink-mute sm:block">{db ? "Your PostgreSQL" : "No database in this guide"}</span>
      <ChevronDown size={16} aria-hidden="true" className="text-ink-mute group-open:rotate-180"/>
    </summary>
    <div className="mb-4 rounded-panel border border-line bg-bg1 p-4 sm:p-5">
      <p className="text-sm font-medium">{guide.shape}</p>
      {guide.sourceExample && <section aria-label="Example source" className="mt-2 text-[13px] leading-5 text-ink-mute">
        <p>Source only: from a Zenith checkout, copy just <code className="break-all text-ink">{guide.sourceExample.folder}</code> into a small GitHub repository you control. Select its root (<code>.</code>) in GitHub setup. Don’t import the Zenith monorepo.</p>
        <p className="mt-1">In the service draft, confirm {guide.sourceExample.draftVariables.map((value,i)=><Fragment key={value}>{i === 0 ? "" : ", "}<code className="text-ink">{value}</code></Fragment>)}; Dockerfile defaults don’t fill these draft fields. Declare <code className="text-ink">{guide.sourceExample.versionedSecret}</code> by name only.</p>
      </section>}
      <div className="mt-3 rounded-ctl border border-line px-3 py-2">
        <p className="text-xs font-medium text-ink-mute">Example layout · . means repository root</p>
        <dl className="mt-2 grid gap-x-4 gap-y-2 sm:grid-cols-3">
          {([["App folder",layout.root],["Dockerfile",layout.dockerfile],["Build context",layout.context]] as const).map(([label,path])=>
            <div key={label}><dt className="text-xs text-ink-mute">{label}</dt><dd className="break-all font-mono text-sm">{path}</dd></div>)}
        </dl>
      </div>
      <ul className="mt-3 list-disc space-y-1 pl-4 text-[13px] leading-5">
        <li>{guide.buildCheck}</li><li>{guide.runtimeCheck}</li>
      </ul>
      {guide.data.kind === "existing-postgresql" && <p className="mt-3 text-[13px] leading-5 text-ink-mute">{!guide.data.profilesToQualify.includes("postgres-session-pooler") ? "Qualify the provider’s direct PostgreSQL hostname over TLS on port 5432; this example does not assume pooling." : "Qualify the exact direct or session endpoint on port 5432."} Project Variables are shared. Don’t enter a production credential there. This guide doesn’t enroll an environment-specific value. You own the database and backups.{" "}
        <a className={focus+" font-medium text-signal-text underline underline-offset-4"} href={GUIDES_HREF+"#postgres"}>Review PostgreSQL connection modes</a>.</p>}
      <p className="mt-3 border-t border-line pt-2 text-[13px] leading-5 text-ink-mute"><strong className="font-medium text-ink">Before release: </strong>{starterLimitCopy[guide.limit]}</p>
    </div>
  </details></li>;
}

/** A static guide behind the normal product admission gate. No selected
 * workspace, authorized repository or source proof is implied by a guide. */
export default async function GithubStarterGuidesPage() {
  await requireProductPageAccess();
  return <main id="main" className="min-h-screen bg-bg0 px-5 py-7 text-ink sm:px-10 lg:px-16">
    <div className="mx-auto max-w-4xl">
      <nav aria-label="Starter guide navigation"><a className={link} href="/samples"><ArrowLeft size={15} aria-hidden="true"/>Back to sample projects</a></nav>
      <header className="mb-6 mt-7 max-w-2xl"><h1 className="app-page-title">GitHub starter guides</h1>
        <p className="mt-2 text-sm leading-6 text-ink-mute">Bring your own repository. These five checklists don’t copy an app, inspect your code or deploy anything.</p></header>
      <section aria-labelledby="guide-heading"><h2 id="guide-heading" className="mb-2 text-base font-semibold">Choose your app</h2>
        <ul className="border-t border-line">{starterGuideIds.map(id=><StarterRow key={id} id={id}/>)}</ul>
      </section>
      <section aria-labelledby="import-heading" className="mt-6">
        <h2 id="import-heading" className="text-base font-semibold">From your repository to a draft</h2>
        <ol className="my-3 grid gap-3 sm:grid-cols-3">
          <li><h3 className="text-sm font-medium">1. Choose a project</h3><p className="mt-1 text-[13px] leading-5 text-ink-mute">A workspace admin names a new project, or opens <strong className="font-medium">Add your first service → Import from GitHub</strong> in an existing empty project.</p></li>
          <li><h3 className="text-sm font-medium">2. Check the source</h3><p className="mt-1 text-[13px] leading-5 text-ink-mute">Grant the GitHub App access to the chosen repository. Select the branch and app folder; check the Dockerfile and build context at the inspected commit. GitHub sign-in alone does not grant access.</p></li>
          <li><h3 className="text-sm font-medium">3. Review the draft</h3><p className="mt-1 text-[13px] leading-5 text-ink-mute">Confirm one web process, its port and health path before adding it. Resolve required external services separately. Importing is not deployment approval.</p></li>
        </ol>
        <a className={link+" text-signal-text"} href={starterImportHandoff.href}>Open GitHub setup for my repository<ArrowRight size={15} aria-hidden="true"/></a>
        <p className="text-xs text-ink-mute">Opens the project-name form. No repository or cloud account is selected for you.</p>
        <details className="mt-3 text-[13px] text-ink-mute"><summary className={focus+" w-fit cursor-pointer py-2 font-medium"}>What if my repository is too large?</summary>
          <p className="max-w-xl leading-5">The importer reads the whole repository archive before inspecting an app folder. Selecting a subfolder won’t make an oversized repository fit. Import a small, independently buildable app repository instead.</p></details>
      </section>
    </div>
  </main>;
}
