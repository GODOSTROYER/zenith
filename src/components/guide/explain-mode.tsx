"use client";
import { useEffect, useRef, useState } from "react";
import { GimbalMark } from "@/components/marks/gimbal-mark";
import { EXPLAIN, explainScreenFor } from "./content/explain";
import type { ExplainEntry } from "./types";
import styles from "./guide.module.css";

export function ExplainMode({pathname,search,close}:{pathname:string;search:URLSearchParams;close:()=>void}) {
 const screen=explainScreenFor(pathname,search), [selected,setSelected]=useState<ExplainEntry|null>(null), [moved,setMoved]=useState(false);
 const card=useRef<HTMLDivElement>(null), onClose=useRef(close);
 useEffect(()=>{onClose.current=close;},[close]);
 useEffect(()=>{
  const opener=document.activeElement instanceof HTMLElement?document.activeElement:null;
  const panel=card.current; panel?.focus({preventScroll:true});
  const capture=(e:Event)=>{
    const el=e.target instanceof Element?e.target:null;if(!el||panel?.contains(el))return;
    e.stopImmediatePropagation();e.preventDefault();
    if(e.type!=="click" && e.type!=="keydown")return;
    const anchor=el.closest<HTMLElement>("[data-explain],[data-tour]");
    const id=anchor?.dataset.explain||anchor?.dataset.tour||"";
    if(id && Object.hasOwn(EXPLAIN,id)){setSelected(EXPLAIN[id]);return;}
    setSelected({title:"No explanation for this control yet",body:"Explore another control, or exit help to use this screen. Nothing was changed."});
  };
  const keyboard=(e:KeyboardEvent)=>{
    if(e.key==="Escape"){e.preventDefault();e.stopImmediatePropagation();onClose.current();return;}
    if(e.key==="Tab" || ["Shift","Control","Meta","Alt"].includes(e.key))return;
    const inside = e.target instanceof Element && card.current?.contains(e.target);
    if (inside && (e.key === "Enter" || e.key === " ") && e.target instanceof Element && e.target.closest("button")) return;
    // '/' and Cmd/Ctrl-K belong to the page even while our tip holds focus.
    // Let a person copy marked text, but not trigger shortcuts on the app behind it.
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "c") {
      e.stopImmediatePropagation(); return;
    }
    if (!inside && (e.key==="Enter" || e.key===" ")) capture(e);
    else { e.preventDefault(); e.stopImmediatePropagation(); }
  };
  const events=["pointerdown","pointerup","mousedown","mouseup","click","dblclick","auxclick","contextmenu","submit","beforeinput","input","change","dragstart","drop","paste","cut","keydown"];
  for(const t of events)window.addEventListener(t,t==="keydown"?keyboard as EventListener:capture,true);
  return ()=>{for(const t of events)window.removeEventListener(t,t==="keydown"?keyboard as EventListener:capture,true);
    if(opener?.isConnected)opener.focus({preventScroll:true});};
 },[]);
 return <div ref={card} role="dialog" aria-label="Explain this screen" aria-modal="false" tabIndex={-1}
   className={styles.explain} data-moved={moved}>
   <div className="flex items-center gap-2 font-mono text-xs text-coach-mute"><GimbalMark size={22}/> Explain · {screen.label}
     <button className="ml-auto h-8 w-8" type="button" onClick={close} aria-label="Exit help">×</button></div>
   <div aria-live="polite"><h2 className="mt-2 text-base font-semibold">{selected?.title || "Explore this screen"}</h2>
     <p className="mt-1 text-sm text-coach-mute">{selected?.body || "Choose a button or a card to see what it does. Your project stays as it is."}</p></div>
   <div className="mt-5 flex justify-between"><button type="button" className="min-h-11 px-2 text-sm" onClick={()=>setMoved(v=>!v)}>Move tip</button>
     <button type="button" className="min-h-11 rounded-ctl bg-signal px-4 text-sm font-semibold text-on-signal" onClick={close}>Exit help</button></div>
 </div>;
}
