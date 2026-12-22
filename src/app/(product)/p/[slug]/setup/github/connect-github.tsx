"use client";
/**
 * 33 Connect GitHub. Step 1 is the consent page as drawn; step 2 ("Choose a
 * repository") picks a connected repository, a branch and the build, then
 * attaches the source to the project and adds the service to the draft.
 * `?step=authorize|choose` is the step; `?returnTo=` (same project only)
 * overrides where Back and Cancel go.
 */
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { DetailCard } from "@/components/flow/detail-card";
import { FlowActions, FocusedFlow } from "@/components/flow/focused-flow";
import { useProjectData } from "@/components/shell/project-context";
import { useShell } from "@/components/shell/shell-context";
import { useFocusedGithubHref, useFocusedGithubScope } from "@/components/shell/github-import-scope";
import type { GithubImportScope } from "@/lib/view/github-import-scope";
import { useProjectHref } from "@/components/shell/use-project-href";
import { sourceError } from "@/components/sources/repository-picker";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Skeleton } from "@/components/ui/skeleton";
import { beginGithubInstall, isGithubUrl, useGithubBindings } from "@/lib/client/setup-github";
import {
  NOT_CONFIGURED_TITLE,
  SHIELD_NOTE,
  isWorkspaceAdmin,
  parseSetupGithubStep,
  safeReturnTo,
  setupGithubModel,
  type SetupGithubModel,
  type SetupGithubStep,
} from "@/lib/view/setup-github";
import { ChooseStep } from "./choose-step";
import { AccountIcon, AccountTrailing, LinkedMarks, PermissionRows, ShieldNote } from "./parts";

import { rememberGithubProject, forgetGithubProject } from "@/lib/view/github-import";

const SETUP_DOC = "docs/platform/operations/GITHUB-APP-SETUP.md";

export function ConnectGithub() {
  const focused = useFocusedGithubScope();
  return focused ? <FocusedConnectGithub scope={focused}/> : <DashboardConnectGithub/>;
}
function FocusedConnectGithub({ scope }: { scope: GithubImportScope & {selectedEnvId: string} }) {
  const href = useFocusedGithubHref(scope.project.slug, scope.selectedEnvId);
  return <GithubImportFlow {...scope} shellReady href={href}/>;
}
// Retain a composition entry point for callers already inside a project shell.
function DashboardConnectGithub() {
  const { project, selectedEnvId } = useProjectData();
  const { boot } = useShell();
  const href = useProjectHref();
  return <GithubImportFlow project={project} selectedEnvId={selectedEnvId} role={boot?.role ?? null}
    authConfigured={boot?.auth.configured ?? true} shellReady={Boolean(boot)} href={href}/>;
}
function GithubImportFlow({ project, selectedEnvId, role, authConfigured, shellReady, href }:
  Pick<GithubImportScope, "project" | "role" | "authConfigured"> & { selectedEnvId: string; shellReady: boolean; href: ReturnType<typeof useProjectHref> }) {
  const search = useSearchParams();
  const router = useRouter();
  const workspaceId = project.workspaceId;
  const isAdmin = shellReady && isWorkspaceAdmin(role, authConfigured);

  const { read, retry, more, loadMore, loadingMore, pageError } = useGithubBindings(workspaceId, isAdmin, sourceError);
  const requestedStep = parseSetupGithubStep(search.get("step"));
  const model = setupGithubModel({
    role,
    authConfigured,
    binding: shellReady ? read : { status: "loading" },
    requestedStep,
  });
  const returnTo = safeReturnTo(search.get("returnTo"), project.slug);
  const back = returnTo ?? href("setup");
  const stepHref = useCallback(
    (step: SetupGithubStep) => href("setup/github", { step, returnTo }),
    [href, returnTo]
  );
  const leave = useCallback(() => router.push(back), [router, back]);

  // The workspace Source page is the mandatory consent handoff. Clear its
  // same-tab breadcrumb only after we've returned to this project.
  useEffect(() => {
    if (requestedStep === "choose") try { forgetGithubProject(window.sessionStorage, workspaceId); } catch { /* storage blocked */ }
  }, [requestedStep, workspaceId]);
  const pagination = more ? <div className="space-y-2">
    <Button size="sm" variant="quiet" busy={loadingMore} onClick={() => void loadMore()}>Load more repositories</Button>
    {pageError && <Callout tone="warn">{pageError}</Callout>}
  </div> : undefined;
  const ready = shellReady && model.state !== "loading";

  if (model.step === "choose" && model.account) {
    return (
      <ChooseStep
        model={model}
        pagination={pagination}
        back={back}
        onCancel={leave}
        addRepositoryHref={stepHref("authorize")}
        reviewHref={href("setup/review")}
      />
    );
  }
  return (
    <ConsentStep
      model={model}
      projectId={project.id}
      environmentId={selectedEnvId}
      pagination={pagination}
      ready={ready}
      back={back}
      onCancel={leave}
      onRetry={retry}
      chooseHref={model.canChoose ? stepHref("choose") : undefined}
      workspaceId={workspaceId}
    />
  );
}

