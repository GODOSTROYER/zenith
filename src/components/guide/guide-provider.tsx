"use client";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { workspaceFirstEntryAccess } from "@/app/(product)/overview/new-project-button";
import { GimbalMark } from "@/components/marks/gimbal-mark";
import { useShell } from "@/components/shell/shell-context";
import { CoachMark } from "@/components/ui/coach-mark";
import { TOURS, tourForWorkspaceEntry } from "./content/tours";
import { TIPS } from "./content/tips";
import { GuideContext, type GuideControls } from "./guide-context";
import { advance, explainFromSearch, isCanvasRoute, isOverviewRoute, stepView, tipToShow, tourFromSearch, withoutGuideParams, workspaceTourFor } from "./guide-engine";
import type { GuideTourKey } from "./guide-storage";
import { useGuideProgressSync } from "./use-guide-progress-sync";
import { ExplainMode } from "./explain-mode";
import styles from "./guide.module.css";

const nonTarget = '[hidden],[inert],[aria-hidden="true"],[aria-disabled="true"],:disabled';
/** Resolve actual eligible elements, not merely selectors: desktop/mobile may render the same label twice. */
function activeTarget(element:HTMLElement) {
  return element.isConnected && !element.closest(nonTarget) && element.getClientRects().length>0 && !/^(hidden|collapse)$/.test(getComputedStyle(element).visibility);
}
function useAnchors(path: string) {
  const [found, setFound] = useState<ReadonlyMap<string, HTMLElement>>(() => new Map());
  useLayoutEffect(() => {
    const sync = () => {
      const next = new Map<string, HTMLElement>();
      for (const element of document.querySelectorAll<HTMLElement>("[data-tour]")) {
        const id = element.dataset.tour;
        if (!id || next.has(id) || !activeTarget(element)) continue;
        next.set(id, element);
      }
      setFound(prior => prior.size === next.size && [...next].every(([id, el]) => prior.get(id) === el) ? prior : next);
    };
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(document.body, {subtree:true,childList:true,attributes:true,attributeFilter:["data-tour","hidden","inert","disabled","aria-hidden","aria-disabled","class","style"]});
    window.addEventListener("resize", sync);
    return () => { observer.disconnect(); window.removeEventListener("resize", sync); };
  }, [path]);
  return found;
}

type Epoch = object; // object identity prevents A → B → A from reviving A's old control.
type Invocation = {epoch:Epoch; id:GuideTourKey; index:number; anchor?:string; opener:HTMLElement|null};

