import {open} from "node:fs/promises";
import path from "node:path";
import {env} from "@/lib/env";
import {stepRowId} from "@/lib/bridge/steps";
import {DEPLOYMENT_LOG_LIMIT,type DeploymentLogView,type DeploymentJournalLine} from "@/lib/view/deployment-log-journal";
import {projectJournalLine} from "./deployment-journal-line";
import {JournalCursorExpired,type FileWindow} from "./deployment-journal-cursor";
const BYTES=512*1024,BUILD=stepRowId("build");
type Result={lines:DeploymentJournalLine[];partial:boolean;next?:FileWindow};
/** A bounded, pinned physical window. Its filesystem offset never leaves this process. */
export async function readFileJournalPage(deploymentId:string,view:DeploymentLogView,pos:FileWindow|undefined,signal:AbortSignal):Promise<Result>{
 const file=await open(path.join(env().ZENITH_DATA,"events.jsonl"),"r").catch((err:NodeJS.ErrnoException)=>{if(err.code==="ENOENT"&&!pos)return undefined;if(err.code==="ENOENT")throw new JournalCursorExpired();throw err;});
 if(!file)return {lines:[],partial:false};
 try {
  signal.throwIfAborted();const st=await file.stat();
  if(!st.isFile())throw new Error("Unusable journal.");
  if(pos&&(pos.dev!==st.dev||pos.ino!==st.ino||pos.size>st.size||pos.size===st.size&&pos.mtime!==st.mtimeMs))throw new JournalCursorExpired();
  const base:FileWindow=pos??{end:st.size,size:st.size,dev:st.dev,ino:st.ino,mtime:st.mtimeMs};
  const start=Math.max(0,base.end-BYTES),extra=start?1:0,buf=Buffer.alloc(base.end-start+extra);
  let used=0;while(used<buf.length){signal.throwIfAborted();const {bytesRead}=await file.read(buf,used,buf.length-used,start-extra+used);if(!bytesRead)break;used+=bytesRead;}
  if(used!==buf.length)throw new JournalCursorExpired();
  const bytes=buf.subarray(extra,used);
  const atLineStart=!start||buf[0]===10;
  const boundary=atLineStart?0:bytes.indexOf(10)+1;
  const end=bytes.lastIndexOf(10);
  let partial=end!==bytes.length-1 || (!atLineStart&&boundary===0);
  // Reread the partial leading record in an earlier window; make strict progress even for very long individual records.
  let earlier=start+(atLineStart||boundary===0?0:boundary);
  if(earlier>=base.end&&start){earlier=start;partial=true;}
  const seen=new Map<number,DeploymentJournalLine>(),conflicted=new Set<number>();
  if((atLineStart||boundary>0)&&end>=boundary){
   for(const raw of bytes.subarray(boundary,end).toString("utf8").split("\n")){
    if(!raw)continue;let row;try{row=JSON.parse(raw);}catch{partial=true;continue;}
    if(!row||row.deploymentId!==deploymentId||row.type!=="log"||view==="build"&&row.stepId!==BUILD)continue;
    const projected=projectJournalLine(row);
    if(!projected){partial=true;continue;}const entry=projected.record;partial ||= projected.partial;
    if(base.before!==undefined&&entry.seq>=base.before)continue;
    if(seen.has(entry.seq)||conflicted.has(entry.seq)){partial=true;conflicted.add(entry.seq);seen.delete(entry.seq);continue;}
    seen.set(entry.seq,entry);
   }
  }
  const ordered=[...seen.values()].sort((a,b)=>a.seq-b.seq),lines=ordered.slice(-DEPLOYMENT_LOG_LIMIT);
  const before=lines[0]?.seq??base.before;
  const moreSame=ordered.length>lines.length;
  const next=before!==0&&(moreSame||earlier>0)?{...base,end:moreSame?base.end:earlier,before}:undefined;
  return {lines,partial:partial||(!next&&earlier>0),next};
 } finally {await file.close();}
}
