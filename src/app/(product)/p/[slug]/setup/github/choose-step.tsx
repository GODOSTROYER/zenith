"use client";
/**
 * 33 step 2 — "Choose a repository": a connected repository, a branch
 * (`GET …/github/branches`), a build check (`GET …/github/inspect`), then
 * Continue attaches the source to the project (`POST …/github/project-source`,
 * as `p/[slug]/repository` does) and adds the service to the draft with
 * `system.addService` (source git: repo / ref / dockerfile). Nothing deploys.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertTriangle, ArrowRight, CheckCircle2, Info } from "lucide-react";
import { DetailCard } from "@/components/flow/detail-card";
import { FlowActions, FocusedFlow } from "@/components/flow/focused-flow";
import { useRunAction } from "@/components/screens/use-run-action";
import { useProjectData } from "@/components/shell/project-context";
import { sourceError } from "@/components/sources/repository-picker";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Field } from "@/components/ui/field";
import { Select } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { cx } from "@/lib/format";
import { github } from "@/lib/stubs/github";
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
import { AccountIcon, AccountTrailing, LinkedMarks } from "./parts";

type Loaded<T> = { status: "idle" } | { status: "loading" } | { status: "error"; message: string } | { status: "ready"; data: T };

/** "main", else "master", else the first branch GitHub lists. */
function defaultBranch(branches: GithubBranch[]): string | undefined {
  return (branches.find((b) => b.name === "main") ?? branches.find((b) => b.name === "master") ?? branches[0])?.name;
}

const CHECK_ICON = { ok: CheckCircle2, warn: AlertTriangle, info: Info } as const;
const CHECK_INK = { ok: "text-ok", warn: "text-warn", info: "text-info" } as const;

