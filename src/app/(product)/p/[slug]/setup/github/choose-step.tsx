"use client";
/**
 * 33 step 2 — "Choose a repository": a connected repository, a branch
 * (`GET …/github/branches`), a build check (`GET …/github/inspect`), then
 * Add to draft attaches the source to the project (`POST …/github/project-source`,
 * as `p/[slug]/repository` does) and adds the service to the draft with
 * `system.addService` (source git: repo / ref / dockerfile). Nothing deploys.
 */
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertTriangle, ArrowRight, CheckCircle2, Info } from "lucide-react";
import { BackLink } from "@/components/flow/back-link";
import { FlowActions } from "@/components/flow/focused-flow";
import { useRunAction } from "@/components/screens/use-run-action";
import { useGithubImportProject } from "@/components/shell/github-import-scope";
import { buildProjectHref } from "@/components/shell/use-project-href";
import { InfrastructureReview } from "./infrastructure-review";
import { sourceError } from "@/components/sources/repository-picker";
import { ApiError } from "@/lib/client/api";
import { lostReadAccess } from "@/lib/client/read-recovery";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Field } from "@/components/ui/field";
import { Select } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { cx } from "@/lib/format";
import {
  attachProjectSource,
  inspectRepository,
  readBranches,
  readProjectSource,
  type GithubBranch,
  type GithubInspection,
  type ProjectSourceView,
} from "@/lib/client/setup-github";
import {
  buildCheck,
  continueBlockedReason,
  githubAccessNotices,
  serviceNameFor,
  type BuildCheck,
  type SetupGithubModel,
} from "@/lib/view/setup-github";
import { ensureImportSource, ImportReviewError, targetAttached, type ImportTarget } from "@/lib/view/github-import";
import { githubImportIdentity } from "@/lib/sources/github/import-identity";
import { importRuntimeAdmission } from "@/lib/view/import-runtime-admission";
import { safeImportHealthLabel } from "@/lib/view/import-health-label";
import { AccountIcon } from "./parts";

type Loaded<T> = { status: "idle" } | { status: "loading" } | { status: "error"; message: string } | { status: "ready"; data: T };

const CHECK_ICON = { ok: CheckCircle2, warn: AlertTriangle, info: Info } as const;
const CHECK_INK = { ok: "text-ok", warn: "text-warn", info: "text-info" } as const;

function inspectedTarget(
  projectId: string, bindingId: string, ref: string, fullName: string,
  inspected: GithubInspection, candidate: NonNullable<BuildCheck["candidate"]>,
): ImportTarget {
  if (!inspected.viaBinding || inspected.bindingId !== bindingId ||
    `${inspected.owner}/${inspected.repo}`.toLowerCase() !== fullName.toLowerCase())
    throw new ImportReviewError("The repository connection changed. Refresh the source and review it again.");
  if (!Number.isSafeInteger(inspected.repositoryId) || inspected.repositoryId < 1 ||
    typeof inspected.bindingVersion!=="number" || !Number.isSafeInteger(inspected.bindingVersion) || inspected.bindingVersion<1)
    throw new ImportReviewError("The current repository grant could not be confirmed. Refresh the source before adding it.");
  const proof = inspected.buildSource;
  if (candidate.dockerfile && (!proof || proof.repo.toLowerCase() !== fullName.toLowerCase() ||
    proof.ref !== inspected.commitSha || proof.dockerfile !== candidate.dockerfile ||
    !/^[a-f0-9]{40}$/.test(proof.ref) || !/^[a-f0-9]{64}$/.test(proof.contextDigest)))
    throw new ImportReviewError("The selected Dockerfile has no matching inspected commit. Refresh the build check.");
  return { projectId, bindingId, ref, root: candidate.root, contextDir: proof?.contextDir ?? "" };
}

function selectionSummary(source: Pick<ImportTarget, "ref" | "root" | "contextDir">, repo: string) {
  return `${repo} · ${source.ref} · folder ${source.root || "/"} · context ${source.contextDir || "/"}`;
}

