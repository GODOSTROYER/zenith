"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { readDisposition } from "@/lib/client/read-recovery";
import type { ProjectReadState } from "./project-context";
import { ProjectFrameFallback } from "./project-frame";

/** One common page surface. No raw upstream strings are placed in the DOM. */
export function ProjectReadRecovery({state,onRetry}: {state: ProjectReadState;onRetry?:()=>void}) {
  const [phase,setPhase]=useState<"idle"|"pending"|"failed">("idle");
  const busy=useRef(false), mounted=useRef(true);
  useEffect(()=>{mounted.current=true;return ()=>{mounted.current=false;};},[]);
  if(state.loading && !state.error) return <ProjectFrameFallback loading/>;
  const disposition=readDisposition(state.error);
  const name=state.settingsEntry?"settings":"project";
  const retry=async()=>{
    if(busy.current || !state.reload) return;
    busy.current=true;setPhase("pending");onRetry?.();
    try { const ok=await state.reload();if(mounted.current) setPhase(ok?"idle":"failed"); }
    catch {if(mounted.current)setPhase("failed");}
    finally {busy.current=false;}
  };
  const title=disposition==="sign-in"?"Sign in to continue":disposition==="access"?"This view isn’t available":state.settingsEntry?"Settings couldn’t load":"The project couldn’t load";
  return <section aria-labelledby="project-read-title" className="mx-auto my-16 w-full max-w-[580px] px-6">
    <h1 id="project-read-title" className="app-page-title">{title}</h1>
    <p className="mt-3 text-sm text-ink-mute">{disposition==="sign-in"?"Your session needs to be renewed.":disposition==="access"?
      "Return to your workspace to see what you can access.":state.settingsEntry?"Your settings and saved connections haven’t changed. Reload to read them again.":"Reload to read this project again. Nothing will be changed."}</p>
    <div className="mt-4 flex flex-wrap items-center gap-4">
      {disposition==="sign-in"?<Link className="text-sm font-medium text-signal-text underline" href="/login">Sign in</Link>:
        disposition==="access"?<Link className="text-sm font-medium text-signal-text underline" href="/overview">Open workspace overview</Link>:
        state.reload?<button type="button" aria-disabled={phase==="pending"||undefined} onClick={()=>void retry()}
          className="min-h-10 rounded-ctl border border-control-line bg-bg1 px-4 text-sm font-medium text-ink">{phase==="pending"?"Reloading "+name+"…":"Reload "+name}</button>:
        <Link className="text-sm font-medium text-signal-text underline" href="/overview">Open workspace overview</Link>}
    </div>
    <p role="status" aria-atomic="true" className="mt-2 text-xs text-ink-mute">{phase==="failed"?"Still unavailable. Try again when your connection is ready.":phase==="pending"?"Reading "+name+"…":""}</p>
  </section>;
}

/** Restore keyboard context after a user-triggered, successful common page retry.
 * Idle initial loads, navigation and background polling never move the user's focus. */
export function RecoveredProjectFocus({wasRequested,children}: {wasRequested:{current:boolean};children:ReactNode}) {
  const host=useRef<HTMLDivElement>(null);
  const [announce,setAnnounce]=useState("");
  useEffect(()=>{
    if(!wasRequested.current)return;
    const mark=host.current?.querySelector<HTMLElement>("[data-settings-recovered-heading]");
    const target=mark?.matches("h1") ? mark : mark?.querySelector<HTMLElement>("h1") ?? mark ?? host.current?.querySelector<HTMLElement>("h1");
    if(target && (document.activeElement===document.body || !document.activeElement)) {
      if(!target.hasAttribute("tabindex"))target.tabIndex=-1;
      target.focus({preventScroll:true});setAnnounce("Settings reloaded.");
    }
    wasRequested.current=false;
  },[wasRequested]);
  return <div ref={host} className="contents">{children}<span role="status" className="sr-only">{announce}</span></div>;
}
