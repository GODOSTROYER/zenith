import {stepRowId} from "@/lib/bridge/steps";
import {isPostgres} from "@/lib/db/store";
import type {Deployment} from "@/lib/domain/types";
import type {DeploymentLogSnapshot,DeploymentLogView,JournalScope} from "@/lib/view/deployment-log-journal";
import {readPostgresJournalPage} from "./deployment-journal-postgres";
import {journalPublicStepId} from "./deployment-journal-line";
import {readFileJournalPage} from "./deployment-journal-file";
import {fileJournalCursor,pgJournalCursor,readFileCursor,readPgCursor,JournalCursorExpired} from "./deployment-journal-cursor";
export {readJournalLine} from "./deployment-journal-line";
/** Caller authenticates exact current access before AND after this bounded local-store read. Never dispatch or probe a provider. */
export async function readDeploymentLogSnapshot(workspaceId:string,d:Deployment,view:DeploymentLogView,signal:AbortSignal,options?:{scope:JournalScope;cursor?:string}):Promise<DeploymentLogSnapshot>{
 signal.throwIfAborted();
 if(!["planning","awaiting_approval","applying","verifying","succeeded","failed","rolling_back","rolled_back","cancelled"].includes(d.status)||
    d.executor!==undefined&&d.executor!=="workflow"&&d.executor!=="engine")throw Error("Unusable deployment record.");
 const {scope,cursor}=options??{};
 if(cursor&&!scope)throw new JournalCursorExpired();
 let lines,partial:boolean,nextCursor:string|undefined,hasMore:boolean;
 if(isPostgres()){
  const bound=scope&&cursor?readPgCursor(scope,view,cursor):undefined;
  const read=await readPostgresJournalPage(workspaceId,d.id,view,bound,signal);
  ({lines,partial}=read);hasMore=read.nextBefore!==undefined;
  if(scope&&read.nextBefore!==undefined)nextCursor=pgJournalCursor(scope,view,read.nextBefore);
 } else {
  const pos=scope&&cursor?readFileCursor(scope,view,cursor):undefined;
  const read=await readFileJournalPage(d.id,view,pos,signal);({lines,partial}=read);hasMore=!!read.next;
  if(scope&&read.next)nextCursor=fileJournalCursor(scope,view,read.next);
 }
 signal.throwIfAborted();
 const steps=new Map<string,{unique:boolean;failed:boolean}>();
 for(const s of d.steps??[]){const key=journalPublicStepId(s?.id);if(key)steps.set(key,{unique:!steps.has(key),failed:s?.status==="failed"});}
 const buildRows=d.steps?.filter(s=>s.id===stepRowId("build"))??[];
 const buildStep=buildRows.length===1&&["pending","running","done","failed","skipped"].includes(buildRows[0].status)?buildRows[0].status:null;
 const underFailed=lines.map(line=>{const g=steps.get(line.stepId);return g?.unique&&g.failed?{...line,fromFailedStep:true as const}:line;});
 return {deploymentId:d.id,view,origin:d.executor==="workflow"?"workflow-journal":"engine-journal",providerOutput:"not-collected",runStatus:d.status,
  buildStep,lines:underFailed,limited:partial||hasMore,partial,checkedAt:new Date().toISOString(),
  ...(scope?{scope}:{}),...(cursor?{cursor}:{}),...(nextCursor?{nextCursor}:{})};
}
