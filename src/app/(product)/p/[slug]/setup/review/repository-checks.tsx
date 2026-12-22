"use client";
import { useEffect, useState } from "react";
import { inspectRepository, readProjectSource, type ProjectSourceView } from "@/lib/client/setup-github";
import type { Service } from "@/lib/domain/types";
import { githubImportIdentity } from "@/lib/sources/github/import-identity";
import { importChecks, type ImportCheck } from "@/lib/view/import-checks";
import { draftImportServiceId } from "@/lib/view/import-configuration";

type Candidate = { id: string; repo: string; commit: string; dockerfile?: string; context?: string; digest?: string };
type Result = { kind: "reading" } | { kind: "unverified"; reason: string } | { kind: "result"; rows: ImportCheck[]; commit: string; checkedAt: string };
const changed = "The attached source or draft changed. Recheck before relying on these findings.";
const unavailable = "No current comparison is available. Check repository access and retry.";
const notPinned = "No matching immutable GitHub source could be confirmed for this draft.";
const keyOf = (s: ProjectSourceView) => JSON.stringify([s.projectId,s.bindingId,"repositoryId" in s ? s.repositoryId : undefined,s.repository,s.ref,s.root,s.contextDir,s.version,!!s.revoked]);

/** Reads the existing attachment, then checks its exact staged SHA with the current
 * user's access. Never trusts URL parameters, a previous import result or branch HEAD. */
async function checkCurrent(workspaceId: string, projectId: string, candidates: Candidate[], signal: AbortSignal): Promise<Result> {
  const before = await readProjectSource(workspaceId, projectId, signal);
  const source = before.source;
  if (!source || source.revoked || source.projectId !== projectId || source.version !== before.version || !("repositoryId" in source) ||
      typeof source.repositoryId !== "number" || !Number.isSafeInteger(source.repositoryId) || source.repositoryId < 1) return {kind:"unverified", reason:notPinned};
  const expectedId = await draftImportServiceId(githubImportIdentity(projectId,source.bindingId,source.ref,source.root));
  signal.throwIfAborted();
  const service = candidates.find(c => c.id === expectedId);
  if (!service || service.repo !== "https://github.com/" + source.repository ||
      !/^[a-f0-9]{40}$/.test(service.commit) || !service.dockerfile || !service.digest || !/^[a-f0-9]{64}$/.test(service.digest) ||
      (service.context ?? "") !== source.contextDir) return {kind:"unverified", reason:notPinned};
  const result = await inspectRepository(workspaceId, {projectId,repository:source.repository,ref:source.ref,commit:service.commit,
    root:source.root,contextDir:source.contextDir}, signal);
  signal.throwIfAborted();
  const proof = result.buildSource;
  if (!result.viaBinding || result.bindingId !== source.bindingId || result.repositoryId !== source.repositoryId || result.commitSha !== service.commit ||
      result.owner + "/" + result.repo !== source.repository || !proof || proof.repo !== source.repository ||
      proof.ref !== service.commit || proof.contextDigest !== service.digest || proof.dockerfile !== service.dockerfile ||
      proof.contextDir !== source.contextDir || result.importConfiguration?.serviceId !== expectedId ||
      result.importConfiguration.state !== "ready" || !result.reviewChecks?.draftChecked || !result.reviewChecks.service)
    return {kind:"unverified", reason:changed};
  const after = await readProjectSource(workspaceId, projectId, signal);
  signal.throwIfAborted();
  if (!after.source || after.version !== before.version || keyOf(after.source) !== keyOf(source))
    return {kind:"unverified", reason:changed};
  const checks = importChecks(result, source.root);
  if (checks.draftState !== "existing") return {kind:"unverified", reason:changed};
  return {kind:"result", rows:checks.rows, commit:service.commit, checkedAt:new Date().toISOString()};
}

function CurrentRead({workspaceId, projectId, candidates}: { workspaceId:string; projectId:string; candidates:Candidate[] }) {
  // Parent keys this disclosure to the exact review snapshot. A poll that
  // returns the same snapshot needn't read GitHub a second time.
  const [snapshot] = useState(candidates);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<Result>({kind:"reading"});
  useEffect(() => {
    const controller = new AbortController();
    void checkCurrent(workspaceId, projectId, snapshot, controller.signal).then(next => {
      if (!controller.signal.aborted) setResult(next);
    }).catch(() => { if (!controller.signal.aborted) setResult({kind:"unverified",reason:unavailable}); });
    return () => controller.abort();
  }, [workspaceId,projectId,snapshot,attempt]);
  return <div className="mt-2 space-y-2">
    <p className="text-[13px] text-ink-mute" role="status">
      {result.kind === "reading" ? "Rechecking the attached commit and current draft…" : result.kind === "unverified" ? "Not checked. " + result.reason :
        (result.rows.length ? result.rows.length + (result.rows.length === 1 ? " outstanding check" : " outstanding checks") : "No outstanding checks reported by this inspection") + " · " + result.commit.slice(0,12)}
    </p>
    {result.kind === "result" && <p className="text-xs text-ink-mute">Checked at <time dateTime={result.checkedAt}>{new Date(result.checkedAt).toLocaleTimeString([], {hour:"2-digit",minute:"2-digit"})}</time>.</p>}
    {result.kind === "result" && result.rows.length > 0 && <ul className="divide-y divide-line">
      {result.rows.map(row => <li key={row.id} className="py-2"><span className="text-[13px] font-medium text-ink">{row.title}</span>
        <p className="mt-0.5 text-xs text-ink-mute">{row.detail}</p></li>)}
    </ul>}
    <p className="text-xs text-ink-mute">Source and draft only. These checks do not verify a running deployment.</p>
    {result.kind !== "reading" && <button type="button" onClick={() => { setResult({kind:"reading"}); setAttempt(n=>n+1); }}
      className="min-h-8 rounded-sm text-xs font-medium text-ink underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus">Recheck source</button>}
  </div>;
}
function ScopedDisclosure(props:{workspaceId:string;projectId:string;admin:boolean;candidates:Candidate[]}) {
  const [open,setOpen]=useState(false);
  return <details className="my-2 rounded-ctl border border-line px-3 py-1.5" onToggle={event=>setOpen(event.currentTarget.open)}>
    <summary className="min-h-8 cursor-pointer rounded-sm py-1 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus">Repository checks</summary>
    {open && (props.admin ? <CurrentRead workspaceId={props.workspaceId} projectId={props.projectId} candidates={props.candidates}/> :
      <p className="mt-2 text-[13px] text-ink-mute">Not checked. A workspace admin can recheck the attached GitHub source.</p>)}
  </details>;
}

/** Non-GitHub projects retain their original review. No deployment or editing capabilities here. */
export function ReviewRepositoryChecks({workspaceId,projectId,environmentId,draftHash,services,admin}: {
  workspaceId:string;projectId:string;environmentId:string;draftHash?:string;services:readonly Service[];admin:boolean
}) {
  const candidates: Candidate[]=[];
  for (const s of services) if (/^git-[a-f0-9]{32}$/.test(s.id) && s.source.type==="git") {
    const x=s.source; candidates.push({id:s.id,repo:x.repo,commit:x.ref,dockerfile:x.dockerfile,context:x.contextDir,digest:x.contextDigest});
  }
  if (!candidates.length || !workspaceId) return null;
  return <ScopedDisclosure key={JSON.stringify([workspaceId,projectId,environmentId,draftHash,admin,candidates])}
    workspaceId={workspaceId} projectId={projectId} admin={admin} candidates={candidates}/>;
}
