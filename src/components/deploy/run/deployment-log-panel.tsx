"use client";

import { useLayoutEffect, useRef, useState, type MouseEvent } from "react";
import { ChevronUp, RefreshCw, SquareTerminal } from "lucide-react";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { LogViewer } from "@/components/ui/log-viewer";
import { useJournalWindow } from "@/lib/client/journal-window";
import { deploymentJournalCopy } from "@/lib/view/deployment-journal-copy";
import { attemptNavigationId } from "@/lib/view/attempt-navigation-id";
import { manifestScopeLabel } from "@/lib/view/service-config-comparison";
import { JOURNAL_LOADED_LIMIT, type DeploymentLogView } from "@/lib/view/deployment-log-journal";

const VIEWS = [
  { value: "deployment", label: "All events" },
  { value: "build", label: "Build notes" },
] satisfies { value: DeploymentLogView; label: string }[];
const action = "inline-flex min-h-9 min-w-9 max-w-full items-center justify-center gap-1.5 rounded-ctl px-2 text-[13px] font-medium text-ink-mute hover:bg-bg2 hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus aria-disabled:opacity-60";
function shownAttempt(value:string) {
  const id=attemptNavigationId(value); if(!id)return;
  const display=manifestScopeLabel(id,"");
  return display && display.length<=24 ? display : "…"+id.slice(-8);
}
interface JournalProps {
  deploymentId:string;
  projectId:string;
  environmentId:string;
  revisionId:string;
  initialView?:DeploymentLogView;
  /** The actual deep-link route already has a visible, focusable h2 above this section. */
  headingProvided?:boolean;
}