export function ChooseStep({
  model,
  back,
  onCancel,
  addRepositoryHref,
  reviewHref,
  pagination,
}: {
  model: SetupGithubModel;
  back: string;
  onCancel: () => void;
  addRepositoryHref: string;
  reviewHref: string;
  pagination?: ReactNode;
}) {
  const { project, selectedEnvId } = useGithubImportProject();
  const router = useRouter();
  const portHintId = useId();
  const workspaceId = project.workspaceId;
  const { run } = useRunAction();

  const firstConnected = model.repositories.find((r) => !r.disabled)?.bindingId ?? "";
  const [bindingId, setBindingId] = useState(firstConnected);
  const [branch, setBranch] = useState<string>();
  const [branches, setBranches] = useState<Loaded<GithubBranch[]>>({ status: "idle" });
  const [providerDefault, setProviderDefault] = useState<string>();
  const [nextBranches, setNextBranches] = useState<string | null>(null);
  const [loadingBranches, setLoadingBranches] = useState(false);
  const [branchPageError, setBranchPageError] = useState<string>();
  const branchLifetime = useRef<AbortSignal | null>(null);
  const paging = useRef(false);
  const selectionTouched = useRef(false);
  const [inspection, setInspection] = useState<Loaded<GithubInspection>>({ status: "idle" });
  const [root, setRoot] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const [source, setSource] = useState<Loaded<{ source: ProjectSourceView | null; version: number }>>({ status: "loading" });
  const [startupSource, setStartupSource] = useState<ProjectSourceView | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string>();
  const [confirmedHealthSelection,setConfirmedHealthSelection]=useState<string>();
  const [confirmedPortSelection, setConfirmedPortSelection] = useState<string>();
  const inFlight = useRef(false);
  const scopeTicket = useRef({ active: false });
  const repository = model.repositories.find((r) => r.bindingId === bindingId);
  const available = !!repository && !repository.disabled;
  const access = githubAccessNotices(model.repositories, bindingId);
  // An already-sent write is not cancellable. Leaving the route must not
  // trigger the *next* write or navigate from a later screen.
  useEffect(() => {
    const ticket = { active: true };
    scopeTicket.current = ticket;
    inFlight.current = false; setBusy(false); setFailure(undefined);
    return () => { ticket.active = false; };
  }, [workspaceId, project.id, reviewHref, bindingId, available, branch, root]);



  // The project's current source and its version (the attach is compare-and-set on it).
  useEffect(() => {
    const controller = new AbortController();
    setSource({ status: "loading" });
    readProjectSource(workspaceId, project.id, controller.signal)
      .then((data) => {
        if (controller.signal.aborted) return;
        setSource({ status: "ready", data });
        setStartupSource(data.source);
      })
      .catch((error: unknown) => !controller.signal.aborted && setSource({ status: "error", message: sourceError(error) }));
    return () => controller.abort();
  }, [workspaceId, project.id, attempt]);

  const current = source.status === "ready" ? source.data.source : null;
  // Initial/explicit-refresh defaults must not reset the reviewed port or branch
  // between a successful attach and a separately retried service stage.
  const preferredRef = !selectionTouched.current && startupSource && !startupSource.revoked && startupSource.bindingId === bindingId ? startupSource.ref : undefined;
  const preferredRoot = preferredRef && startupSource?.root ? startupSource.root : undefined;
  useEffect(() => {
    if (!selectionTouched.current && startupSource && !startupSource.revoked && model.repositories.some(r => r.bindingId === startupSource.bindingId && !r.disabled)) setBindingId(startupSource.bindingId);
  }, [startupSource, model.repositories]);

  // Branches of the chosen repository. Trust the provider or the attached
  // source, never a name heuristic; show a default even when it is on page 2.
  useEffect(() => {
    setBranch(undefined);
    setInspection({ status: "idle" });
    setRoot(preferredRoot);
    setProviderDefault(undefined); setNextBranches(null); setBranchPageError(undefined);
    setLoadingBranches(false); paging.current = false;
    if (!bindingId || !available) {
      setBranches({ status: "idle" });
      return;
    }
    const controller = new AbortController();
    branchLifetime.current = controller.signal;
    setBranches({ status: "loading" });
    readBranches(workspaceId, bindingId, controller.signal)
      .then((out) => {
        if (controller.signal.aborted) return;
        setBranches({ status: "ready", data: out.branches });
        setProviderDefault(out.defaultBranch);
        setNextBranches(out.nextCursor ?? null);
        setBranch(out.branches.length ? preferredRef || out.defaultBranch : undefined);
      })
      .catch((error: unknown) => !controller.signal.aborted && setBranches({ status: "error", message: sourceError(error) }));
    return () => controller.abort();
  }, [workspaceId, bindingId, available, attempt, preferredRef, preferredRoot]);

  const loadBranchPage = async () => {
    const signal = branchLifetime.current;
    if (!signal || signal.aborted || paging.current || !nextBranches) return;
    paging.current = true; setLoadingBranches(true); setBranchPageError(undefined);
    try {
      const out = await readBranches(workspaceId, bindingId, signal, nextBranches);
      if (signal.aborted) return;
      if (out.nextCursor === nextBranches) throw new Error("Branch list did not advance. Refresh and retry.");
      setBranches(prior => prior.status !== "ready" ? prior : ({ status: "ready", data: [...new Map([...prior.data, ...out.branches].map(b => [b.name, b])).values()] }));
      setNextBranches(out.nextCursor ?? null);
    } catch (err) {
      if (!signal.aborted) {
        const message = sourceError(err);
        if (err instanceof ApiError && lostReadAccess(err)) {
          // Losing permission to this repository invalidates its old branches and draft evidence.
          // Do not attach or continue staging after an in-flight source recheck returns.
          scopeTicket.current.active = false;
          setBranch(undefined); setNextBranches(null); setProviderDefault(undefined);
          setInspection({ status: "idle" }); setBranches({ status: "error", message });
        } else setBranchPageError(message);
      }
    } finally { if (!signal.aborted) { paging.current = false; setLoadingBranches(false); } }
  };

  const inspectedContext = startupSource && !startupSource.revoked && startupSource.bindingId === bindingId &&
    startupSource.ref === branch && startupSource.root === (root === "." ? "" : root ?? "") ? startupSource.contextDir : "";

  // The build check: inspect the branch (and, once chosen, one app folder at the same commit).
  const pinnedCommit = inspection.status === "ready" ? inspection.data.commitSha : undefined;
  const pinned = useRef<string | undefined>(undefined);
  pinned.current = pinnedCommit;
  useEffect(() => {
    if (!repository || !available || !branch) return;
    const controller = new AbortController();
    setInspection({ status: "loading" });
    inspectRepository(
      workspaceId,
      { projectId: project.id, repository: repository.fullName, ref: branch, root: root ?? "", contextDir: inspectedContext, ...(root !== undefined && pinned.current ? { commit: pinned.current } : {}) },
      controller.signal
    )
      .then(async (data) => {
        if (controller.signal.aborted) return;
        const candidate = buildCheck(data).candidate;
        // Resolve a nested build context *before* any comparison/confirmation.
        // The second response supplies the app-scoped plan as well as its immutable proof.
        if (candidate?.dockerfile && !data.buildSource && candidate.root && !root) {
          const nested = await inspectRepository(workspaceId, {
            projectId: project.id, repository: repository.fullName, ref: branch, commit: data.commitSha, root: candidate.root, contextDir: inspectedContext,
          }, controller.signal);
          if (controller.signal.aborted) return;
          if (nested.commitSha !== data.commitSha || nested.bindingVersion !== data.bindingVersion ||
            nested.bindingId !== data.bindingId || nested.repositoryId !== data.repositoryId)
            throw new ImportReviewError("The inspected revision or repository grant changed. Refresh and review before continuing.");
          inspectedTarget(project.id, bindingId, branch, repository.fullName, nested, candidate);
          data = { ...data, plan: nested.plan, buildSource: nested.buildSource, importConfiguration: nested.importConfiguration, reviewChecks: nested.reviewChecks, runtimePreview: nested.runtimePreview };
        }
        setInspection({ status: "ready", data });
      })
      .catch((error: unknown) => !controller.signal.aborted && setInspection({ status: "error", message: error instanceof ImportReviewError ? error.message : sourceError(error) }));
    return () => controller.abort();
    // `repository` is derived from bindingId; re-running on its identity would refetch each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspaceId, project.id, bindingId, available, branch, root, inspectedContext, attempt]);

  const check: BuildCheck | undefined = inspection.status === "ready" ? buildCheck(inspection.data) : undefined;
  // Apply a static hint only after explicit confirmation for this exact source.
  const candidateRoot = check?.candidate?.root;
  const data = inspection.status==="ready" ? inspection.data : undefined;
  const admission = data && check?.candidate ? importRuntimeAdmission(data,candidateRoot,check.candidate.strategy==="dockerfile" && !check.candidate.needsDockerfile ? check.candidate.dockerfile : undefined) : undefined;
  const runtime = data?.runtimePreview;
  const legacyChecked = data?.reviewChecks;
  const draftState = runtime?.draftState ?? (legacyChecked?.draftChecked ? (legacyChecked.service ? "existing":"new") : "unknown");
  const suggestedPort = draftState==="new" && !admission?.issue && data?.buildSource ? admission?.detectedPort : undefined;
  const portSelection = suggestedPort !== undefined && inspection.status === "ready"
    ? JSON.stringify([workspaceId, project.id, bindingId, branch, root, candidateRoot, attempt, inspection.data.bindingVersion, inspection.data.commitSha, suggestedPort])
    : undefined;
  const suggestedHealth=draftState==="new"&&!admission?.issue&&data?.buildSource ? safeImportHealthLabel(runtime?.detected?.healthPath) : undefined;
  const healthSelection=suggestedHealth&&data ? JSON.stringify([workspaceId,project.id,bindingId,branch,root,candidateRoot,attempt,data.bindingVersion,data.commitSha,suggestedHealth]) : undefined;
  const useSuggestedHealth=!!healthSelection&&healthSelection===confirmedHealthSelection;
  const useSuggestedPort = portSelection !== undefined && portSelection === confirmedPortSelection;
  const resolved = (() => {
    if (inspection.status !== "ready" || !check?.candidate || !repository || !branch) return undefined;
    try { return { target: inspectedTarget(project.id, bindingId, branch, repository.fullName, inspection.data, check.candidate) }; }
    catch (error) { return { issue: error instanceof ImportReviewError ? error.message : "Refresh the source and review it again." }; }
  })();
  const target = resolved?.target;
  const isAttached = target ? targetAttached(current, target) : false;
  const needsReplacement = !!(current && target && !isAttached);
  const knownChanged = runtime?.reason==="staged-source-changed" || (!runtime && !!data?.importConfiguration?.serviceId && legacyChecked?.draftChecked===false);
  const changedMessage=knownChanged ? "The staged service uses a different source or build context. Review its settings before adding this source." : undefined;
  const admitted = !!target && !!admission && !admission.issue && !knownChanged;
  const effectiveDraftPort=admitted ? (draftState==="existing" ? runtime?.draft?.port : draftState==="new" ? (useSuggestedPort ? suggestedPort : 3000) : undefined) : undefined;
  const draftPortLabel=admitted ? effectiveDraftPort!==undefined ? "Draft port: "+effectiveDraftPort : draftState==="existing" && runtime?.draft ? "Draft port: not set" : "Draft port: not checked" : undefined;
  const actionLabel = isAttached ? "Continue draft" : needsReplacement ? "Replace source and add to draft" : "Add to draft";
  const emptyBranchList = branches.status === "ready" && !branches.data.length && !nextBranches;
  const emptyBranchHint = emptyBranchList ? "No branches yet. Push a first commit on GitHub or choose another repository, then retry." : undefined;
  const blocked = emptyBranchHint ?? access.selected ??
    (inspection.status === "error" ? "Refresh the build check before adding this source." : undefined) ??
    continueBlockedReason({ bindingId: repository && !repository.disabled ? bindingId : undefined, branch, check, checking: inspection.status === "loading" }) ??
    resolved?.issue ?? admission?.issue ?? changedMessage ?? (source.status === "loading" ? "Reading this project's source…" : source.status === "error" ? "Retry reading this project's source first." : undefined);

  const branchOptions = useMemo(() => {
    if (branches.status !== "ready") return [];
    const options = new Map(branches.data.map(b => [b.name, b.protected ? `${b.name} · protected` : b.name]));
    if (providerDefault) options.set(providerDefault, `${options.get(providerDefault) ?? providerDefault} · default`);
    if (branch && !options.has(branch)) options.set(branch, `${branch} · attached`);
    return [...options].map(([value,label]) => ({ value, label }));
  }, [branches, providerDefault, branch]);

  const proceed = async () => {
    if (blocked || inFlight.current || !target || source.status !== "ready" || inspection.status !== "ready" || !check?.candidate || !branch || !repository) return;
    const ticket = scopeTicket.current;
    const stillHere = () => ticket.active;
    inFlight.current = true; setBusy(true); setFailure(undefined);
    const candidate = check.candidate, checked = inspection.data, proof = checked.buildSource;
    let attached = false;
    try {
      const saved = await ensureImportSource(target, source.data.version,
        () => readProjectSource(workspaceId, project.id), expectedVersion => {
          if (!stillHere()) throw new ImportReviewError("Left draft before saving.");
          return attachProjectSource(workspaceId, { ...target, expectedVersion });
        });
      if (!stillHere()) return;
      attached = true; setSource({ status: "ready", data: saved });
      const result = await run("system.addService", {
        input: {
          projectId: project.id, name: serviceNameFor(checked.repo, candidate.root), kind: "web",
          repo: `https://github.com/${repository.fullName}`, ref: proof?.ref ?? branch,
          ...(candidate.dockerfile ? { dockerfile: candidate.dockerfile } : {}),
          ...(useSuggestedPort && suggestedPort !== undefined ? { port: suggestedPort } : {}),
          ...(useSuggestedHealth && suggestedHealth ? { healthPath:suggestedHealth } : {}),
          githubImport: { bindingId, branch, root: candidate.root, sourceVersion: saved.version, bindingVersion: checked.bindingVersion, ...(proof ? { proof: { contextDir: proof.contextDir, contextDigest: proof.contextDigest } } : {}) },
        },
        scope: { projectId: project.id },
      }, { silent: true });
      if (!stillHere()) return;
      if (result) router.push(reviewHref);
      else setFailure("Source saved. Adding the service was not confirmed. Continue draft to retry.");
    } catch (error) {
      if (stillHere()) setFailure(attached
        ? "Source saved. Adding the service was not confirmed. Continue draft to retry."
        : error instanceof ImportReviewError ? error.message : sourceError(error));
    } finally { if (stillHere()) { inFlight.current = false; setBusy(false); } }
  };

  const retry = () => setAttempt((n) => n + 1);

  return (
    <section aria-labelledby="github-choose-title" className="min-h-full bg-canvas px-5 pb-12 pt-5 text-ink sm:px-10">
      <div className="mx-auto w-full max-w-[1020px]">
        {busy ? <span aria-disabled="true" className="inline-flex min-h-8 items-center text-sm text-ink-mute">← Back</span> : <BackLink href={back} label="Back" />}
        <header className="mb-6 mt-7 sm:mt-8">
          <p className="mb-2 text-xs font-medium text-ink-mute">Project setup / GitHub</p>
          <h1 id="github-choose-title" className="text-[32px] font-semibold leading-tight tracking-[-0.04em] sm:text-[40px]">Choose a repository</h1>
          <p className="mt-2 text-[15px] text-ink-mute">Choose a branch to inspect its build files.</p>
        </header>
        <div className="grid items-start gap-6 lg:grid-cols-[minmax(240px,.76fr)_minmax(0,1.55fr)] lg:gap-8">
          <section data-import-source aria-label="GitHub source" className="min-w-0">
            <div className="flex items-center gap-3 border-b border-line pb-4">
              <AccountIcon />
              <div className="min-w-0">
                <h2 className="break-words text-[16px] font-semibold">{model.account!.name}</h2>
                <p className="text-xs text-ink-mute">{model.account!.typeLabel} · {model.account!.countLabel}</p>
              </div>
            </div>
            <div className="space-y-4 pt-4">
            {access.selected && <Callout compact tone="warn">{access.selected} Choose another repository.</Callout>}
            {access.other.length > 0 && <details className="text-xs text-ink-mute">
              <summary className="cursor-pointer py-1 focus-visible:outline-2 focus-visible:outline-focus">Other repository access · {access.other.length}</summary>
              <ul className="mt-1 space-y-1">{access.other.map(note => <li key={note}>{note}</li>)}</ul>
            </details>}
            {source.status === "error" && <Callout tone="err" title="This project's source couldn't be read" actions={<Button size="sm" variant="quiet" onClick={retry}>Retry</Button>}>{source.message}</Callout>}
            <Field label="Repository">
              <Select
                value={bindingId}
                placeholder="Choose a repository"
                disabled={busy}
                options={model.repositories.map((r) => ({ value: r.bindingId, label: r.note ? `${r.fullName} · ${r.note}` : r.fullName, disabled: r.disabled }))}
                onChange={(event) => { selectionTouched.current = true; setBranch(undefined); setInspection({ status: "idle" }); setRoot(undefined); setFailure(undefined); setConfirmedPortSelection(undefined); setBindingId(event.target.value); }}
              />
            </Field>
            {pagination}
            <Field label="Branch">
              {branches.status === "loading" ? (
                <Skeleton height={40} />
              ) : (
                <Select
                  value={branch ?? ""}
                  placeholder={branches.status === "ready" && branchOptions.length === 0 ? "No branches" : "Choose a branch"}
                  disabled={busy || branches.status !== "ready" || branchOptions.length === 0}
                  options={branchOptions}
                  onChange={(event) => {
                    setRoot(undefined); setInspection({ status: "idle" }); setFailure(undefined); setConfirmedPortSelection(undefined);
                    setBranch(event.target.value);
                  }}
                />
              )}
            </Field>
            {emptyBranchList && <Button size="sm" variant="quiet" onClick={retry}>Retry branches</Button>}
            {nextBranches && <Button size="sm" variant="quiet" busy={loadingBranches} disabled={busy} onClick={() => void loadBranchPage()}>Load more branches</Button>}
            {branchPageError && <Callout tone="warn">{branchPageError}</Callout>}
            {branches.status === "error" && (
              <Callout tone="err" actions={<Button size="sm" variant="quiet" onClick={retry}>Retry</Button>}>
                {branches.message}
              </Callout>
            )}
            {current && (
              <p className="text-[13px] text-ink-mute [overflow-wrap:anywhere]">
                {needsReplacement && target && repository
                  ? <>Replace {selectionSummary(current, current.repository)} → {selectionSummary(target, repository.fullName)}</>
                  : isAttached ? <>Attached: {selectionSummary(current, current.repository)}. Continue this draft.</>
                  : <>Attached: {selectionSummary(current, current.repository)}. Checking the selected source…</>}
              </p>
            )}
              {busy ? <span aria-disabled="true" className="text-[13px] text-ink-mute">Connect another repository</span> : <Link href={addRepositoryHref} className="inline-flex min-h-9 items-center gap-1 text-[13px] font-medium text-ink-mute underline-offset-4 hover:text-ink hover:underline">
                Connect another repository <ArrowRight aria-hidden="true" className="h-3.5 w-3.5" />
              </Link>}
            </div>
          </section>
          <section aria-label="Deployment preview" className="min-w-0 rounded-2xl border border-line bg-bg1 px-5 py-5 sm:px-7 sm:py-6">
            <header className="mb-4 flex items-baseline justify-between gap-3">
              <h2 className="text-[22px] font-semibold leading-none tracking-[-0.035em]">Deployment preview</h2>
              <span className="rounded-full border border-line px-2.5 py-1 text-xs font-medium text-ink-mute">Draft only</span>
            </header>
            <BuildResult
              inspection={inspection}
              check={check}
              stageable={!blocked && !busy}
              idleHint={emptyBranchList ? "Waiting for the first branch." : undefined}
              portControl={admitted && <>{suggestedPort !== undefined && (
                <label className="mt-3 flex items-start gap-2.5 rounded-ctl bg-inset px-3 py-2 text-[13px] text-ink">
                  <input type="checkbox" aria-describedby={portHintId} className="mt-0.5" checked={useSuggestedPort} disabled={busy}
                    onChange={event => setConfirmedPortSelection(event.target.checked ? portSelection : undefined)} />
                  <span>Use detected port <b className="font-medium">{suggestedPort}</b>
                    <span id={portHintId} className="block text-xs text-ink-mute">{useSuggestedPort ? "This port will be saved in the new service draft." : "Leave off to use port 3000 in the new draft."}</span>
                  </span>
                </label>
              )}{suggestedHealth&&<label className="mt-2 flex items-center gap-2.5 rounded-ctl bg-inset px-3 py-2 text-[13px] text-ink"><input type="checkbox" checked={useSuggestedHealth} disabled={busy} onChange={e=>setConfirmedHealthSelection(e.target.checked?healthSelection:undefined)} /><span>Use detected health path <b className="font-medium">{suggestedHealth}</b></span></label>}</>}
              draftPortLabel={draftPortLabel} effectiveDraftPort={effectiveDraftPort}
              projectId={project.id} projectSlug={project.slug} environmentId={selectedEnvId} bindingId={bindingId} branch={branch}
              root={root}
              disabled={busy}
              onRoot={(value) => { setRoot(value); setFailure(undefined); setConfirmedPortSelection(undefined); }}
              onRetry={retry}
            />
            <div className="border-t border-line pt-4">
              <p className="mb-2 text-xs text-ink-mute" id="github-draft-scope">{admission?.issue || changedMessage ? "No source or service will be saved from this selection." : "Saves this source and one web service. Nothing deploys."}</p>
              {blocked && <p id="github-draft-blocked" className="mb-2 text-xs text-ink-mute">{blocked}</p>}
              <FlowActions layout="end" secondary={<Button variant="quiet" disabled={busy} disabledReason={busy ? "Finishing the draft save." : undefined} onClick={onCancel}>Cancel</Button>}
                primary={<Button variant="primary" busy={busy} disabled={Boolean(blocked)} disabledReason={blocked} aria-describedby={blocked ? "github-draft-blocked github-draft-scope" : "github-draft-scope"} onClick={() => void proceed()}>{actionLabel}<ArrowRight aria-hidden="true" className="h-4 w-4" /></Button>} />
              <p className="sr-only" role="status" aria-live="polite" aria-atomic="true">{busy ? "Saving the draft…" : failure || (inspection.status === "ready" ? (resolved?.issue ?? admission?.issue ?? changedMessage ?? check?.title) : inspection.status === "error" ? "Build check unavailable" : inspection.status === "loading" ? "Inspecting source" : blocked ?? "")}</p>
              <div>{failure && <Callout className="mt-3" tone="err" actions={<Button size="sm" variant="quiet" onClick={retry}>Refresh source</Button>}>{failure}</Callout>}</div>
            </div>
          </section>
        </div>
      </div>
    </section>
  );
}

function BuildResult({
  projectId, projectSlug, environmentId, bindingId, branch,
  inspection,
  check,
  idleHint, portControl, draftPortLabel, effectiveDraftPort, stageable,
  root,
  disabled,
  onRoot,
  onRetry,
}: {
  projectId: string; projectSlug: string; environmentId?: string; bindingId: string; branch?: string;
  inspection: Loaded<GithubInspection>;
  check: BuildCheck | undefined;
  idleHint?: string; portControl?: ReactNode; draftPortLabel?: string; effectiveDraftPort?: number; stageable: boolean;
  root: string | undefined;
  disabled: boolean;
  onRoot: (root: string) => void;
  onRetry: () => void;
}) {
  if (inspection.status === "idle") return <p className="my-8 text-sm text-ink-mute">{idleHint ?? "Select a repository and branch to see what Zenith finds."}</p>;
  if (inspection.status === "loading")
    return (
      <p className="rounded-ctl bg-inset px-3 py-2.5 text-[13px] text-ink-mute">
        Inspecting this branch’s build files. Repository code is not run.
      </p>
    );
  if (inspection.status === "error")
    return (
      <Callout tone="err" title="Build check failed" actions={<Button size="sm" variant="quiet" onClick={onRetry}>Retry</Button>}>
        {inspection.message}
      </Callout>
    );
  if (!check) return null;
  const Icon = CHECK_ICON[check.tone];
  const result = inspection.data;
  // A source plan can advertise app roots beyond the build candidates (for example, services without a Dockerfile).
  const folders = new Map<string, string>();
  for (const c of result.candidates) folders.set(c.root, `${c.root || "Repository root"}${c.language ? ` · ${c.language}` : ""}`);
  if (result.plan?.multiApp) for (const app of result.plan.apps)
    if (!folders.has(app.root)) folders.set(app.root, app.root || "Repository root");
  return (
    <section aria-label="Build check" className="space-y-3 pb-2">
      <div className="flex items-center gap-2">
        <Icon aria-hidden="true" className={cx("h-4 w-4 shrink-0", CHECK_INK[check.tone])} strokeWidth={1.75} />
        <div className="min-w-0 text-[13px]"><span className="font-medium">{check.title}</span>
          {(check.tone !== "ok" || !result.plan || result.plan.needsAppChoice) && <p className="mt-0.5 text-ink-mute [overflow-wrap:anywhere]">{check.detail}</p>}
        </div>
      </div>
      {(folders.size > 1 || (result.plan?.needsAppChoice && folders.size > 0)) && (
        <Field label="App folder">
          <Select
            value={root ?? (!result.plan?.needsAppChoice && result.selected ? result.selected.root || "." : "")}
            placeholder="Choose an app folder"
            disabled={disabled}
            options={[...folders].map(([folder, label]) => ({ value: folder || ".", label }))}
            onChange={(event) => onRoot(event.target.value)}
          />
        </Field>
      )}
      <InfrastructureReview key={JSON.stringify([result.bindingId, result.commitSha, branch, check.candidate?.root])} buildDetail={check.detail} portControl={portControl} draftPortLabel={draftPortLabel} effectiveDraftPort={effectiveDraftPort} result={result} branch={branch} root={check.candidate?.root} onRetry={onRetry}
        stageable={stageable}
        serviceHref={result.importConfiguration?.state === "ready" && result.importConfiguration.serviceId ? buildProjectHref(projectSlug, "", {panel:"service",service:result.importConfiguration.serviceId,tab:"configuration"}, environmentId) : undefined}
        variablesHref={result.importConfiguration?.state === "ready" && result.importConfiguration.serviceId ? buildProjectHref(projectSlug, "", {panel:"service",service:result.importConfiguration.serviceId,tab:"variables"}, environmentId) : undefined}
        identity={result.viaBinding && result.bindingId === bindingId && branch && check.candidate ? githubImportIdentity(projectId, bindingId, branch, check.candidate.root) : undefined} />
      {inspection.data.truncated && (
        <p className="text-[12px] text-warn">The repository exceeded an analysis limit; some folders were not checked.</p>
      )}
    </section>
  );
}
