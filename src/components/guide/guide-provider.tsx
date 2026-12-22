"use client";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { GimbalMark } from "@/components/marks/gimbal-mark";
import { useShell } from "@/components/shell/shell-context";
import { CoachMark } from "@/components/ui/coach-mark";
import { TOURS, tourForWorkspaceEntry } from "./content/tours";
import { TIPS } from "./content/tips";
import { GuideContext, type GuideControls } from "./guide-context";
import { advance, explainFromSearch, stepView, tipToShow, tourFromSearch, withoutGuideParams, workspaceTourFor } from "./guide-engine";
import { GUIDE_KEYS } from "@/lib/guide/progress";
import { defaultGuideState, mergeGuideProgress, patchGuideState, readAccountGuide, readGuideState, saveAccountGuide, tourStorageKey, writeGuideState, type GuideTourKey } from "./guide-storage";
import { ExplainMode } from "./explain-mode";
import styles from "./guide.module.css";

function useAnchors(path: string) {
  const [keys, setKeys] = useState("");
  useEffect(() => {
    const sync = () => {
      const found = Array.from(document.querySelectorAll<HTMLElement>("[data-tour]")).filter(e => e.getClientRects().length);
      setKeys([...new Set(found.map(e => e.dataset.tour))].sort().join("|"));
    };
    sync(); const mo = new MutationObserver(sync);
    mo.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["data-tour", "hidden"] });
    window.addEventListener("resize",sync); return () => { mo.disconnect(); window.removeEventListener("resize",sync); };
  }, [path]);
  return useMemo(() => new Set(keys.split("|")), [keys]);
}

