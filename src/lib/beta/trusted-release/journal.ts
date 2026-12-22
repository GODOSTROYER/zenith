import {FilterLogEventsCommand,type CloudWatchLogsClient} from "@aws-sdk/client-cloudwatch-logs";
import {digest,sha256Hex} from "@/lib/controlplane/digest";
import type {Sql} from "@/lib/controlplane/types";
import {sanitizeMessage} from "@/lib/observability/redact";
import type {ExecutionRef,StageClaim} from "../execution-protocol/contracts";
import {readAuthorizedStage} from "../execution-protocol/stages";
import {readManagedBuildLogLocator} from "../managed-aws/execution/evidence";
import {readCustomerBuildLogTarget} from "../customer-execution/evidence";
import {bindingDigest,viewFingerprint} from "./observer";
import type {ServeBinding,PendingProbe,ServeTarget,NativeView,IngressPolicy} from "./types";
export type LogSeal={jobId:string;objectDigest:string;byteLength:number};
type Stream={account_id:string;region:string;native_resource:string;group_name:string;stream_name:string;stream_digest:string;window_start:string;window_end:string;cursor_value:string|null;version:string|number;complete:boolean;partial:boolean};
type Line={id:string;at:number;message:string};
const MAX_EVENTS=4096,MAX_BYTES=1_048_576;
const sha=(s:unknown):s is string=>typeof s==="string"&&/^(sha256:)?[a-f0-9]{64}$/.test(s);
const bounded=(n:unknown):n is number=>Number.isSafeInteger(n)&&Number(n)>=0;
const refArgs=(c:ExecutionRef)=>[c.workspaceId,c.projectId,c.environmentId,c.deploymentId,c.revisionId,c.operationId];
function redactLine(raw:string){if(Buffer.byteLength(raw)>65536)return {message:"[Oversized entry withheld]",redacted:true,truncated:true};
 if(/^[A-Za-z0-9+\/_=-]{48,}$/.test(raw.trim()))return {message:"[Opaque entry withheld]",redacted:true,truncated:false};
 if(/-----BEGIN [\w ]*PRIVATE KEY-----|-----END [\w ]*PRIVATE KEY-----/i.test(raw)||/[\u001b\u202a-\u202e\u2066-\u2069]/.test(raw))return {message:"[Sensitive entry withheld]",redacted:true,truncated:false};
 // Do not leak whole environment dumps, auth-bearing URLs or quoted JSON from the tenant log.
 if(/(?:authorization|password|api[_-]?key|cookie|secret(?:[_-]?key)?|token|credential|private[_-]?key)["']?\s*[:=]/i.test(raw)||/\b[a-z]+:\/\/[^\s/]*@/i.test(raw))return {message:"[Sensitive entry withheld]",redacted:true,truncated:false};
 return sanitizeMessage(raw.replace(/[\x00-\x08\x0b-\x1f\x7f]/g,""));
}
export const sanitizeProviderMessage=redactLine;
async function addStream(tx:Sql,c:ExecutionRef&{mode:StageClaim["mode"]},kind:"build"|"runtime",native:string,group:string,name:string,start:string,end:string,account:string,region:string){
 const key=digest({mode:c.mode,operation:c.operationId,kind,native,group,name,account,region});
 await tx.query(`insert into zenith_execution.provider_streams(operation_id,source_kind,stream_digest,account_id,region,native_resource,group_name,stream_name,window_start,window_end)
 values($1,$2,$3,$4,$5,$6,$7,$8,$9::timestamptz,$10::timestamptz) on conflict do nothing`,[c.operationId,kind,key,account,region,native,group,name,start,end]);
 await tx.query("insert into zenith_execution.provider_cursors(operation_id,source_kind,stream_digest) values($1,$2,$3) on conflict do nothing",[c.operationId,kind,key]);return key;
}
export async function registerObservedRuntimeStreams(tx:Sql,b:ServeBinding,p:PendingProbe){
 if(p.bindingDigest!==bindingDigest(b)||!viewFingerprint(b,p.before))return;
 const [t]=await tx.query<{at:string}>("select created_at::text at from zenith_execution.requests where operation_id=$1",[b.claim.operationId]);if(!t)return;
 const start=new Date(t.at).toISOString(),max=new Date(Math.min(Date.parse(start)+24*3600_000,Date.parse(b.ingress.validUntil))).toISOString();if(max<=start)return;
 for(const task of p.before.targets){if(task.stream)await addStream(tx,b.claim,"runtime",task.arn,task.stream.group,task.stream.name,start,max,b.target.accountId,b.target.region);}
}
export async function registerMatchingMonitorStreams(tx:Sql,q:ExecutionRef,t:ServeTarget,i:IngressPolicy,v:NativeView,at:Date){
 // New exact tasks get an initial bounded window. The pilot caps collection to 24h per immutable task; exceeding it is a partial retain, never unlimited.
 const until=Math.min(at.getTime()+86400000,Date.parse(i.validUntil));if(until<=at.getTime())return;
 for(const task of v.targets)if(task.stream)await addStream(tx,{...q,mode:t.mode},"runtime",task.arn,task.stream.group,task.stream.name,at.toISOString(),new Date(until).toISOString(),t.accountId,t.region);
}
async function append(tx:Sql,c:ExecutionRef,kind:string,key:string,items:Line[]){
 const owned=await tx.query("select 1 from zenith_execution.requests where workspace_id=$1 and project_id=$2 and environment_id=$3 and deployment_id=$4 and revision_id=$5 and operation_id=$6 for update",refArgs(c));if(owned.length!==1)return true;
 const [n]=await tx.query<{n:string;bytes:string}>("select count(*)::text n,coalesce(sum(octet_length(message)),0)::text bytes from zenith_execution.provider_lines where operation_id=$1 and source_kind=$2",[c.operationId,kind]);
 let count=Number(n?.n),bytes=Number(n?.bytes);for(const x of items){if(!Number.isFinite(x.at)||!x.id||x.id.length>512)return true;
  const safe=redactLine(x.message),len=Buffer.byteLength(safe.message);if(count>=MAX_EVENTS||bytes+len>MAX_BYTES)return true;
  const rows=await tx.query(`insert into zenith_execution.provider_lines(operation_id,source_kind,stream_digest,event_digest,at,message,redacted,truncated)
 values($1,$2,$3,$4,$5,$6,$7,$8) on conflict do nothing returning seq`,[c.operationId,kind,key,digest(x.id),new Date(x.at).toISOString(),safe.message,safe.redacted,safe.truncated]);
 if(rows.length){count++;bytes+=len;}}
 return false;
}
async function storedSeal(tx:Sql,c:StageClaim){
 if(!await readAuthorizedStage(tx,c))return null;
 return c.mode==="zenith-managed"?readManagedBuildLogLocator(tx,c):readCustomerBuildLogTarget(tx,c);
}
/** Exact job and immutable seal checked inside native transaction. No raw file, key, locator or secret is stored in a log event. */
export async function recordSealedBuildJournal(db:Sql,c:StageClaim,seal:LogSeal,bytes:Uint8Array):Promise<boolean>{
 if(!(bytes instanceof Uint8Array)||!bounded(seal.byteLength)||seal.byteLength>MAX_BYTES||bytes.length!==seal.byteLength||!sha(seal.objectDigest)||
  sha256Hex(bytes)!==seal.objectDigest.replace(/^sha256:/,""))return false;
 const file=Buffer.from(bytes).toString("utf8");
 // Multiline secret blocks can lose their header between lines; withhold the entire file rather than publish fragments.
 const withheld=/-----BEGIN [\w ]*PRIVATE KEY-----|-----END [\w ]*PRIVATE KEY-----/i.test(file);
 try{return await db.tx(async tx=>{
 const item=await storedSeal(tx,c);if(!item||item.jobId!==seal.jobId||!("logSeal" in item)||!item.logSeal||typeof item.logSeal!=="object")return false;
 const x=item.logSeal as {objectDigest?:string;byteLength?:number};if(x.objectDigest!==seal.objectDigest||x.byteLength!==seal.byteLength)return false;
 const at=new Date(item.observedAt).getTime();if(!Number.isFinite(at)||at>Date.now()+1000)return false;
 const key=await addStream(tx,c,"build",seal.jobId,"sealed-build","stdout",new Date(at).toISOString(),new Date(at+1).toISOString(),item.accountId,item.region);
 const raw=file===""?[]:withheld?["[Sensitive multiline output withheld]"]:file.split(/\r?\n/);if(raw.at(-1)==="")raw.pop();
 const partial=withheld||raw.length>MAX_EVENTS;const lines=raw.slice(0,MAX_EVENTS).map((message,i)=>({id:seal.objectDigest+":"+i,at,message}));
 const capped=await append(tx,c,"build",key,lines);await tx.query("update zenith_execution.provider_cursors set complete=true,partial=$3,checked_at=clock_timestamp() where operation_id=$1 and source_kind='build' and stream_digest=$2",[c.operationId,key,partial||capped]);return true;
 });}catch{return false;}
}
async function streamRows(tx:Sql,c:ExecutionRef){
 return tx.query<Stream>(`select s.*,j.cursor_value,j.version,j.complete,j.partial from zenith_execution.provider_streams s join zenith_execution.provider_cursors j using(operation_id,source_kind,stream_digest)
 join zenith_execution.requests r using(operation_id) where (r.workspace_id,r.project_id,r.environment_id,r.deployment_id,r.revision_id,r.operation_id)=($1,$2,$3,$4,$5,$6) and s.source_kind='runtime' order by s.stream_digest limit 17`,refArgs(c));
}
/** One bounded exact-stream poll. authorize rechecks current read policy before I/O AND inside the resulting store transaction. */
export async function pollRuntimeStreams(db:Sql,c:ExecutionRef,logs:CloudWatchLogsClient,authorize:(tx:Sql)=>Promise<{accountId:string;region:string}|null>):Promise<boolean>{
 try{
 const scopes=await db.tx(async tx=>{const auth=await authorize(tx);if(!auth)return null;
 const ss=await streamRows(tx,c);return ss.length<=16&&ss.every(s=>s.account_id===auth.accountId&&s.region===auth.region)?ss:null;});if(!scopes)return false;
 for(const scope of scopes){if(scope.complete)continue;const start=Date.parse(scope.window_start),end=Date.parse(scope.window_end);if(!Number.isFinite(start)||!Number.isFinite(end)||end<=start)return false;
 const now=Date.now(),readTo=Math.min(end,now);if(readTo<=start)return false;
 const page=await logs.send(new FilterLogEventsCommand({logGroupName:scope.group_name,logStreamNames:[scope.stream_name],startTime:start,endTime:readTo,limit:64,...(scope.cursor_value?{nextToken:scope.cursor_value}:{})}));
 if((page.events??[]).length>64||page.nextToken&&page.nextToken.length>1024)return false;
 const rows:Line[]=[];
 for(const ev of page.events??[]){if(ev.logStreamName!==scope.stream_name||!ev.eventId||typeof ev.message!=="string"||!bounded(ev.timestamp)||ev.timestamp<start||ev.timestamp>readTo||
 !bounded(ev.ingestionTime)||ev.ingestionTime<ev.timestamp-60_000||ev.ingestionTime>now+60_000)return false;rows.push({id:ev.eventId,message:ev.message,at:ev.timestamp});}
 const written=await db.tx(async tx=>{const auth=await authorize(tx);if(!auth||auth.accountId!==scope.account_id||auth.region!==scope.region)return false;
 const [locked]=await tx.query("select 1 from zenith_execution.provider_cursors where operation_id=$1 and source_kind='runtime' and stream_digest=$2 and version=$3 for update",[c.operationId,scope.stream_digest,scope.version]);if(!locked)return false;
 const full=await append(tx,c,"runtime",scope.stream_digest,rows);
 // Unclosed window stays resumable; ingestion can lag. Re-scan from its bounded start on the next pass, deduplicating authoritative IDs.
 const tail=!page.nextToken||page.nextToken===scope.cursor_value;
 await tx.query("update zenith_execution.provider_cursors set cursor_value=$3,version=version+1,complete=$4,partial=$5,checked_at=clock_timestamp() where operation_id=$1 and source_kind='runtime' and stream_digest=$2",[c.operationId,scope.stream_digest,tail?null:page.nextToken,full||tail&&now>end+3600_000,full||tail&&now>end+3600_000]);return true;});
 if(!written)return false;
 }return true;
 }catch{return false;}
}
/** Signed workspace membership + exact actual project/environment/attempt tuple, stored read only. No provider identities or locators leave this boundary. */
export async function readProviderJournal(db:Sql,subject:{workspaceId:string;actorId:string},q:ExecutionRef,kind:"build"|"runtime",after=0){
 if(!Number.isSafeInteger(after)||after<0||!["build","runtime"].includes(kind)||q.workspaceId!==subject.workspaceId)return null;
 try{return await db.tx(async tx=>{
 const [admitted]=await tx.query(`select 1 from zenith_execution.requests r join public.members m on m.workspace_id=r.workspace_id and m.id=$7
 join public.deployments d on (d.workspace_id,d.project_id,d.environment_id,d.revision_id,d.id)=(r.workspace_id,r.project_id,r.environment_id,r.revision_id,r.deployment_id)
 where (r.workspace_id,r.project_id,r.environment_id,r.deployment_id,r.revision_id,r.operation_id)=($1,$2,$3,$4,$5,$6) and m.role in('viewer','editor','admin')
 and d.data->>'executionProtocol'='explicit-v1' and d.data->>'operationId'=r.operation_id for share of m,r,d`,[...refArgs(q),subject.actorId]);if(!admitted)return null;
 const [state]=await tx.query<{n:string;done:boolean;partial:boolean;at:string|null}>("select count(*)::text n,bool_and(complete) done,bool_or(partial) partial,max(checked_at)::text at from zenith_execution.provider_cursors where operation_id=$1 and source_kind=$2",[q.operationId,kind]);
 const items=await tx.query<{seq:string;at:string;message:string;redacted:boolean;truncated:boolean}>("select seq::text,to_char(at at time zone 'UTC','YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"') at,message,redacted,truncated from zenith_execution.provider_lines where operation_id=$1 and source_kind=$2 and seq>$3 and at>=clock_timestamp()-interval '7 days' order by seq limit 51",[q.operationId,kind,after]);
 return {kind,provenance:kind==="build"?"sealed-build-snapshot" as const:"cloudwatch-exact-task" as const,state:Number(state?.n??0)===0?"unavailable" as const:state.partial?"partial" as const:state.done?"retained" as const:"collecting" as const,
 checkedAt:state?.at?new Date(state.at).toISOString():null,entries:items.slice(0,50).map(x=>({...x,seq:Number(x.seq)})),after:items.length>50?Number(items[49].seq):null};
 });}catch{return null;}
}
