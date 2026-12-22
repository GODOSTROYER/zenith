"use client";

import { useId, useState, type Ref } from "react";
import Link from "next/link";
import { ArrowRight, ChevronDown, Compass, RotateCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Drawer } from "@/components/ui/drawer";
import { EmptyHero } from "@/components/ui/empty-hero";
import { useGuide } from "@/components/guide/guide-context";
import { workspaceAccessGuidance } from "@/components/guide/content/workspace-access";
import { useWorkspaceEntryFocus } from "./use-workspace-entry-focus";
import { WorkspaceEntryArt } from "./workspace-entry-art";
import stage from "./workspace-entry.module.css";
import { ImportGithubButton, NewProjectButton, NEW_PROJECT_HREF, useWorkspaceFirstEntryAccess } from "./new-project-button";

/** A read-only catalog, not the provider-selection step of the setup wizard. */
export const SAMPLE_PROJECTS_HREF="/samples";
const focus="rounded-ctl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus";
const quiet=focus+" inline-flex min-h-11 items-center gap-1.5 text-[13px] font-medium text-ink-mute underline decoration-line-strong underline-offset-4 hover:text-ink";
const primary=focus+" inline-flex min-h-11 items-center gap-2 bg-signal px-5 text-[14px] font-semibold text-on-signal hover:bg-signal-strong";

function SampleLink(){return <Link href={SAMPLE_PROJECTS_HREF} prefetch={false} className={quiet}>Browse sample projects <ArrowRight size={13} aria-hidden="true"/></Link>;}
/** A lesson, not a second import. Do not show an inert control before the
 * scoped provider knows the current role and can actually anchor its tour. */
function WorkspaceTourButton() {
  const guide=useGuide();
  if(!guide?.canStartWorkspaceTour)return null;
  const open=guide.activeTour==="workspace"||guide.activeTour==="projects"||guide.activeTour==="access";
  return <button type="button" aria-haspopup="dialog" aria-expanded={open}
    className={focus+" inline-flex min-h-9 items-center gap-1.5 text-xs text-ink-mute underline decoration-line-strong underline-offset-4 hover:text-ink [@media(pointer:coarse)]:min-h-11"}
    onClick={e=>guide.startTour("workspace",e.currentTarget)}>
    <Compass size={14} aria-hidden="true"/>Workspace tour
  </button>;
}
function GithubHelp(){
  return <details className="group w-fit max-w-full">
    <summary className={focus+" flex min-h-8 w-fit cursor-pointer list-none items-center gap-1.5 text-xs text-ink-mute hover:text-ink [&::-webkit-details-marker]:hidden"}>
      <ChevronDown size={13} aria-hidden="true" className="transition-transform group-open:rotate-180 motion-reduce:transition-none"/>What happens on import?
    </summary>
    <p className="max-w-[50ch] pb-2 text-xs leading-5 text-ink-mute">Saving the project name creates an empty Sandbox environment record. GitHub sign-in doesn’t grant repository access: you choose repositories through the GitHub App. Review what Zenith detects before adding a service to your draft.</p>
  </details>;
}
function ViewerEntry({headingRef}:{headingRef:Ref<HTMLHeadingElement>}){
  const [open,setOpen]=useState(false);
  return <>
    <EmptyHero headingRef={headingRef} title="No projects in this workspace yet"
      primary={<Button variant="primary" data-tour="get-access" onClick={()=>setOpen(true)}>How to get access</Button>}
      footer={<div className="flex flex-wrap items-center justify-center gap-x-5"><SampleLink/><WorkspaceTourButton/></div>}>
      You can view this workspace’s projects. Ask an admin if you need to create one.
    </EmptyHero>
    <Drawer open={open} onClose={()=>setOpen(false)} title="How to get access" footer={<Button block onClick={()=>setOpen(false)}>Done</Button>}>
      <p className="text-sm leading-6 text-ink-mute">{workspaceAccessGuidance}</p>
      <Link className={quiet+" mt-3"} href="/workspace/team" prefetch={false}>See workspace members <ArrowRight size={13} aria-hidden="true"/></Link>
    </Drawer>
  </>;
}
interface Props {expectedWorkspaceId?:string}
export function FirstProject({expectedWorkspaceId}:Props={}) {
  const access=useWorkspaceFirstEntryAccess(expectedWorkspaceId);
  const {rememberRetry,headingRef}=useWorkspaceEntryFocus(expectedWorkspaceId,access.identityKey,access.state);
  const reason=useId();
  if(access.state==="admin")return <EmptyHero headingRef={headingRef} className={stage.stage} title="Create your first project"
    illustration={<WorkspaceEntryArt repository/>} illustrationInteractive illustrationAfterCopy
    primary={<ImportGithubButton size="lg" primary label="Start GitHub import" expectedWorkspaceId={expectedWorkspaceId}/>}
    footer={<div className="space-y-1">
      <div className={stage.alternatives}><Link href={NEW_PROJECT_HREF} prefetch={false} className={quiet}>Create an empty project</Link><SampleLink/></div>
      <div className="flex flex-wrap items-start gap-x-5"><GithubHelp/><WorkspaceTourButton/></div>
    </div>}>
    Choose which repositories Zenith can read. Nothing deploys on import.
  </EmptyHero>;
  if(access.state==="editor")return <EmptyHero headingRef={headingRef} title="Create your first project"
    primary={<NewProjectButton size="lg" label="Create a project" expectedWorkspaceId={expectedWorkspaceId}/>} footer={<div className="flex flex-wrap items-center justify-center gap-x-5"><SampleLink/><WorkspaceTourButton/></div>}>
    Start with an empty project. A workspace admin can connect a GitHub repository later.
  </EmptyHero>;
  if(access.state==="viewer")return <ViewerEntry key={access.identityKey} headingRef={headingRef}/>;
  const pending=access.state==="checking",denied=access.state==="denied",expired=denied&&!!access.signInHref;
  return <EmptyHero headingRef={headingRef} title={pending?"Checking workspace access":expired?"Sign in to your workspace":denied?"Workspace access unavailable":"Workspace access couldn’t be loaded"}
    primary={pending?undefined:expired?<Link className={primary} href={access.signInHref!} prefetch={false}>Sign in</Link>:
      access.retry&&!denied?<button type="button" aria-describedby={reason} className={primary} onClick={e=>{rememberRetry(e.currentTarget);access.retry?.();}}><RotateCw size={15} aria-hidden="true"/>Reload workspace access</button>:undefined}
    footer={<div className="text-center"><SampleLink/></div>}>
    <span id={reason} role="status">{pending?"Checking which project actions are available.":expired?"Sign in again to see projects and import options.":denied?"Ask a workspace admin to check your access.":"Reload to check which project actions are available."}</span>
  </EmptyHero>;
}
