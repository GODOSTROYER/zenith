"use client";
import {useCallback,useEffect,useLayoutEffect,useRef} from "react";
import type {FirstEntryAccess} from "./new-project-button";

const identity=(workspaceId?:string,principalId?:string)=>workspaceId&&principalId?JSON.stringify([workspaceId,principalId]):undefined;

/** Hand back focus only if the explicitly activated retry still owns it. Passive bootstrap never focuses anything. */
export function useWorkspaceEntryFocus(workspaceId:string|undefined,principalId:string|undefined,state:FirstEntryAccess["state"]){
 const scope=identity(workspaceId,principalId),headingRef=useRef<HTMLHeadingElement>(null);
 const job=useRef<{scope:string;button:HTMLButtonElement;lost:()=>void}|null>(null);
 const clear=useCallback(()=>{job.current?.lost();job.current=null;},[]);
 const rememberRetry=useCallback((button:HTMLButtonElement)=>{
   clear();const doc=button.ownerDocument;
   if(!scope||state!=="unavailable"||doc.activeElement!==button||!button.isConnected)return;
   // Removing the button can natively put focus on body. Any genuine move to
   // another element (including a move followed by blur) gives up ownership.
   const cancelOnFocus=(event:FocusEvent)=>{if(event.target!==button&&event.target!==doc.body)clear();};
   doc.addEventListener("focusin",cancelOnFocus);
   // If the read fails without even entering a new access state, a later
   // passive bootstrap is not this user's action. Do not retain ownership indefinitely.
   const timeout=setTimeout(clear,10_000);
   job.current={scope,button,lost:()=>{clearTimeout(timeout);doc.removeEventListener("focusin",cancelOnFocus);}};
 },[scope,state,clear]);
 useLayoutEffect(()=>{
   const j=job.current;if(!j)return;
   if(j.scope!==scope){clear();return;}
   if(state==="checking")return;
   const doc=j.button.ownerDocument,active=doc.activeElement;
   if(!j.button.isConnected&&(active===doc.body||active===null)&&headingRef.current?.isConnected){
     clear();headingRef.current.focus({preventScroll:true});return;
   }
   // An unrelated rerender while still unavailable has not settled the attempt.
   // Leave the current user's focus alone; a later leave cancels the hand-off.
   if(state!=="unavailable"||active!==j.button)clear();
 },[scope,state,clear]);
 useEffect(()=>clear,[clear]);
 return {rememberRetry,headingRef};
}