export function GuideProvider({children}: { children: ReactNode }) {
  const { boot } = useShell();
  const path=usePathname() || "/", query=useSearchParams()?.toString() || "";
  const [readyKey,setReadyKey]=useState(""), [state,setState]=useState(defaultGuideState);
  const ws=boot?.workspace.id || "", uid=boot?.user?.id;
  const key=tourStorageKey(ws,uid);
  const currentKey=useRef(key);
  const [deviceOnly,setDeviceOnly]=useState(false);
  const [forced,setForced]=useState<GuideTourKey|null>(null);
  const [explaining,setExplaining]=useState(false);
  const anchors=useAnchors(path);
  const audience=workspaceTourFor({projectCount:boot?.projects.length || 0,role:boot?.role ?? null});
  const update=useCallback((id:GuideTourKey,patch:Parameters<typeof patchGuideState>[2])=>{
    if(!ws || readyKey!==key)return;
    const next=patchGuideState(state,id,patch);setState(next);
    writeGuideState(key,next);
    if(uid) void saveAccountGuide(key,ws,id,next[id]).then(ok=>{
      if(currentKey.current===key)setDeviceOnly(!ok);
    });
  },[key,readyKey,state,uid,ws]);

  useEffect(()=>{
    currentKey.current=key;
    setForced(null);setExplaining(false);setDeviceOnly(false);
    if(!ws)return;
    const local=readGuideState(key);
    if(!uid){setState(local);setDeviceOnly(true);setReadyKey(key);return;}
    const cancel=new AbortController(),signal=AbortSignal.any([cancel.signal,AbortSignal.timeout(1800)]);
    void readAccountGuide(ws,signal).then(account=>{
      if(cancel.signal.aborted)return;
      const merged=mergeGuideProgress(local,account);
      setState(merged);writeGuideState(key,merged);setReadyKey(key);
      // Import earlier device-only progress once, without clobbering a
      // freshly saved preference from another device between GET and PATCH.
      for (const id of GUIDE_KEYS) {
        const prior=local[id];
        if(!account[id] && (prior.status!=="not_started" || prior.step>0 || prior.dismissed?.length))
          void saveAccountGuide(key,ws,id,prior,true).then(ok=>{
            if(!ok && currentKey.current===key)setDeviceOnly(true);
          });
      }
    }).catch(()=>{
      if(cancel.signal.aborted)return;
      setState(local);setDeviceOnly(true);setReadyKey(key);
    });
    return ()=>cancel.abort();
  },[key,uid,ws]);
  useEffect(()=>{setForced(null);setExplaining(false);},[path]);
  const start=useCallback<GuideControls["startTour"]>(requested=>{
    const id=requested==="workspace" ? audience : requested;
    setExplaining(false);update(id,{step:0,status:"in_progress"});setForced(id);
  },[audience,update]);
  useEffect(()=>{
    if(readyKey!==key || !ws)return;
    // Read the live URL before consuming it: strict mode and rerenders cannot replay the same command.
    const raw=new URLSearchParams(window.location.search);
    const tour=tourFromSearch(raw,TOURS);const explain=explainFromSearch(raw);
    if(!tour&&!explain)return;
    if(explain)setExplaining(true);else if(tour)start(tour);
    window.history.replaceState(window.history.state,"",withoutGuideParams(path,raw,["tour","explain"])+window.location.hash);
  },[path,query,key,readyKey,ws,start]);
  const search=useMemo(()=>new URLSearchParams(query),[query]);
  const variant=forced || (path==="/overview" ? audience : /^\/p\/[^/]+\/?$/.test(path)&&!search.has("panel") ? "canvas" : null);
  const enabled=!!boot && readyKey===key;
  const selected=enabled && variant && !search.has("panel") ? TOURS.find(t=>t.id===variant && t.route.test(path)) : undefined;
  const def=tourForWorkspaceEntry(selected,anchors);
  const progress=variant ? state[variant] : null;
  // Empty workspace and one-shot tips may offer themselves; other multi-step tours are opt-in.
  const offer=!!def && !!progress && progress.status!=="skipped" && progress.status!=="done" && (forced || progress.status==="in_progress" || variant==="workspace" || variant==="access");
  const has=(a:string)=>anchors.has(a);
  const view=offer && def && progress ? stepView(def,progress.step,has) : null;
  const tip=enabled && !view && !search.has("panel") ? tipToShow({pathname:path,tips:TIPS,state,hasAnchor:has}) : null;
  const done=(skip=false)=>{if(view&&def){update(def.id,{status:skip?"skipped":"done"});setForced(null);}
    else if(tip){if(skip)update("tips",{status:"skipped"});else update("tips",{status:"in_progress",dismissed:[...(state.tips.dismissed||[]),tip.id]});}};
  const next=()=>{if(!view||!def)return done();const at=advance(def,view.index,has);if(at==="done")done();else update(def.id,{step:at,status:"in_progress"});};
  const display=view?.step || tip;
  return <GuideContext.Provider value={{startTour:start,activeTour:view && def?def.id:null,startExplain:()=>setExplaining(true),exitExplain:()=>setExplaining(false),explaining}}>
    {children}
    {explaining ? <ExplainMode pathname={path} search={search} close={()=>setExplaining(false)} /> : display && <>
      <div aria-hidden="true" className={styles.wash} />
      <CoachMark open onClose={()=>done(true)} anchor={'[data-tour="'+display.anchor+'"]'} title={display.title} context={display.context}
        placement={display.placement} keepClear={["first-github-import", "get-access", "new-project"].includes(display.anchor) ? "[data-empty-copy]" : undefined} mark={<GimbalMark size={20}/>} className={`${styles.coach} ${variant === "workspace" || variant === "access" ? styles.workspaceCoach : ""}`}
        step={view && view.total>1?{current:view.current,total:view.total}:undefined}
        primary={{label:view?.primaryLabel || "Got it",onClick:next}}
        secondary={view ? view.skipLabel?{label:view.skipLabel,onClick:()=>done(true)}:undefined : {label:"Skip tips",onClick:()=>done(true)}}>
        {display.anchor === "first-github-import" ? <><span className={styles.mobileGuideBody}>{display.body}</span><span className={styles.desktopGuideBody}>Choose a repository and branch. Importing won’t deploy it.</span></> : display.body}{uid && deviceOnly && <p className="mt-2 text-xs">Account sync is unavailable. Progress may not carry over.</p>}
      </CoachMark>
    </>}
  </GuideContext.Provider>;
}
