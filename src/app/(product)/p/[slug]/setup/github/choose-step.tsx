"use client";
/**
 * 33 step 2 — "Choose a repository": a connected repository, a branch
 * (`GET …/github/branches`), a build check (`GET …/github/inspect`), then
 * Review draft attaches the source to the project (`POST …/github/project-source`,
 * as `p/[slug]/repository` does) and adds the service to the draft with
 * `system.addService` (source git: repo / ref / dockerfile). Nothing deploys.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertTriangle, ArrowRight, CheckCircle2, Info } from "lucide-react";
import { BackLink } from "@/components/flow/back-link";
import { FlowActions } from "@/components/flow/focused-flow";
import { useRunAction } from "@/components/screens/use-run-action";
import { useProjectData } from "@/components/shell/project-context";
import { InfrastructureReview } from "./infrastructure-review";
import { sourceError } from "@/components/sources/repository-picker";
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
  serviceNameFor,
  type BuildCheck,
  type SetupGithubModel,
} from "@/lib/view/setup-github";
import { ensureImportSource, ImportReviewError, targetAttached } from "@/lib/view/github-import";
import { githubImportIdentity } from "@/lib/sources/github/import-identity";
import type { AnyManifest } from "@/lib/domain/types";
import { AccountIcon } from "./parts";

type Loaded<T> = { status: "idle" } | { status: "loading" } | { status: "error"; message: string } | { status: "ready"; data: T };

const CHECK_ICON = { ok: CheckCircle2, warn: AlertTriangle, info: Info } as const;
const CHECK_INK = { ok: "text-ok", warn: "text-warn", info: "text-info" } as const;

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
  const { project } = useProjectData();
  const router = useRouter();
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
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string>();
  const [confirmedPortSelection, setConfirmedPortSelection] = useState<string>();
  const inFlight = useRef(false);

  const repository = model.repositories.find((r) => r.bindingId === bindingId);

  // The project's current source and its version (the attach is compare-and-set on it).
  useEffect(() => {
    const controller = new AbortController();
    setSource({ status: "loading" });
    readProjectSource(workspaceId, project.id, controller.signal)
      .then((data) => !controller.signal.aborted && setSource({ status: "ready", data }))
      .catch((error: unknown) => !controller.signal.aborted && setSource({ status: "error", message: sourceError(error) }));
    return () => controller.abort();
  }, [workspaceId, project.id, attempt]);

  const current = source.status === "ready" ? source.data.source : null;
  const preferredRef = !selectionTouched.current && current && !current.revoked && current.bindingId === bindingId ? current.ref : undefined;
  const preferredRoot = preferredRef && current?.root ? current.root : undefined;
  useEffect(() => {
    if (!selectionTouched.current && current && !current.revoked && model.repositories.some(r => r.bindingId === current.bindingId && !r.disabled)) setBindingId(current.bindingId);
  }, [current, model.repositories]);

  // Branches of the chosen repository. Trust the provider or the attached
  // source, never a name heuristic; show a default even when it is on page 2.
  useEffect(() => {
    setBranch(undefined);
    setInspection({ status: "idle" });
    setRoot(preferredRoot);
    setProviderDefault(undefined); setNextBranches(null); setBranchPageError(undefined);
    setLoadingBranches(false); paging.current = false;
    if (!bindingId) {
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
  }, [workspaceId, bindingId, attempt, preferredRef, preferredRoot]);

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
    } catch (err) { if (!signal.aborted) setBranchPageError(sourceError(err)); }
    finally { if (!signal.aborted) { paging.current = false; setLoadingBranches(false); } }
  };

  // The build check: inspect the branch (and, once chosen, one app folder at the same commit).
  const pinnedCommit = inspection.status === "ready" ? inspection.data.commitSha : undefined;
  const pinned = useRef<string | undefined>(undefined);
  pinned.current = pinnedCommit;
  useEffect(() => {
    if (!repository || repository.disabled || !branch) return;
    const controller = new AbortController();
    setInspection({ status: "loading" });
    inspectRepository(
      workspaceId,
      { repository: repository.fullName, ref: branch, root: root ?? "", ...(root !== undefined && pinned.current ? { commit: pinned.current } : {}) },
      controller.signal
    )
      .then((data) => !controller.signal.aborted && setInspection({ status: "ready", data }))
      .catch((error: unknown) => !controller.signal.aborted && setInspection({ status: "error", message: sourceError(error) }));
    return () => controller.abort();
    // `repository` is derived from bindingId; re-running on its identity would refetch each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspaceId, bindingId, branch, root, attempt]);

  const check: BuildCheck | undefined = inspection.status === "ready" ? buildCheck(inspection.data) : undefined;
  // Apply a static hint only after explicit confirmation for this exact source.
  const plan = inspection.status === "ready" ? inspection.data.plan : undefined;
  const candidateRoot = check?.candidate?.root;
  const web = plan?.services.filter(service => service.kind === "web" && service.root === candidateRoot);
  const observedPort = check?.candidate?.dockerfile && web?.length === 1 && plan && !plan.needsAppChoice
    && inspection.status === "ready" && !inspection.data.truncated ? web[0].port : undefined;
  const suggestedPort = typeof observedPort === "number" && Number.isInteger(observedPort) && observedPort > 0 && observedPort <= 65535 ? observedPort : undefined;
  const portSelection = suggestedPort !== undefined && inspection.status === "ready"
    ? JSON.stringify([workspaceId, project.id, bindingId, branch, root, candidateRoot, attempt, inspection.data.bindingVersion, inspection.data.commitSha, suggestedPort])
    : undefined;
  const useSuggestedPort = portSelection !== undefined && portSelection === confirmedPortSelection;
  const blocked =
    continueBlockedReason({ bindingId: repository && !repository.disabled ? bindingId : undefined, branch, check, checking: inspection.status === "loading" }) ??
    (source.status === "loading" ? "Reading this project's source…" : source.status === "error" ? "Retry reading this project's source first." : undefined);

  const branchOptions = useMemo(() => {
    if (branches.status !== "ready") return [];
    const options = new Map(branches.data.map(b => [b.name, b.protected ? `${b.name} · protected` : b.name]));
    if (providerDefault) options.set(providerDefault, `${options.get(providerDefault) ?? providerDefault} · default`);
    if (branch && !options.has(branch)) options.set(branch, `${branch} · attached`);
    return [...options].map(([value,label]) => ({ value, label }));
  }, [branches, providerDefault, branch]);

  const proceed = async () => {
    if (blocked || inFlight.current || source.status !== "ready" || inspection.status !== "ready" || !check?.candidate || !branch || !repository) return;
    inFlight.current = true; setBusy(true); setFailure(undefined);
    const candidate = check.candidate;
    let attached = false;
    try {
      let checked = inspection.data;
      if (candidate.dockerfile && !checked.buildSource && candidate.root) {
        const before = checked;
        checked = await inspectRepository(workspaceId, { repository: repository.fullName, ref: branch, commit: before.commitSha, root: candidate.root });
        if (checked.commitSha !== before.commitSha || checked.bindingVersion !== before.bindingVersion)
          throw new ImportReviewError("The inspected revision or repository grant changed. Refresh and review before continuing.");
      }
      if (!checked.viaBinding || checked.bindingId !== bindingId || `${checked.owner}/${checked.repo}`.toLowerCase() !== repository.fullName.toLowerCase())
        throw new ImportReviewError("The repository connection changed during inspection. Refresh and review the source again.");
      const proof = checked.buildSource;
      if (candidate.dockerfile && (!proof || proof.repo.toLowerCase() !== repository.fullName.toLowerCase() || proof.ref !== checked.commitSha || proof.dockerfile !== candidate.dockerfile))
        throw new ImportReviewError("The selected Dockerfile has no matching inspected commit. Refresh the build check before continuing.");
      const target = { projectId: project.id, bindingId, ref: branch, root: candidate.root, contextDir: proof?.contextDir ?? "" };
      const saved = await ensureImportSource(target, source.data.version,
        () => readProjectSource(workspaceId, project.id), expectedVersion => attachProjectSource(workspaceId, { ...target, expectedVersion }));
      attached = true; setSource({ status: "ready", data: saved });
      const result = await run("system.addService", {
        input: {
          projectId: project.id, name: serviceNameFor(checked.repo, candidate.root), kind: "web",
          repo: `https://github.com/${repository.fullName}`, ref: proof?.ref ?? branch,
          ...(candidate.dockerfile ? { dockerfile: candidate.dockerfile } : {}),
          ...(useSuggestedPort && suggestedPort !== undefined ? { port: suggestedPort } : {}),
          githubImport: { bindingId, branch, root: candidate.root, ...(proof ? { proof: { contextDir: proof.contextDir, contextDigest: proof.contextDigest } } : {}) },
        },
        scope: { projectId: project.id },
      }, { silent: true });
      if (result) router.push(reviewHref);
      else setFailure("The source is attached. Review the service error, then continue again. A retry will not create another copy.");
    } catch (error) {
      setFailure(`${attached ? "The source is attached. " : ""}${error instanceof ImportReviewError ? error.message : sourceError(error)}`);
    } finally { inFlight.current = false; setBusy(false); }
  };

  const retry = () => setAttempt((n) => n + 1);

  return (
    <section aria-labelledby="github-choose-title" className="min-h-full bg-canvas px-5 pb-12 pt-5 text-ink sm:px-10">
      <div className="mx-auto w-full max-w-[1020px]">
        <BackLink href={back} label="Back" />
        <header className="mb-6 mt-7 sm:mt-8">
          <p className="mb-2 text-xs font-medium text-ink-mute">Project setup / GitHub</p>
          <h1 id="github-choose-title" className="text-[32px] font-semibold leading-tight tracking-[-0.04em] sm:text-[40px]">Choose a repository</h1>
          <p className="mt-2 text-[15px] text-ink-mute">See what your code needs. Nothing deploys on import or push.</p>
        </header>
        <div className="grid items-start gap-6 lg:grid-cols-[minmax(240px,.76fr)_minmax(0,1.55fr)] lg:gap-8">
          <section aria-label="GitHub source" className="min-w-0">
            <div className="flex items-center gap-3 border-b border-line pb-4">
              <AccountIcon />
              <div className="min-w-0">
                <h2 className="break-words text-[16px] font-semibold">{model.account!.name}</h2>
                <p className="text-xs text-ink-mute">{model.account!.typeLabel} · {model.account!.countLabel}</p>
              </div>
            </div>
            <div className="space-y-4 pt-4">
            {model.revokedNote && <Callout compact tone="warn">{model.revokedNote}</Callout>}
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
            {nextBranches && <Button size="sm" variant="quiet" busy={loadingBranches} disabled={busy} onClick={() => void loadBranchPage()}>Load more branches</Button>}
            {branchPageError && <Callout tone="warn">{branchPageError}</Callout>}
            {branches.status === "error" && (
              <Callout tone="err" actions={<Button size="sm" variant="quiet" onClick={retry}>Retry</Button>}>
                {branches.message}
              </Callout>
            )}
            {current && (
              <p className="text-[13px] text-ink-mute [overflow-wrap:anywhere]">
                Attached now: {current.repository} ({current.ref}).{" "}
                {repository && branch && check?.candidate && targetAttached(current, { projectId: project.id, bindingId, ref: branch, root: check.candidate.root, contextDir: "" })
                  ? "Review draft resumes this import." : "Reviewing a different selection replaces the attached source."}
              </p>
            )}
              <Link href={addRepositoryHref} className="inline-flex min-h-9 items-center gap-1 text-[13px] font-medium text-ink-mute underline-offset-4 hover:text-ink hover:underline">
                Connect another repository <ArrowRight aria-hidden="true" className="h-3.5 w-3.5" />
              </Link>
            {suggestedPort !== undefined && (
              <label className="flex items-start gap-2.5 border-t border-line py-3 text-[13px] text-ink">
                <input type="checkbox" className="mt-0.5" checked={useSuggestedPort} disabled={busy}
                  onChange={event => setConfirmedPortSelection(event.target.checked ? portSelection : undefined)} />
                <span>Use detected port <b className="font-medium">{suggestedPort}</b><span className="block text-xs text-ink-mute">Otherwise the draft uses port 3000.</span></span>
              </label>
            )}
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
              projectId={project.id} bindingId={bindingId} branch={branch} manifest={project.workingManifest}
              root={root}
              disabled={busy}
              onRoot={(value) => { setRoot(value); setFailure(undefined); setConfirmedPortSelection(undefined); }}
              onRetry={retry}
            />
            <div className="border-t border-line pt-4">
              <FlowActions layout="end" secondary={<Button variant="quiet" onClick={onCancel}>Cancel</Button>}
                primary={<Button variant="primary" busy={busy} disabled={Boolean(blocked)} disabledReason={blocked} onClick={() => void proceed()}>Review draft<ArrowRight aria-hidden="true" className="h-4 w-4" /></Button>} />
              <div aria-live="polite">{failure && <Callout className="mt-3" tone="err" actions={<Button size="sm" variant="quiet" onClick={retry}>Refresh source</Button>}>{failure}</Callout>}</div>
            </div>
          </section>
        </div>
      </div>
    </section>
  );
}

function BuildResult({
  projectId, bindingId, branch, manifest,
  inspection,
  check,
  root,
  disabled,
  onRoot,
  onRetry,
}: {
  projectId: string; bindingId: string; branch?: string; manifest?: AnyManifest;
  inspection: Loaded<GithubInspection>;
  check: BuildCheck | undefined;
  root: string | undefined;
  disabled: boolean;
  onRoot: (root: string) => void;
  onRetry: () => void;
}) {
  if (inspection.status === "idle") return <p className="my-8 text-sm text-ink-mute">Select a repository and branch to see what Zenith finds.</p>;
  if (inspection.status === "loading")
    return (
      <p role="status" className="rounded-ctl bg-inset px-3 py-2.5 text-[13px] text-ink-mute">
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
      <InfrastructureReview key={JSON.stringify([result.bindingId, result.commitSha, branch, check.candidate?.root])} buildDetail={check.detail} result={result} branch={branch} root={check.candidate?.root} manifest={manifest}
        identity={result.viaBinding && result.bindingId === bindingId && branch && check.candidate ? githubImportIdentity(projectId, bindingId, branch, check.candidate.root) : undefined} />
      {inspection.data.truncated && (
        <p className="text-[12px] text-warn">The repository exceeded an analysis limit; some folders were not checked.</p>
      )}
    </section>
  );
}
