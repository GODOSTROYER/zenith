"use client";
import {useEffect,useId,useMemo,useRef,useState} from "react";
import {ChevronDown, Search} from "lucide-react";
import {journalLoadedCount,journalUtcTime} from "@/lib/view/deployment-journal-copy";
import {cx} from "@/lib/format";
import {splitMatches} from "./log-matches";
import type {LogLine,LogViewerProps} from "./log-viewer";
import {Button} from "./button";
import {Input} from "./input";

const SEARCH_DELAY=220;
const KIND_LABEL:Record<LogLine["stream"],string>={info:"Zenith event",provider:"Recorded step output",stdout:"Standard output",stderr:"Standard error"};
type Presented={line:LogLine;when:ReturnType<typeof journalUtcTime>;key:string};
const focus="rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus";
function EntryText({entry,needle}:{entry:string;needle:string}){
  return <>{splitMatches(entry,needle).map((part,i)=>part.hit?<mark key={i} className="rounded-[2px] bg-signal-dim text-ink underline decoration-signal">{part.text}</mark>:part.text)}</>;
}

/** A bounded history read: no stream, automatic scroll, provider request, or live region containing potentially long log text. */
export function RecordedLogViewer({lines,label="Recorded journal",height=320,maxLines=300,emptyTitle="No recorded entries",emptyMessage="No entries were returned in this journal.",recordedBounds,className}:LogViewerProps){
  const [query,setQuery]=useState(""),[needle,setNeedle]=useState(""),[failedOnly,setFailedOnly]=useState(false);
  const [wrap,setWrap]=useState(true),[showSeq,setShowSeq]=useState(false);
  const search=useRef<HTMLInputElement>(null),uid=useId(),statusId=uid+"count",regionId=uid+"window",boundsId=uid+"scope";
  const cap=Number.isSafeInteger(maxLines)&&maxLines>0?Math.min(maxLines,300):300;
  const entries=useMemo<Presented[]>(()=>{
    const seen=new Map<number,number>();
    return lines.slice(-cap).map((line,i)=>{
      const seq=line.seq;
      if(typeof seq!=="number"||!Number.isSafeInteger(seq)||seq<0)return {line,when:journalUtcTime(line.ts),key:"unsequenced:"+i};
      const occurrence=seen.get(seq)??0;seen.set(seq,occurrence+1);
      // Prepending older entries must not remount the already-visible row or upset browser scroll anchoring.
      return {line,when:journalUtcTime(line.ts),key:"seq:"+seq+":"+occurrence};
    });
  },[lines,cap]);
  const hasSources=useMemo(()=>new Set(entries.map(e=>e.line.stream)).size>1,[entries]);
  const hasBothFailureContexts=entries.some(e=>e.line.fromFailedStep===true)&&entries.some(e=>e.line.fromFailedStep!==true);
  useEffect(()=>{const term=query.trim();if(term===needle)return;const timer=setTimeout(()=>setNeedle(term),SEARCH_DELAY);return()=>clearTimeout(timer);},[query,needle]);
  const rows=useMemo(()=>{const term=needle.toLowerCase();return entries.filter(x=>(!failedOnly||x.line.fromFailedStep===true)&&(!term||x.line.line.toLowerCase().includes(term)));},[entries,needle,failedOnly]);
  const filtering=!!needle||failedOnly,count=journalLoadedCount(entries.length,filtering?rows.length:undefined);
  const bounded=recordedBounds || (lines.length>cap ? `Only the newest ${cap} entries supplied to this view are searchable.` : undefined);
  const clear=()=>{setQuery("");setNeedle("");setFailedOnly(false);search.current?.focus({preventScroll:true});};
  return <div data-recorded-journal className={cx("min-w-0 rounded-card border border-line bg-bg2",className)}>
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line p-3 [&_.ui-input:focus-within]:outline-2 [&_.ui-input:focus-within]:outline-offset-2 [&_.ui-input:focus-within]:outline-focus">
      <Input ref={search} type="search" aria-label="Search loaded entries" placeholder="Search loaded entries" aria-controls={regionId} aria-describedby={[statusId,bounded?boundsId:undefined].filter(Boolean).join(" ")}
        className="min-w-[min(100%,12rem)] flex-1 sm:max-w-[19rem]" maxLength={160} value={query} onChange={e=>setQuery(e.target.value)}
        prefix={<Search aria-hidden="true" className="h-4 w-4"/>}/>
      <span id={statusId} role="status" aria-live="polite" aria-atomic="true" className="tnum text-[13px] text-ink-mute">{count}</span>
      <details className="group ml-auto min-w-0 text-[13px] text-ink-mute">
        <summary className={cx(focus,"flex min-h-8 cursor-pointer list-none items-center gap-1.5 font-medium hover:text-ink [&::-webkit-details-marker]:hidden")}>Display options<ChevronDown aria-hidden="true" className="h-3.5 w-3.5 group-open:rotate-180"/></summary>
        <div className="space-y-1 py-1">
          <label className="flex min-h-7 items-center gap-2"><input className={focus} type="checkbox" checked={wrap} onChange={e=>setWrap(e.target.checked)}/>Wrap long entries</label>
          <label className="flex min-h-7 items-center gap-2"><input className={focus} type="checkbox" checked={showSeq} onChange={e=>setShowSeq(e.target.checked)}/>Show sequence numbers</label>
          {(hasBothFailureContexts||failedOnly) && <label className="flex min-h-7 items-center gap-2"><input className={focus} type="checkbox" checked={failedOnly} onChange={e=>setFailedOnly(e.target.checked)}/>Entries from failed steps only</label>}
        </div>
      </details>
    </div>
    {bounded && <p id={boundsId} className="px-4 pt-2 text-xs text-ink-mute">{bounded}</p>}
    {rows.length ? <div id={regionId} role="region" aria-label={label+": loaded entries"} tabIndex={0}
      className="min-w-0 overflow-auto rounded-b-card px-4 py-2.5 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus"
      style={{maxHeight:Math.max(140,Math.min(Number.isFinite(height)?height:320,600))}}>
      <ol aria-label="Recorded entries" className={wrap?"min-w-0":"w-max min-w-full"}>
        {rows.map(({line,when,key},i)=>{
          const prior=rows[i-1],day=(when?.date??""),newDay=!prior||day!==(prior.when?.date??"");
          const newGroup=newDay||!prior||prior.line.stream!==line.stream||prior.line.fromFailedStep!==line.fromFailedStep;
          const group=hasSources && newGroup ? KIND_LABEL[line.stream] : undefined;
          return <li key={key} className="min-w-0">
            {(newDay||group||(newGroup&&line.fromFailedStep===true)) && <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 pb-1 text-[12px] font-medium text-ink-mute">
              {newDay && <span>{when?when.date+" · UTC":"Time not recorded"}</span>}{group && <span>{group}</span>}
              {newGroup&&line.fromFailedStep===true && <span className="inline-flex items-center gap-1.5 text-err">From a failed step</span>}
            </div>}
            <div className="flex min-w-0 items-baseline gap-3 font-mono text-[13px] leading-6">
              {when ? <time dateTime={when.iso} className="tnum shrink-0 text-ink-mute"><span aria-hidden="true">{when.clock}</span><span className="sr-only">{when.full}</span></time> : <span className="shrink-0 text-ink-mute" aria-label="Time not recorded">—</span>}
              {showSeq && <span className="tnum shrink-0 text-ink-mute">{Number.isSafeInteger(line.seq)&&Number(line.seq)>=0?<><span className="sr-only">Sequence </span>#{line.seq}</>:"No sequence"}</span>}
              <span className={cx("min-w-0 text-ink",wrap?"whitespace-pre-wrap [overflow-wrap:anywhere]":"whitespace-pre")}><EntryText entry={line.line} needle={needle}/></span>
            </div>
          </li>;
        })}
      </ol>
    </div>:<div id={regionId} className="px-4 py-5">
      <p className="text-sm font-medium text-ink">{filtering?"No matching loaded entries":emptyTitle}</p>
      {filtering ? <Button variant="link" size="sm" onClick={clear}>Clear filters</Button> : <p className="mt-1 text-sm text-ink-mute">{emptyMessage}</p>}
    </div>}
  </div>;
}
