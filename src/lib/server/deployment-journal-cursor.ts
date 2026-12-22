/** Cursors continue a read; never grant access. The route proves scope independently on every request. */
import {createHash,randomUUID} from "node:crypto";
import type {JournalScope,DeploymentLogView} from "@/lib/view/deployment-log-journal";
import {journalScopeKeys} from "@/lib/view/deployment-log-journal";
export type FileWindow={dev:number;ino:number;size:number;mtime:number;end:number;before?:number};
export class JournalCursorExpired extends Error{constructor(){super("Refresh this journal snapshot.");}}
const files=new Map<string,{scope:string;expires:number;pos:FileWindow}>();
const cap=1_024,lifetime=15*60_000;
const fingerprint=(s:JournalScope,view:DeploymentLogView)=>createHash("sha256").update(JSON.stringify([...journalScopeKeys.map(k=>s[k]),view])).digest("hex").slice(0,32);
export function fileJournalCursor(s:JournalScope,view:DeploymentLogView,pos:FileWindow):string{
 const now=Date.now();for(const [k,v] of files){if(v.expires<=now)files.delete(k);}
 while(files.size>=cap)files.delete(files.keys().next().value!);
 const token="f1_"+randomUUID().replaceAll("-","");files.set(token,{scope:fingerprint(s,view),expires:now+lifetime,pos});return token;
}
export function readFileCursor(s:JournalScope,view:DeploymentLogView,token:string):FileWindow{
 const r=files.get(token);if(!r||r.scope!==fingerprint(s,view)||r.expires<=Date.now())throw new JournalCursorExpired();return r.pos;
}
// A stateless run-local sequence boundary works when successive Postgres pages land on different workers.
// Its checksum rejects accidental reuse across a user/view; neither input nor checksum is an authorization decision.
export const pgJournalCursor=(s:JournalScope,view:DeploymentLogView,before:number)=>"p1_"+before.toString(36)+"_"+fingerprint(s,view);
export function readPgCursor(s:JournalScope,view:DeploymentLogView,token:string):number{
 const m=/^p1_([a-z0-9]{1,11})_([a-f0-9]{32})$/.exec(token);if(!m)throw new JournalCursorExpired();
 const n=Number.parseInt(m[1],36);if(!Number.isSafeInteger(n)||n<1||pgJournalCursor(s,view,n)!==token)throw new JournalCursorExpired();return n;
}
