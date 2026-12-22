import {stepRowId} from "@/lib/bridge/steps";
import {RestResponseByteLimitError,restAsync} from "@/lib/db/pg/sync-rest";
import {DEPLOYMENT_LOG_LIMIT,type DeploymentJournalLine,type DeploymentLogView} from "@/lib/view/deployment-log-journal";
import {OVERSIZED_JOURNAL_NOTE,projectJournalLine} from "./deployment-journal-line";

const BUILD=stepRowId("build"), N=DEPLOYMENT_LOG_LIMIT, FALLBACK_PAGE=8, DEADLINE=5000;
const keyFields="deployment_id,workspace_id,seq,ts";
const metaFields=keyFields+",event_type:body->>type,step_id:body->>stepId,stream:body->>stream";
const bodyFields=metaFields+",line:body->>line";
const validId=(s:string)=>typeof s==="string"&&/^[A-Za-z0-9][A-Za-z0-9_-]{0,159}$/.test(s);
const validSeq=(s:unknown):s is number=>typeof s==="number"&&Number.isSafeInteger(s)&&s>=0&&s<=2_147_483_647;
const bad=()=>new Error("The journal did not match the requested deployment.");
type Row=Record<string,unknown>;
export async function readPostgresJournalPage(workspaceId:string,deploymentId:string,view:DeploymentLogView,beforeSeq:number|undefined,signal:AbortSignal):Promise<{lines:DeploymentJournalLine[];partial:boolean;nextBefore?:number}>{
  signal.throwIfAborted();
  if(!validId(workspaceId)||!validId(deploymentId)||(view!=="deployment"&&view!=="build")||(beforeSeq!==undefined&&!validSeq(beforeSeq)))throw bad();
  const until=Date.now()+DEADLINE;
  const lookup=async(select:string,cap:number,seq?:number,readSignal=signal)=>{
    readSignal.throwIfAborted();const wait=until-Date.now();if(wait<=0)throw new Error("The journal read timed out.");
    const params=new URLSearchParams({select,workspace_id:"eq."+workspaceId,deployment_id:"eq."+deploymentId,
      "body->>type":"eq.log",order:"seq.desc",limit:String(seq===undefined?N+1:1)});
    if(view==="build")params.set("body->>stepId","eq."+BUILD);
    if(seq!==undefined)params.set("seq","eq."+seq);
    else if(beforeSeq!==undefined)params.set("seq","lt."+beforeSeq);
    const {rows}=await restAsync({method:"GET",table:"deployment_events",op:"read deployment log",path:"deployment_events?"+params},
      {signal:readSignal,timeoutMs:wait,maxResponseBytes:cap});
    readSignal.throwIfAborted();
    if(rows.length>(seq===undefined?N+1:1))throw bad();
    let prev=beforeSeq??Infinity;
    for(const r of rows){
      if(!r||r.workspace_id!==workspaceId||r.deployment_id!==deploymentId||!validSeq(r.seq)||r.seq>=prev||
        (seq!==undefined&&r.seq!==seq)||(select!==keyFields&&(r.event_type!=="log"||(view==="build"&&r.step_id!==BUILD))))throw bad();
      prev=r.seq;
    }
    return rows;
  };
  const make=(r:Row,note=r.line)=>projectJournalLine({seq:r.seq,ts:r.ts,stepId:r.step_id,stream:r.stream,line:note});
  const finish=(records:Row[],consumed:number,lines:DeploymentJournalLine[],partial:boolean)=>{
    const nextBefore=consumed>0&&records.length>consumed?records[consumed-1].seq:undefined;
    return {lines:lines.reverse(),partial,...(validSeq(nextBefore)?{nextBefore}:{})};
  };
  try{
    const page=await lookup(bodyFields,512*1024),scanned=page.slice(0,N),lines:DeploymentJournalLine[]=[];let partial=false;
    for(const r of scanned){const l=make(r);if(l)lines.push(l.record);if(!l||l.partial)partial=true;}
    return finish(page,scanned.length,lines,partial);
  }catch(err){if(!(err instanceof RestResponseByteLimitError))throw err;}
  // Already-installed schemas need no RPC or SQL migration. Omit bodies in the fallback index; then query at most eight
  // individual exact sequences. A too-large row cannot hide its neighbors or trigger unbounded request fan-out.
  let index:Row[];
  try{index=await lookup(metaFields,128*1024);}
  catch(err){if(!(err instanceof RestResponseByteLimitError))throw err;index=await lookup(keyFields,64*1024);}
  const scanned=index.slice(0,FALLBACK_PAGE),lines:DeploymentJournalLine[]=[];let partial=false,consumed=0;
  const stopReads=new AbortController(),fallbackSignal=AbortSignal.any([signal,stopReads.signal]);
  const readOne=async(item:Row)=>{
    try{
      const matches=await lookup(bodyFields,64*1024,item.seq as number,fallbackSignal),r=matches[0];
      if(!r)return {record:undefined,partial:true}; // Expired/removed between the two reads.
      if(r.ts!==item.ts||(item.event_type!==undefined&&(r.step_id!==item.step_id||r.stream!==item.stream)))throw bad();
      return make(r)??{record:undefined,partial:true};
    }catch(err){
      if(!(err instanceof RestResponseByteLimitError))throw err;
      // Keep real indexed sequence/time/source. Never manufacture a stream if its metadata was untrustworthy.
      return {record:make(item,OVERSIZED_JOURNAL_NOTE)?.record,partial:true};
    }
  };
  // Two groups of four at most. Links can continue a small valid prefix without forcing another large read on a slow database.
  try {
    for(let start=0;start<scanned.length;start+=4){
      signal.throwIfAborted();
      if(consumed>0&&Date.now()>=until-50)return finish(index,consumed,lines,true);
      const result=await Promise.all(scanned.slice(start,start+4).map(readOne));
      for(const l of result){consumed++;if(l.record)lines.push(l.record);if(l.partial)partial=true;}
    }
    return finish(index,consumed,lines,partial);
  } finally {stopReads.abort();} // Refused scope or lost access also cancels already in-flight sibling reads.
}
