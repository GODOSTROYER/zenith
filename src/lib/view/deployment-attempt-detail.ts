import type { Deployment, DeploymentStep } from "@/lib/domain/types";
import { recordedInstant } from "./overview-attempt-evidence";
import { reviewRecordId } from "./overview-record-scope";
import { manifestScopeLabel } from "./service-config-comparison";

export interface DeploymentAttemptDetail {
  attemptId?: string;
  /** Optional fixed-language description of this attempt’s request, not what executed. */
  change?: string;
  /** An actual run start, never the request or a provider step. */
  startedAt?: string;
  /** Between this attempt’s saved, internally ordered start and terminal finish. */
  durationMs?: number;
  /** Most advanced recorded step in engine sequence, not a claim it completed or failed. */
  lastStage?: "build" | "deploy" | "verify";
  /** A TERMINAL run contains a specific last step still marked running. */
  interrupted: boolean;
}
type Attempt = Pick<Deployment,"id"|"createdAt"|"startedAt"|"endedAt"|"status"|"steps"> & Partial<Pick<Deployment,"changeSummary">>;
const terminal = new Set<Deployment["status"]>(["failed","cancelled","rolled_back","succeeded"]);
const stages: Record<DeploymentStep["phase"],NonNullable<DeploymentAttemptDetail["lastStage"]>> = {
  prepare:"build", provision:"deploy", release:"deploy", verify:"verify",
};
const stepStates = new Set<DeploymentStep["status"]>(["done","failed","running","pending","skipped"]);

/** Only canonical request phrases; never display a commit message, command, URL, provider prose or arbitrary name. */
function requestedChange(value:unknown):string|undefined {
  if(typeof value!=="string" || value.length>90 || /[\r\n\t]/.test(value))return;
  const text=value.trim();
  const portfolio=/^update (?:the )?portfolio(?: (landing page|service|website|site))?\.?$/i.exec(text);
  if(portfolio)return "Update the portfolio" + (portfolio[1] ? " "+portfolio[1].toLowerCase() : "");
  const revision=/^(Retry|Roll back to) r([1-9]\d{0,7})$/i.exec(text);
  if(revision)return (revision[1].toLowerCase()==="retry"?"Retry":"Roll back to")+" r"+String(Number(revision[2]));
  if(text==="no changes")return "No changes requested";
  // Actual tally() in actions/defs/deploy emits this exact ordered vocabulary.
  const words=["added","changed","removed"]; let last=-1;
  const entries=text.split(", ");
  if(entries.length>3)return;
  const safe:string[]=[];
  for(const entry of entries){
    const item=/^([1-9]\d{0,5}) (added|changed|removed)$/.exec(entry);
    if(!item)return;
    const index=words.indexOf(item[2]);if(index<=last)return;
    last=index;safe.push(String(Number(item[1]))+" "+words[index]);
  }
  return safe.join(", ");
}

export function deploymentAttemptDetail(d:Attempt, now:number|string|Date=Date.now()):DeploymentAttemptDetail {
  const out:DeploymentAttemptDetail = {interrupted:false};
  const isUuid = typeof d.id==="string" && /^(?:(?:dep|deploy|attempt)[-_])?[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(d.id);
  if (reviewRecordId(d.id) && (isUuid || manifestScopeLabel(d.id, "")) && !/(?:^|[^a-z0-9])(?:gh[pousr]_|github_pat_|sb_secret_|sk_(?:live|test)_|AKIA[A-Z0-9]{16}|ASIA[A-Z0-9]{16})/i.test(d.id)) out.attemptId=d.id;
  if(out.attemptId){const change=requestedChange(d.changeSummary);if(change)out.change=change;}
  const clock = typeof now==="string" ? recordedInstant(now) : now instanceof Date ? now.getTime() : now;
  const t = (v: unknown) => {
    const ms=recordedInstant(v);
    return ms!==undefined && clock!==undefined && Number.isFinite(clock) && ms<=clock ? ms : undefined;
  };
  const requested=t(d.createdAt), start=t(d.startedAt), end=t(d.endedAt);
  // If an explicit request/start/finish stamp contradicts another, don't calculate duration from the pair.
  if(start!==undefined && (!d.createdAt || (requested!==undefined && requested<=start)) && (!d.endedAt || end===undefined || start<=end)) {
    out.startedAt=new Date(start).toISOString();
    if(terminal.has(d.status) && end!==undefined && end>=start) out.durationMs=end-start;
  }
  if (!Array.isArray(d.steps)) return out;
  const seen=new Set<number>();
  let last:DeploymentStep|undefined;
  for(const s of d.steps) {
    if(!s || !Number.isSafeInteger(s.seq) || s.seq<0 || seen.has(s.seq) || !Object.hasOwn(stages,s.phase) || !stepStates.has(s.status))return out;
    seen.add(s.seq);
    if(s.status==="pending" || s.status==="skipped")continue;
    if(!last || s.seq>last.seq)last=s;
  }
  if(last){
    out.lastStage=stages[last.phase];
    const stepStart=t(last.startedAt);
    const coherentStart=!last.startedAt || (stepStart!==undefined && stepStart>=(start??requested??-Infinity) && stepStart<=(end??Infinity));
    out.interrupted=(d.status==="failed" || d.status==="cancelled" || d.status==="rolled_back") && last.status==="running" && !last.endedAt && coherentStart;
  }
  return out;
}
