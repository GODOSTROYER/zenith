"use client";
import {useEffect,useState} from "react";
import {OVERVIEW_SIMULATION_WINDOW_MS,type OverviewHealthRead} from "@/lib/view/overview-health-read";
/** Withdraw a stale sample even if polling stalls or the browser's wall clock moves backwards.
 * Give a slow first read a neutral fallback without inventing failure or another request. */
export function useOverviewHealthWindow(read:OverviewHealthRead,scopeKey:string):OverviewHealthRead{
  const [elapsed,setElapsed]=useState<string|null>(null);
  const stamp=read.state==="simulated"?read.generatedAt:undefined;
  const key=read.state==="loading"||stamp?JSON.stringify([scopeKey,read.state,stamp]):"";
  useEffect(()=>{
    if(!key){setElapsed(null);return;}
    const lifetime=stamp?Math.max(0,Date.parse(stamp)+OVERVIEW_SIMULATION_WINDOW_MS-Date.now()):20_000;
    const start=performance.now();let timer:ReturnType<typeof setTimeout>;
    const inspect=()=>{
      clearTimeout(timer);
      const left=Math.min(lifetime-Math.max(0,performance.now()-start),stamp?Date.parse(stamp)+OVERVIEW_SIMULATION_WINDOW_MS-Date.now():Infinity);
      if(left<=0){setElapsed(key);return;}
      timer=setTimeout(inspect,Math.max(1,Math.ceil(left)));
    };
    inspect();window.addEventListener("focus",inspect);document.addEventListener("visibilitychange",inspect);
    return()=>{clearTimeout(timer);window.removeEventListener("focus",inspect);document.removeEventListener("visibilitychange",inspect);};
  },[key,stamp]);
  return key&&key===elapsed?{state:"unavailable"}:read;
}