function ConsentStep({
  model,
  ready,
  back,
  onCancel,
  onRetry,
  chooseHref,
  workspaceId,
  projectId,
  environmentId,
  pagination,
}: {
  model: SetupGithubModel;
  ready: boolean;
  back: string;
  onCancel: () => void;
  onRetry: () => void;
  chooseHref?: string;
  workspaceId: string;
  projectId: string;
  environmentId?: string;
  pagination?: ReactNode;
}) {
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string>();

  const authorize = async () => {
    if (!model.authorize.enabled || busy) return;
    setBusy(true);
    setFailure(undefined);
    try {
      const out = await beginGithubInstall(workspaceId);
      if (!isGithubUrl(out.installUrl)) throw new Error("unexpected install URL");
      try { rememberGithubProject(window.sessionStorage, workspaceId, projectId, Date.now(), environmentId); } catch { /* manual return still works */ }
      window.location.assign(out.installUrl);
    } catch (error) {
      setFailure(sourceError(error));
      setBusy(false);
    }
  };

  const disabledReason = model.authorize.enabled ? undefined : model.authorize.reason;
  // not-configured explains itself in the callout above the card
  const showReason = disabledReason && model.state === "restricted";

  return (
    <FocusedFlow
      ground="dots"
      back={{ href: back, label: "Back" }}
      illustration={<LinkedMarks />}
      title="Connect GitHub"
      subtitle="Choose a repository to deploy with Zenith."
      footer={
        <div className="space-y-4">
          <FlowActions
            secondary={
              <Button variant="quiet" size="lg" onClick={onCancel}>
                Cancel
              </Button>
            }
            primary={
              <Button
                variant="primary"
                size="lg"
                busy={busy}
                disabled={!ready || !model.authorize.enabled}
                disabledReason={disabledReason}
                onClick={() => void authorize()}
              >
                Authorize GitHub
                <ArrowRight aria-hidden="true" className="h-4 w-4" />
              </Button>
            }
          />
          <div aria-live="polite" className="space-y-3 text-center">
            {showReason && <p className="text-[13px] text-ink-mute">{disabledReason}</p>}
            {failure && (
              <Callout tone="err" className="text-left">
                {failure}
              </Callout>
            )}
            {model.authorize.enabled && ready && (
              <p className="text-[13px] text-ink-mute">
                GitHub opens in this tab. Confirm repository access on Source settings, then return to this project to choose a branch.
              </p>
            )}
            {chooseHref && (
              <Link href={chooseHref} className="inline-flex items-center gap-1.5 text-[14px] font-semibold text-signal-text hover:underline">
                Choose from connected repositories
                <ArrowRight aria-hidden="true" className="h-3.5 w-3.5" />
              </Link>
            )}
          </div>
        </div>
      }
    >
      <div className="space-y-4">
        {model.state === "not-configured" && (
          <Callout tone="info" title={NOT_CONFIGURED_TITLE}>
            Connecting repositories needs a GitHub App registered for this server. Ask a Zenith operator to follow{" "}
            <code className="break-all">{SETUP_DOC}</code>. The card shows what Zenith will ask GitHub for.
          </Callout>
        )}
        {model.state === "error" && (
          <Callout
            tone="err"
            title="GitHub access couldn't be read"
            actions={
              <Button size="sm" variant="quiet" onClick={onRetry}>
                Retry
              </Button>
            }
          >
            {model.errorMessage}
          </Callout>
        )}
        {pagination}
        {model.revokedNote && <Callout tone="warn">{model.revokedNote}</Callout>}
        {!ready ? (
          <ConsentSkeleton />
        ) : model.state === "error" ? null : (
          <DetailCard
            icon={<AccountIcon />}
            title={model.account?.name ?? "GitHub"}
            subtitle={model.account?.typeLabel}
            trailing={model.account ? <AccountTrailing account={model.account} /> : undefined}
          >
            <PermissionRows permissions={model.permissions} />
            <div className="mt-5 border-t border-line pt-4">
              <ShieldNote>{SHIELD_NOTE}</ShieldNote>
            </div>
          </DetailCard>
        )}
      </div>
    </FocusedFlow>
  );
}

function ConsentSkeleton() {
  return (
    <div role="status" aria-label="Checking GitHub access" className="rounded-card border border-line bg-bg2 p-5 sm:p-7">
      <div className="flex items-center gap-3 border-b border-line pb-4">
        <Skeleton width={40} height={40} />
        <div className="flex-1 space-y-2">
          <Skeleton width="30%" height={14} />
          <Skeleton width="45%" height={12} />
        </div>
      </div>
      <div className="mt-4 space-y-3">
        <Skeleton width="70%" height={14} />
        <Skeleton width="85%" height={12} />
        <Skeleton width="60%" height={14} />
      </div>
    </div>
  );
}