export function DeploymentLogPanel({deploymentId,projectId,environmentId,revisionId,initialView="deployment",headingProvided=false}:JournalProps) {
  const [view,setView]=useState<DeploymentLogView>(initialView);
  const panel=useRef<HTMLElement>(null),notice=useRef<HTMLParagraphElement>(null),sourceNote=useRef<HTMLParagraphElement>(null);
  const returnFocus=useRef<{key:string;node:HTMLButtonElement}|null>(null);
  const context=[projectId,environmentId,deploymentId,revisionId,view].join(":");
  const read=useJournalWindow({deploymentId,projectId,environmentId,revisionId},view);
  // The hook admits the exact scope and selected authority before exposing rows.
  // Check the leaf coordinates too; never draw a previous view while refreshing.
  const candidate=read.snapshot;
  const attested=candidate?.scope;
  const snapshot=read.state==="ready" && candidate?.deploymentId===deploymentId && candidate.view===view &&
    attested?.deploymentId===deploymentId && attested.projectId===projectId &&
    attested.environmentId===environmentId && attested.revisionId===revisionId ? candidate : undefined;
  const denied=read.state==="denied" || (read.state==="ready" && !snapshot);
  const copy=snapshot ? deploymentJournalCopy(snapshot) : undefined;
  const attempt=snapshot && shownAttempt(snapshot.deploymentId);
  const pending=read.state==="checking";
  const olderPending=read.olderState==="loading";
  const canLoad=!!snapshot && read.hasOlder && read.olderState!=="limit";
  const viewerKey=attested ? [context,attested.workspaceId,attested.principalId,attested.role].join(":") : context;
  function remember(e:MouseEvent<HTMLButtonElement>) {
    const node=e.currentTarget;
    returnFocus.current=node.ownerDocument.activeElement===node ? {key:context,node} : null;
  }
  // Only move focus if the user's own read removed the focused button. Passive
  // role/scope changes or a user who tabbed elsewhere must never steal focus.
  useLayoutEffect(()=>{
    const job=returnFocus.current; if(!job)return;
    const doc=job.node.ownerDocument,active=doc.activeElement;
    if(job.key!==context || (active && active!==job.node && active!==doc.body)){returnFocus.current=null;return;}
    if(pending || olderPending)return;
    returnFocus.current=null;
    if(job.node.isConnected)return;
    const destination=notice.current ?? panel.current?.querySelector<HTMLElement>('[role="region"][tabindex="0"]') ?? sourceNote.current;
    destination?.focus({preventScroll:true});
  },[context,pending,olderPending,read.olderState,read.hasOlder,read.state,viewerKey,denied]);
  return <section ref={panel} aria-label="Recorded run journal" className="min-w-0 space-y-3">
    {(!headingProvided || copy || !denied) && <header className="flex min-w-0 flex-wrap items-center justify-between gap-x-5 gap-y-2">
      {(!headingProvided || copy) && <div className="flex min-w-0 items-center gap-2.5">
        <span className="grid size-9 shrink-0 place-items-center rounded-ctl border border-line bg-bg2 text-ink-mute"><SquareTerminal size={16} aria-hidden="true"/></span>
        <div className="min-w-0">
          {!headingProvided && <h3 className="text-lg font-semibold leading-6 tracking-tight text-ink">Run journal</h3>}
          {copy && <p className="text-[13px] font-medium leading-5 text-ink">{copy.sourceLabel}</p>}
          {snapshot && <p className="flex min-w-0 flex-wrap items-baseline gap-x-2 text-xs leading-5 text-ink-mute">
            {attempt && <span>Attempt <code className="break-all font-mono text-ink">{attempt}</code></span>}
            {copy?.checked && <span>Checked <time dateTime={copy.checked.iso}>{copy.checked.full}</time></span>}
          </p>}
        </div>
      </div>}
      {!denied && <div className="ml-auto flex max-w-full flex-wrap items-center gap-x-1.5 gap-y-1">
        <SegmentedControl<DeploymentLogView> label="Journal view" size="sm" appearance="outline" value={view} options={VIEWS} onChange={setView}/>
        <button type="button" aria-label="Refresh journal" className={action} onClick={e=>{if(!pending){remember(e);read.refresh();}}} aria-disabled={pending || undefined} aria-busy={pending || undefined}><RefreshCw size={14} aria-hidden="true"/>Refresh</button>
      </div>}
    </header>}
    {denied ? <p ref={notice} tabIndex={-1} role="status" className="rounded-ctl border border-line px-4 py-3 text-[13px] text-ink-mute focus-visible:outline-2 focus-visible:outline-focus">This journal is unavailable in the current workspace.</p> :
      snapshot && copy ? <>
        <LogViewer key={viewerKey} recordedOutput label={view==="build"?"Recorded build-step notes":"Recorded deployment activity"} lines={snapshot.lines} maxLines={JOURNAL_LOADED_LIMIT} emptyTitle={copy.emptyTitle} emptyMessage={copy.emptyDetail ?? ""}/>
        {(canLoad || read.olderState==="limit" || read.olderState==="unavailable" || copy.limitsNote) && <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-1">
          <p role="status" className="min-w-0 text-xs leading-5 text-ink-mute">
            {read.olderState==="limit" ? `This view has reached its bounded history window (up to ${JOURNAL_LOADED_LIMIT} entries). Earlier events may exist.` :
             read.olderState==="unavailable" ? (read.hasOlder ? "Older entries couldn’t be loaded. The entries above are unchanged." : "This earlier window is no longer available. Refresh the journal to start again.") :
             olderPending ? "Loading older entries…" : copy.limitsNote}
          </p>
          {canLoad && <button type="button" className={action} aria-disabled={olderPending || undefined} aria-busy={olderPending || undefined} onClick={e=>{if(!olderPending){remember(e);read.loadOlder();}}}><ChevronUp size={14} aria-hidden="true"/>{read.olderState==="unavailable"?"Retry older entries":"Load older entries"}</button>}
        </div>}
        <p ref={sourceNote} tabIndex={-1} className="rounded-sm text-xs leading-5 text-ink-mute focus-visible:outline-2 focus-visible:outline-focus">{copy.scopeNote}</p>
      </> :
      <p ref={notice} tabIndex={-1} role="status" className="rounded-ctl border border-line px-4 py-3 text-[13px] text-ink-mute focus-visible:outline-2 focus-visible:outline-focus">{pending?"Loading the recorded journal…":"The journal couldn’t be loaded. Refresh to try again."}</p>}
  </section>;
}
