"use client";
/**
 * 33 step 2 — "Choose a repository": a connected repository, a branch
 * (`GET …/github/branches`), a build check (`GET …/github/inspect`), then
 * Continue attaches the source to the project (`POST …/github/project-source`,
 * as `p/[slug]/repository` does) and adds the service to the draft with
 * `system.addService` (source git: repo / ref / dockerfile). Nothing deploys.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertTriangle, ArrowRight, CheckCircle2, Info } from "lucide-react";
import { DetailCard } from "@/components/flow/detail-card";
import { FlowActions, FocusedFlow } from "@/components/flow/focused-flow";
import { useRunAction } from "@/components/screens/use-run-action";
import { useProjectData } from "@/components/shell/project-context";
import { confidenceLabel, datastoreLabel, serviceKindLabel, toolLabel } from "@/components/sources/analysis-labels";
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
import { draftImportServiceId, importConfiguration } from "@/lib/view/import-configuration";
import type { AnyManifest } from "@/lib/domain/types";
import { AccountIcon, AccountTrailing, LinkedMarks } from "./parts";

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
    <FocusedFlow
      ground="dots"
      back={{ href: back, label: "Back" }}
      illustration={<LinkedMarks />}
      title="Choose a repository"
      subtitle="Check build files on a branch and add a web service to your draft. Nothing deploys here."
      footer={
        <div className="space-y-4">
          <FlowActions
            secondary={
              <Button variant="quiet" size="lg" onClick={onCancel}>
                Cancel
              </Button>
            }
            primary={
              <Button variant="primary" size="lg" busy={busy} disabled={Boolean(blocked)} disabledReason={blocked} onClick={() => void proceed()}>
                Review draft
                <ArrowRight aria-hidden="true" className="h-4 w-4" />
              </Button>
            }
          />
          <div aria-live="polite" className="space-y-3">
            {failure && <Callout tone="err" actions={<Button size="sm" variant="quiet" onClick={retry}>Refresh source</Button>}>{failure}</Callout>}
            <p className="text-center text-[13px] text-ink-mute">
              This is a static build check. Optional Gimbal analysis is a separate review; it does not deploy or configure credentials.
            </p>
          </div>
        </div>
      }
    >
      <div className="space-y-4">
        {model.revokedNote && <Callout tone="warn">{model.revokedNote}</Callout>}
        {source.status === "error" && (
          <Callout tone="err" title="This project's source couldn't be read" actions={<Button size="sm" variant="quiet" onClick={retry}>Retry</Button>}>
            {source.message}
          </Callout>
        )}
        <DetailCard
          icon={<AccountIcon />}
          title={model.account!.name}
          subtitle={model.account!.typeLabel}
          trailing={<AccountTrailing account={model.account!} />}
          footer={
            <Link href={addRepositoryHref} className="inline-flex items-center gap-1.5 text-[14px] font-semibold text-signal-text hover:underline">
              Connect another repository
              <ArrowRight aria-hidden="true" className="h-3.5 w-3.5" />
            </Link>
          }
        >
          <div className="space-y-4">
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
            <Field label="Branch" help="Select the branch to inspect. Importing does not enable deployment on push.">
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
            <BuildResult
              inspection={inspection}
              check={check}
              projectId={project.id} bindingId={bindingId} branch={branch} manifest={project.workingManifest}
              root={root}
              disabled={busy}
              onRoot={(value) => { setRoot(value); setFailure(undefined); setConfirmedPortSelection(undefined); }}
              onRetry={retry}
            />
            {suggestedPort !== undefined && (
              <label className="flex items-start gap-2 rounded-ctl border border-line p-3 text-[13px] text-ink">
                <input type="checkbox" className="mt-0.5" checked={useSuggestedPort} disabled={busy}
                  onChange={event => setConfirmedPortSelection(event.target.checked ? portSelection : undefined)} />
                <span>Use detected port {suggestedPort} in the draft. Select this only if the app listens on that port.</span>
              </label>
            )}
            {current && (
              <p className="text-[13px] text-ink-mute [overflow-wrap:anywhere]">
                Attached now: {current.repository} ({current.ref}).{" "}
                {repository && branch && check?.candidate && targetAttached(current, { projectId: project.id, bindingId, ref: branch, root: check.candidate.root, contextDir: "" })
                  ? "Continue resumes this import." : "Continuing with a different selection replaces the attached source."}
              </p>
            )}
          </div>
        </DetailCard>
      </div>
    </FocusedFlow>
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
  if (inspection.status === "idle") return null;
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
    <section aria-label="Build check" className="space-y-3 rounded-ctl bg-inset px-3 py-3">
      <div className="flex items-start gap-2.5">
        <Icon aria-hidden="true" className={cx("mt-0.5 h-4 w-4 shrink-0", CHECK_INK[check.tone])} strokeWidth={1.75} />
        <div className="min-w-0">
          <p className="text-[14px] font-semibold text-ink">{check.title}</p>
          <p className="mt-0.5 text-[13px] text-ink-mute [overflow-wrap:anywhere]">{check.detail}</p>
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
      <InfrastructureReview result={result} branch={branch} root={check.candidate?.root} manifest={manifest}
        identity={result.viaBinding && result.bindingId === bindingId && branch && check.candidate ? githubImportIdentity(projectId, bindingId, branch, check.candidate.root) : undefined} />
      {inspection.data.truncated && (
        <p className="text-[12px] text-warn">The repository exceeded an analysis limit; some folders were not checked.</p>
      )}
    </section>
  );
}

/** A static, commit-scoped read. Opening the details does not start an AI run or apply the plan. */
function InfrastructureReview({ result, branch, root, identity, manifest }: {
  result: GithubInspection; branch?: string; root?: string; identity?: string; manifest?: AnyManifest;
}) {
  const [draft, setDraft] = useState<{ identity: string; id: string }>();
  useEffect(() => {
    if (!identity) return;
    let current = true;
    draftImportServiceId(identity).then(id => { if (current) setDraft({ identity, id }); }).catch(() => { /* status remains Not checked */ });
    return () => { current = false; };
  }, [identity]);
  const plan = result.plan;
  if (!plan) return <p className="text-[13px] text-ink-mute">No infrastructure recommendation was returned for this commit. Only the build files were checked.</p>;
  if (plan.needsAppChoice) return null; // The folder picker explains the next step, not a guessed system.
  const unique = (values: string[]) => [...new Set(values)].join(", ");
  const services = unique(plan.services.map(s => serviceKindLabel(s.kind)));
  const variables = importConfiguration(plan.envVars, root, identity ? manifest : undefined, identity && draft?.identity === identity ? draft.id : undefined);
  const missing = variables.filter(v => v.status === "Not in service draft");
  const unknowns = new Set([...plan.unknowns, ...result.unknowns]);
  const count = (n: number, label: string) => `${n} ${label}${n === 1 ? "" : "s"}`;
  const stores = unique(plan.datastores.map(d => `${datastoreLabel(d.kind)}${d.supportedInV1 ? "" : " (keep external)"}`));
  return <section aria-label="Infrastructure recommendation" className="space-y-2 border-t border-line pt-3 text-[13px]">
    <h3 className="font-semibold text-ink">Infrastructure recommendation</h3>
    <p className="break-words text-ink-mute"><strong className="text-ink">{result.owner}/{result.repo}</strong>{branch && <> · {branch}</>} · {plan.root === undefined ? "Repository-wide" : plan.root === "" ? "Root app" : `App folder: ${plan.root}`} · commit <code>{result.commitSha.slice(0, 12)}</code></p>
    <dl className="grid gap-x-3 gap-y-1 sm:grid-cols-[max-content_1fr]">
      <dt className="text-ink-mute">Runtime signals</dt><dd className="text-ink">{services || "None identified. Confirm how the app runs."}</dd>
      <dt className="text-ink-mute">Data dependencies</dt><dd className="text-ink">{stores || "None identified. Confirm whether the app stores data."}</dd>
    </dl>
    <div className="rounded-ctl border border-line bg-bg2 p-3">
      <h4 className="font-medium text-ink">Before you deploy</h4>
      {missing.length > 0 ? <p className="mt-1 break-words text-ink">{count(missing.length, "detected variable")} not in this service draft: <code>{missing.map(v => v.name).join(", ")}</code>.</p>
        : <p className="mt-1 text-ink-mute">{variables.length ? "Review the draft status of each detected variable below." : "No variable names were detected. This does not prove the app needs none."}</p>}
      <ul className="mt-1 list-disc space-y-1 pl-5 text-ink-mute">
        {plan.services.some(s => s.kind === "web" && !s.healthPath) && <li>Choose a health endpoint so Zenith can tell when the app is serving.</li>}
        {plan.services.some(s => s.kind === "web" && !s.port) && <li>Confirm the web service’s listening port.</li>}
        {plan.datastores.length > 0 && <li>Choose where the data dependencies run and stage their connection details.</li>}
        {(unknowns.size > 0 || plan.risks.length > 0) && <li>Static inspection left {count(unknowns.size, "unknown")} and {count(plan.risks.length, "risk flag")}. Check the repository’s runtime requirements.</li>}
      </ul>
    </div>
    <p className="text-ink-mute">Review draft adds one web service to the working copy. No database is provisioned and nothing deploys. A new web service defaults to port 3000 unless you confirm the detected port. Only an explicit Deploy from the reviewed plan can start a deployment.</p>
    <details key={`${result.commitSha}:${plan.root ?? ""}`}>
      <summary className="cursor-pointer font-medium text-signal-text">Review services, configuration and open decisions</summary>
      <div className="mt-3 space-y-3">
        {plan.services.length > 0 && <section><h4 className="font-medium">Detected services</h4>
          <ul className="list-disc pl-5">{plan.services.map(s =>
            <li key={`${s.root}:${s.name}`}>{s.name} · {serviceKindLabel(s.kind)} · {confidenceLabel(s.confidence)}
              {s.kind === "web" && ` · ${s.port ? `port ${s.port}` : "port not determined"} · health check ${s.healthPath ? "detected; verify in draft" : "not determined"}`}</li>
          )}</ul></section>}
        <section><h4 className="font-medium">Configuration to supply</h4>
          {variables.length ? <ul className="list-disc pl-5">{variables.map(v =>
            <li key={v.name}><code>{v.name}</code>{v.classification === "secret" ? " · secret" : " · configuration"} · {v.status}</li>
          )}</ul> : <p>No variable names detected. Confirm the app configuration before deployment.</p>}
          <p>These are names read from source, not a list of proven requirements. Draft status does not check live values, secret availability or environment overrides.</p>
          {plan.migrations.length > 0 && <p>Migration tools detected: {unique(plan.migrations.map(m => toolLabel(m.tool)))}. Review migrations separately; none run during import.</p>}
        </section>
        <section><h4 className="font-medium">Open decisions</h4>
          <p>{count(plan.risks.length, "risk flag")} · {count(new Set([...plan.unknowns, ...result.unknowns]).size, "unknown")} · {plan.proposal ? count(plan.proposal.unresolved.length, "proposed-plan decision") : "no proposed manifest"}.</p>
          <p>Check dependencies and configuration against the app. Static inspection cannot verify credentials, AWS capacity, or deployment health.</p>
        </section>
      </div>
    </details>
  </section>;
}