export function GuideProvider({children}: { children: ReactNode }) {
  const shell = useShell(), boot = shell.boot;
  const path = usePathname() || "/", query = useSearchParams()?.toString() || "";
  const search = useMemo(() => new URLSearchParams(query), [query]), hasPanel = search.has("panel");
  const access = workspaceFirstEntryAccess(shell, boot?.workspace?.id);
  const role = access.state === "admin" || access.state === "editor" || access.state === "viewer" ? access.state : null;
  const ws = boot?.workspace?.id || "", uid = boot?.user?.id ?? null;
  const scope = useMemo(() => role && ws ? {workspaceId:ws, userId:uid, role} : null,[ws,uid,role]);
  const {ready,state,deviceOnly,update} = useGuideProgressSync(scope);
  const overview = isOverviewRoute(path);
  const projects = boot?.projects;
  const count = Array.isArray(projects) && projects.every(project=>project && typeof project.id==="string" && project.id && project.workspaceId===ws)
    && new Set(projects.map(project=>project.id)).size===projects.length ? projects.length : -1;
  const audience = workspaceTourFor({projectCount:count,role});
  const epoch = useMemo(() => ({scope,path,hasPanel,audience}), [scope,path,hasPanel,audience]);
  const activeEpoch = useRef<Epoch|null>(null), deliberateClose = useRef<Epoch|null>(null);
  useLayoutEffect(() => { activeEpoch.current=epoch; return () => { activeEpoch.current=null; }; },[epoch]);

  const elements = useAnchors(path);
  const anchors = useMemo(() => new Set(elements.keys()), [elements]);
  const has = useCallback((id:string) => anchors.has(id), [anchors]);
  const workspaceDef = useMemo(() => {
    const eligible = new Set(anchors);
    if (role!=="admin") eligible.delete("first-github-import");
    return tourForWorkspaceEntry(TOURS.find(t=>t.id===audience),eligible);
  }, [audience,anchors,role]);
  const primary = workspaceDef?.steps[0]?.anchor;
  // An anonymous nav bar isn't proof that the target page or its audience is available.
  const admitted = !!scope && ready && overview && !hasPanel && count >= 0 && !!primary && anchors.has(primary);
  const [session,setSession] = useState<Invocation|null>(null);
  const [explainer,setExplainer] = useState<Epoch|null>(null);
  const [paused,setPaused] = useState<Epoch|null>(null);
  const explaining = !!scope && ready && !hasPanel && explainer === epoch;
  useEffect(() => { if (!ready && explainer === epoch) setExplainer(null); },[ready,explainer,epoch]);
  const invocation = session?.epoch === epoch ? session : null;
  const start = useCallback<GuideControls["startTour"]>((requested,opener) => {
    if (!scope || hasPanel || activeEpoch.current!==epoch) return;
    const workspace = requested==="workspace" || requested==="projects" || requested==="access";
    if (workspace && !admitted) return;
    const id = workspace ? audience : requested;
    const definition = workspace ? workspaceDef : TOURS.find(t=>t.id===id && t.route.test(path));
    if (!definition || (!overview && workspace) || !definition.route.test(path)) return;
    const first = stepView(definition,0,has);
    if (!first) return;
    const origin = opener ?? (document.activeElement instanceof HTMLElement && document.activeElement!==document.body ? document.activeElement : null);
    deliberateClose.current=null;setExplainer(null); setPaused(null);
    // A replay is a local interaction, not a write that overwrites prior Skip/Done on other devices.
    setSession({epoch,id,index:first.index,anchor:first.step.anchor,opener:origin});
  },[scope,hasPanel,epoch,admitted,audience,workspaceDef,path,overview,has]);

  // Consume one explicit URL command. If identity changes while its anchors or preferences
  // are loading, never let the next person inherit a previous person's request.
  const pending = useRef<{epoch:Epoch;tour:GuideTourKey|null;explain:boolean}|null>(null);
  useEffect(() => {
    const raw = new URLSearchParams(window.location.search);
    const requested = tourFromSearch(raw,TOURS), explain = explainFromSearch(raw);
    if ((requested || explain) && !shell.loading) {
      pending.current=scope && !hasPanel ? {epoch,tour:requested,explain}:null;
      window.history.replaceState(window.history.state,"",withoutGuideParams(path,raw,["tour","explain"])+window.location.hash);
    }
    const intent = pending.current;
    if (!intent) return;
    if (intent.epoch!==epoch) {pending.current=null; return;}
    if (!ready) return;
    if (intent.explain) {pending.current=null;setExplainer(epoch);return;}
    if (!intent.tour || (overview && !admitted) || !anchors.size) return;
    pending.current=null;start(intent.tour);
  },[scope,shell.loading,epoch,path,query,hasPanel,ready,overview,admitted,anchors.size,start]);

  const variant = invocation?.id ?? (!overview && !hasPanel && isCanvasRoute(path) && state.canvas.status==="in_progress" ? "canvas" : null);
  const def = !scope || !ready || hasPanel || !variant || paused===epoch ? undefined
    : overview ? admitted && invocation ? workspaceDef : undefined : TOURS.find(t=>t.id===variant && t.route.test(path));
  const progress = def ? state[def.id] : undefined;
  const index = invocation?.index ?? progress?.step ?? 0;
  const anchorLost = !!invocation && (!def || !invocation.anchor || def.steps[index]?.anchor!==invocation.anchor || !has(invocation.anchor));
  const view = def && !anchorLost ? stepView(def,index,has) : null;
  useEffect(() => {
    if (anchorLost && invocation) {
      setPaused(epoch); setSession(s=>s===invocation?null:s);
    }
  },[anchorLost,invocation,epoch]);
  const tip = scope && ready && !overview && !hasPanel && !view && !invocation && paused!==epoch
    ? tipToShow({pathname:path,tips:TIPS,state,hasAnchor:has}) : null;
  const display = view?.step || tip;
  const target = display ? elements.get(display.anchor) ?? null : null;
  const anchorRef = useMemo(() => ({current:target}),[target]);
  const mayRestore = useCallback(() => activeEpoch.current===epoch && deliberateClose.current===epoch && !!scope,[epoch,scope]);
  const close = () => { if (activeEpoch.current!==epoch) return; deliberateClose.current=epoch;setSession(null);setPaused(epoch); };
  // Two physical clicks on the same rendered step should produce at most one preference event.
  const guard = useRef<object|null>(null);
  const stepIndex = view?.index, tipId = tip?.id;
  const interaction = useMemo(() => ({epoch,invocation,stepIndex,tipId}),[epoch,invocation,stepIndex,tipId]);
  const take = () => {
    if (activeEpoch.current!==epoch || !scope || !ready || !target || !activeTarget(target) || guard.current===interaction) return false;
    guard.current=interaction;return true;
  };
  const finish = (skip:boolean) => {
    if (!take()) return;
    if (view && def) update(def.id,{step:view.index,status:skip?"skipped":"done"});
    else if (tip) update("tips",skip ? {status:"skipped"} : {status:"in_progress",dismissed:[...new Set([...(state.tips.dismissed??[]),tip.id])]});
    close();
  };
  const next = () => {
    if (!view || !def || view.last) {finish(false);return;}
    const at=advance(def,view.index,has);
    if (at==="done") {finish(false);return;}
    if (!take()) return;
    setSession({epoch,id:def.id,index:at,anchor:def.steps[at].anchor,opener:invocation?.opener ?? null});
    if (progress?.status!=="skipped" && progress?.status!=="done") update(def.id,{step:at,status:"in_progress"});
  };
  return <GuideContext.Provider value={{startTour:start,canStartWorkspaceTour:admitted,activeTour:view && def?def.id:null,
    startExplain:()=>{if(scope&&ready&&activeEpoch.current===epoch&&!hasPanel)setExplainer(epoch);},exitExplain:()=>setExplainer(null),explaining}}>
    {children}
    {explaining ? <ExplainMode pathname={path} search={search} close={()=>setExplainer(null)} /> : display && target && <>
      {!overview && <div aria-hidden="true" className={styles.wash} />}
      <CoachMark open onClose={close} closeLabel="Close for now" anchor={anchorRef} anchorId={display.anchor} returnFocusTo={invocation?.opener}
        canRestoreFocus={mayRestore} focusStepKey={view && def ? def.id+":"+view.step.anchor : undefined} focusOnOpen={!!view}
        title={display.title} context={display.context} placement={display.placement}
        keepClear={["first-github-import","get-access","new-project"].includes(display.anchor) ? "[data-empty-copy]" : undefined}
        mark={<GimbalMark size={20}/>} className={styles.coach+" "+(overview?styles.workspaceCoach:"")}
        step={view?{current:view.current,total:view.total}:undefined}
        primary={{label:view?.primaryLabel || "Got it",onClick:next}}
        secondary={view ? view.skipLabel?{label:view.skipLabel,onClick:()=>finish(true)}:undefined : {label:"Skip tips",onClick:()=>finish(true)}}>
        {display.body}{uid && deviceOnly && <p className="mt-2 text-xs">Account sync isn’t confirmed for this visit.</p>}
      </CoachMark>
    </>}
  </GuideContext.Provider>;
}
