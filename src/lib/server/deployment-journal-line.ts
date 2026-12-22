import {STEP_ORDER,stepRowId} from "@/lib/bridge/steps";
import {redactText,truncateUtf8} from "@/lib/machines/redact";
import type {DeploymentJournalLine} from "@/lib/view/deployment-log-journal";

const MAX_LINE_BYTES=2048, MAX_INPUT_LINE_BYTES=8192;
export const OVERSIZED_JOURNAL_NOTE="[Oversized journal line omitted]";
const steps=new Set<string>([...STEP_ORDER,...STEP_ORDER.map(stepRowId),
  ..."verify health readiness prepare provision cleanup apply rollback".split(" ").flatMap(s=>[s,"step-"+s])]);
/** A workflow step key or an in-process engine's ordinal, never a free-form provider id or access token.
 * Empty is a run-level note with no provable step association. */
export function journalPublicStepId(input:unknown):string|undefined{
  if(typeof input!=="string")return;
  if(input.length>96)return "";
  return (/^s\d{1,7}$/.test(input)||steps.has(input))?input:"";
}
export function journalPublicTime(input:unknown):string|undefined{
  if(typeof input!=="string"||input.length>40||
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,9})?(?:Z|[+-]\d\d:\d\d)$/.test(input))return;
  const day=Date.parse(input.slice(0,10)+"T00:00:00.000Z");
  if(!Number.isFinite(day)||new Date(day).toISOString().slice(0,10)!==input.slice(0,10)||
     Number(input.slice(11,13))>23||Number(input.slice(14,16))>59||Number(input.slice(17,19))>59)return;
  const t=Date.parse(input);return Number.isFinite(t)?new Date(t).toISOString():undefined;
}
type Candidate={seq?:unknown;ts?:unknown;stepId?:unknown;stream?:unknown;line?:unknown};
/** Shared by file/Postgres snapshots and the existing authenticated event stream. Never render an unvalidated raw record. */
export function projectJournalLine(row:Candidate|null|undefined):{record:DeploymentJournalLine;partial:boolean}|undefined{
  if(!row||typeof row!=="object")return;
  const {seq,stream,line}=row,stepId=journalPublicStepId(row.stepId),ts=journalPublicTime(row.ts);
  if(typeof seq!=="number"||!Number.isSafeInteger(seq)||seq<0||!ts||stepId===undefined||
    (stream!=="info"&&stream!=="provider")||typeof line!=="string")return;
  if(line.length>MAX_INPUT_LINE_BYTES||Buffer.byteLength(line)>MAX_INPUT_LINE_BYTES)return {record:{seq,ts,stepId,stream,line:OVERSIZED_JOURNAL_NOTE},partial:true};
  // Strip terminal/bidi formatting before recognizing credentials, then redact the full remaining note before clipping it.
  const cleared=line.replace(/[\p{Cc}\u200b-\u200f\u202a-\u202e\u2060-\u2069]/gu,c=>c==="\n"||c==="\t"?c:"");
  if(!cleared.trim())return;
  const scrubbed=redactText(cleared).text.replace(/\bhttps?:\/\/[^\s<>"']+/gi,url=>/[?#@]/.test(url)?"[URL omitted]":url)
    .replace(/\barn:(?:aws|aws-us-gov|aws-cn):[^\s<>"']+/gi,"[AWS resource omitted]");
  const clipped=truncateUtf8(scrubbed,MAX_LINE_BYTES-3);
  return {record:{seq,ts,stepId,stream,line:clipped.text+(clipped.truncated?"…":"")},partial:clipped.truncated};
}

export function readJournalLine(row:Candidate|null|undefined):DeploymentJournalLine|undefined{return projectJournalLine(row)?.record;}