export function ChooseStep({
  model,
  back,
  onCancel,
  addRepositoryHref,
  reviewHref,
}: {
  model: SetupGithubModel;
  back: string;
  onCancel: () => void;
  addRepositoryHref: string;
  reviewHref: string;
}) {
  const { project } = useProjectData();
  const router = useRouter();
  const workspaceId = project.workspaceId;
  const { run } = useRunAction();

  const firstConnected = model.repositories.find((r) => !r.disabled)?.bindingId ?? "";
  const [bindingId, setBindingId] = useState(firstConnected);
  const [branch, setBranch] = useState<string>();
  const [branches, setBranches] = useState<Loaded<GithubBranch[]>>({ status: "idle" });
  const [inspection, setInspection] = useState<Loaded<GithubInspection>>({ status: "idle" });
  const [root, setRoot] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const [source, setSource] = useState<Loaded<{ source: ProjectSourceView | null; version: number }>>({ status: "loading" });
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string>();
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

  // Branches of the chosen repository.
  useEffect(() => {
    setBranch(undefined);
    setInspection({ status: "idle" });
    setRoot(undefined);
    if (!bindingId) {
      setBranches({ status: "idle" });
      return;
    }
    const controller = new AbortController();
    setBranches({ status: "loading" });
    readBranches(workspaceId, bindingId, controller.signal)
      .then((out) => {
        if (controller.signal.aborted) return;
        setBranches({ status: "ready", data: out.branches });
        setBranch(defaultBranch(out.branches));
      })
      .catch((error: unknown) => !controller.signal.aborted && setBranches({ status: "error", message: sourceError(error) }));
    return () => controller.abort();
  }, [workspaceId, bindingId, attempt]);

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
  const blocked =
    continueBlockedReason({ bindingId: repository && !repository.disabled ? bindingId : undefined, branch, check, checking: inspection.status === "loading" }) ??
    (source.status === "loading" ? "Reading this project's source…" : source.status === "error" ? "Retry reading this project's source first." : undefined);

  const branchOptions = useMemo(
    () => (branches.status === "ready" ? branches.data.map((b) => ({ value: b.name, label: b.protected ? `${b.name} · protected` : b.name })) : []),
    [branches]
  );

  const proceed = async () => {
    if (blocked || inFlight.current || source.status !== "ready" || !check?.candidate || !branch || !repository) return;
    inFlight.current = true;
    setBusy(true);
    setFailure(undefined);
    const [owner, repo] = repository.fullName.split("/");
    const candidate = check.candidate;
    try {
      await attachProjectSource(workspaceId, {
        projectId: project.id,
        bindingId,
        expectedVersion: source.data.version,
        ref: branch,
        root: candidate.root,
        contextDir: "",
      });
    } catch (error) {
      setFailure(sourceError(error));
      inFlight.current = false;
      setBusy(false);
      return;
    }
    const result = await run(
      "system.addService",
      {
        input: {
          projectId: project.id,
          name: serviceNameFor(repo, candidate.root),
          kind: "web",
          repo: `https://github.com/${owner}/${repo}`,
          ref: branch,
          ...(candidate.dockerfile ? { dockerfile: candidate.dockerfile } : {}),
        },
        scope: { projectId: project.id },
      },
      { silent: true }
    );
    inFlight.current = false;
    setBusy(false);
    if (result) router.push(reviewHref);
    else setFailure("The repository is attached, but the service wasn't added to the draft. Try Continue again.");
  };

  const current = source.status === "ready" ? source.data.source : null;
  const retry = () => setAttempt((n) => n + 1);

  return (
    <FocusedFlow
      ground="dots"
      back={{ href: back, label: "Back" }}
      illustration={<LinkedMarks />}
      title="Choose a repository"
      subtitle="Choose a repository and branch, then check how Zenith will build it."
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
                Continue
                <ArrowRight aria-hidden="true" className="h-4 w-4" />
              </Button>
            }
          />
          <div aria-live="polite" className="space-y-3">
            {failure && <Callout tone="err">{failure}</Callout>}
            <p className="text-center text-[13px] text-ink-mute">
              Continue adds the service to your draft. Nothing is deployed until you review it.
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
          trailing={<AccountTrailing account={model.account!} stubId={github.installation.info.id} />}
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
                onChange={(event) => setBindingId(event.target.value)}
              />
            </Field>
            <Field label="Branch" help="Zenith deploys this branch and is notified when you push to it.">
              {branches.status === "loading" ? (
                <Skeleton height={40} />
              ) : (
                <Select
                  value={branch ?? ""}
                  placeholder={branches.status === "ready" && branchOptions.length === 0 ? "No branches" : "Choose a branch"}
                  disabled={busy || branches.status !== "ready" || branchOptions.length === 0}
                  options={branchOptions}
                  onChange={(event) => {
                    setRoot(undefined);
                    setBranch(event.target.value);
                  }}
                />
              )}
            </Field>
            {branches.status === "error" && (
              <Callout tone="err" actions={<Button size="sm" variant="quiet" onClick={retry}>Retry</Button>}>
                {branches.message}
              </Callout>
            )}
            <BuildResult
              inspection={inspection}
              check={check}
              root={root}
              disabled={busy}
              onRoot={setRoot}
              onRetry={retry}
            />
            {current && (
              <p className="text-[13px] text-ink-mute [overflow-wrap:anywhere]">
                This project uses {current.repository} ({current.ref}) now. Continue replaces it.
              </p>
            )}
          </div>
        </DetailCard>
      </div>
    </FocusedFlow>
  );
}

function BuildResult({
  inspection,
  check,
  root,
  disabled,
  onRoot,
  onRetry,
}: {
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
        Checking how Zenith will build this branch. Repository code is not run.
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
  const candidates = inspection.data.candidates;
  return (
    <section aria-label="Build check" className="space-y-3 rounded-ctl bg-inset px-3 py-3">
      <div className="flex items-start gap-2.5">
        <Icon aria-hidden="true" className={cx("mt-0.5 h-4 w-4 shrink-0", CHECK_INK[check.tone])} strokeWidth={1.75} />
        <div className="min-w-0">
          <p className="text-[14px] font-semibold text-ink">{check.title}</p>
          <p className="mt-0.5 text-[13px] text-ink-mute [overflow-wrap:anywhere]">{check.detail}</p>
        </div>
      </div>
      {candidates.length > 1 && (
        <Field label="App folder">
          <Select
            value={root ?? (inspection.data.selected ? inspection.data.selected.root || "." : "")}
            placeholder="Choose an app folder"
            disabled={disabled}
            options={candidates.map((c) => ({
              // "." stands for the repository root: an empty value is the placeholder
              value: c.root || ".",
              label: `${c.root || "Repository root"}${c.language ? ` · ${c.language}` : ""}`,
            }))}
            onChange={(event) => onRoot(event.target.value)}
          />
        </Field>
      )}
      {inspection.data.truncated && (
        <p className="text-[12px] text-warn">The repository exceeded an analysis limit; some folders were not checked.</p>
      )}
    </section>
  );
}
