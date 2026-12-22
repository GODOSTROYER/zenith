"use client";
/**
 * 03 New project — name the project, then hand over to the first-service flow.
 *
 * Real: `project.create` (role from the action catalog), the slug rule, the
 * existing projects (bootstrap). Name suggestions use the same slug rule
 * and check against the current workspace list locally.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { FolderPlus, Plus } from "lucide-react";
import { FlowActions, FocusedFlow } from "@/components/flow/focused-flow";
import { ErrorNote } from "@/components/screens/action-confirm";
import { roleShortfall } from "@/components/screens/role-chip";
import { useRefreshAfterAction } from "@/components/screens/use-run-action";
import { requiredRoleOf, useShell } from "@/components/shell/shell-context";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Field } from "@/components/ui/field";
import { IconTile } from "@/components/ui/icon-tile";
import { Input } from "@/components/ui/input";
import { api, ApiError, executeAction } from "@/lib/client/api";
import { checkProjectName, PROJECT_NAME_MAX, suggestProjectName } from "@/lib/view/workspace-home-new-project";

import {workspaceFirstEntryAccess} from "../../overview/new-project-button";
import { isWorkspaceAdmin, NON_ADMIN_REASON, NOT_CONFIGURED_REASON } from "@/lib/view/setup-github";

const TITLE_ID = "new-project-title";
const ACTION_ID = "project.create";

interface CreatedProject {
  workspaceId?:string; principalId?:string;
  projectId?: string;
  slug?: string;
}

/** Read configuration only after explicit submit: no repository grant or provider traffic. */
async function requireGithubSetup(workspaceId: string, principalId: string, signal: AbortSignal) {
  let status: { appConfigured?: unknown; workspaceId?:unknown; principalId?:unknown } | null;
  const deadline=AbortSignal.timeout(8000);
  try {
    status = await api("/api/platform/v1/github/import-readiness?"+new URLSearchParams({workspace:workspaceId,principal:principalId}), {
      signal:AbortSignal.any([signal,deadline]), cache:"no-store", credentials: "same-origin", headers: { "x-zenith-workspace": workspaceId },
    });
    deadline.throwIfAborted();
  } catch (error) {
    if (signal.aborted) throw error;
    if (error instanceof ApiError && error.status === 401)
      throw new ApiError("Sign in again before connecting GitHub.", 401, "No project was created.");
    if (error instanceof ApiError && error.status === 403)
      throw new ApiError("GitHub access was refused for this workspace.", 403, "Check your workspace admin access and try again. No project was created.");
    throw new ApiError("GitHub setup could not be checked.", 503, "No project was created. Keep your name here and retry.");
  }
  if (!status || status.workspaceId!==workspaceId || status.principalId!==principalId || typeof status.appConfigured !== "boolean")
    throw new ApiError("GitHub setup returned an incomplete response.", 503, "No project was created. Try again once the connection service is available.");
  if (!status.appConfigured)
    throw new ApiError(NOT_CONFIGURED_REASON, 503, "No project was created. Ask a Zenith operator to configure the repository GitHub App; GitHub sign-in alone does not grant repository access.");
}

export function NewProjectForm({ githubImport = false }: { githubImport?: boolean } = {}) {
  const shell=useShell(),{boot}=shell;
  const access=workspaceFirstEntryAccess(shell,boot?.workspace.id);
  const unconfirmed=!["admin","editor","viewer"].includes(access.state);
  const principal=boot?.auth?.configured===true&&boot.auth.localDemo!==true?boot.user?.id:(boot?.auth?.configured===false&&boot.auth.localDemo===true&&boot.user===null?"local":undefined);
  // A return to the same browser identity after another account is a fresh form, not an old pending grant.
  const scope=JSON.stringify([boot?.workspace.id,principal,boot?.role,unconfirmed,githubImport]);
  return <ScopedNewProjectForm key={scope} githubImport={githubImport} principal={principal} invalidScope={unconfirmed}/>;
}
function ScopedNewProjectForm({githubImport,principal,invalidScope}:{githubImport:boolean;principal?:string;invalidScope:boolean}) {
  const router = useRouter();
  const { boot, catalog } = useShell();
  const refresh = useRefreshAfterAction();

  const [name, setName] = useState("");
  const [touched, setTouched] = useState(false);
  const attempt = useRef(0);
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const preflight = useRef<AbortController | null>(null);
  const [checkingGithub, setCheckingGithub] = useState(false);
  const [creationUnconfirmed, setCreationUnconfirmed] = useState(false);
  // A late read cannot turn a cancelled or superseded form into a create.
  useEffect(() => () => preflight.current?.abort(), [boot?.workspace.id, boot?.role, githubImport]);
  const [error, setError] = useState<unknown>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const existing = useMemo(
    () => (boot?.projects ?? []).map((p) => ({ name: p.name, slug: p.slug })),
    [boot?.projects]
  );
  const check = checkProjectName(name, existing);
  const required = requiredRoleOf(catalog, ACTION_ID, "editor");
  const shortfall = !boot ? "Loading your workspace…" : invalidScope || !principal ? "Your workspace access could not be confirmed. Reopen Overview to try again." : githubImport && boot && !isWorkspaceAdmin(boot.role, boot.auth?.configured ?? true)
    ? NON_ADMIN_REASON : roleShortfall(required, boot?.role, "Creating a project");
  const locked = Boolean(shortfall);

  // "Enter a project name" only once something was typed and cleared — an
  // untouched empty field is the starting state, not a mistake.
  const fieldError = !check.ok && (check.reason !== "empty" || touched) ? check.message : undefined;
  const help = check.ok ? (
    <>
      The project will open at <span className="font-mono text-ink">/p/{check.slug}</span>
    </>
  ) : undefined;

  const createReason = creationUnconfirmed ? "Check Overview for the project before trying again." : locked
    ? shortfall
    : !check.ok
      ? check.reason === "empty"
        ? "Enter a project name first."
        : check.message
      : undefined;

  const suggest = useCallback(() => {
    if (!boot) return;
    const suggestion = suggestProjectName(boot.workspace.id, existing.map((p) => p.slug), attempt.current++);
    setError(null);
    setName(suggestion.name);
    inputRef.current?.focus();
  }, [boot, existing]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (submitting.current || busy || locked || creationUnconfirmed || !check.ok) return;
    submitting.current = true;
    setBusy(true);
    setError(null);
    const controller = new AbortController();
    preflight.current = controller;
    let createStarted = false;
    try {
      const workspaceId = boot?.workspace.id;
      if (githubImport) {
        if (!workspaceId||!principal) throw new ApiError("Your workspace is not ready.", 409, "No project was created. Wait for the workspace to load.");
        setCheckingGithub(true);
        await requireGithubSetup(workspaceId, principal, controller.signal);
        if (controller.signal.aborted) throw new Error("Cancelled");
        setCheckingGithub(false);
      }
      // `withEnvironment` is left to its default (a sandbox environment): the
      // project pages cannot open a project with no environment yet
      // (ProjectProvider waits for one), so an env-less project would land on
      // "We couldn't open this project".
      createStarted = true;
      const result = await executeAction(ACTION_ID, {
        input: { name: name.trim(), ...(githubImport && workspaceId ? { expectedWorkspaceId: workspaceId,expectedPrincipalId:principal,startGithubImport:true } : {}) },
      });
      if(controller.signal.aborted) return;
      const data = (result.data ?? {}) as CreatedProject;
      if (githubImport && result.ok && (data.workspaceId!==workspaceId || data.principalId!==principal || typeof data.projectId!=="string" || !/^[A-Za-z0-9_-]{1,100}$/.test(data.projectId) || typeof data.slug !== "string" || !/^[a-z0-9][a-z0-9-]*$/.test(data.slug))) {
        throw new Error("The project response did not include a usable slug.");
      }
      if (!result.ok || !data.slug) {
        setError(new ApiError(result.summary, 400, result.error ?? "Nothing was created. Try again."));
        submitting.current = false; setBusy(false);
        return;
      }
      refresh();
      // Stay busy: the page is leaving, a second press must not create twice.
      router.push(`/p/${encodeURIComponent(data.slug)}/setup${githubImport ? "/github" : ""}`);
    } catch (e) {
      if(controller.signal.aborted)return;
      if (githubImport && createStarted && (!(e instanceof ApiError) || e.status >= 500)) {
        setCreationUnconfirmed(true);
        setError(new ApiError("Project creation could not be confirmed.", 503, "Open Overview to check for your project before starting another import."));
      } else if (!controller?.signal.aborted) setError(e);
      submitting.current = false; setBusy(false);
    } finally {
      if (!controller.signal.aborted && preflight.current === controller) {
        preflight.current = null;
        setCheckingGithub(false);
      }
    }
  }

  return (
    <form onSubmit={submit} aria-labelledby={TITLE_ID} noValidate className="contents">
      <FocusedFlow
        title={githubImport ? "Import from GitHub" : "New project"}
        titleId={TITLE_ID}
        subtitle={githubImport ? `Name your project${boot?.workspace.name ? ` in ${boot.workspace.name}` : ""}. This saves a project with a sandbox environment. Next, choose a repository and branch. Nothing deploys.` : "You can add services after you create the project."}
        illustration={
          <IconTile tone="signal" size={46}>
            <FolderPlus />
          </IconTile>
        }
        width="narrow"
        align="start"
        footer={
          <div className="space-y-4">
            {checkingGithub && <p role="status" className="text-sm text-ink-mute">Checking GitHub App configuration before creating your project…</p>}
            {Boolean(error) && <ErrorNote error={error} />}
            {creationUnconfirmed && <Button variant="quiet" onClick={() => router.push("/overview")}>Check projects in Overview</Button>}
            <FlowActions
              layout="spread"
              className="flex-nowrap"
              secondary={
                <Button variant="quiet" size="lg" disabled={githubImport && busy && !checkingGithub} disabledReason="Wait for project creation to finish." onClick={() => { preflight.current?.abort(); router.push("/overview"); }}>
                  Cancel
                </Button>
              }
              primary={
                <Button
                  type="submit"
                  variant="primary"
                  size="lg"
                  icon={<Plus className="h-4 w-4" aria-hidden="true" />}
                  busy={busy}
                  title={checkingGithub ? "Checking GitHub access…" : busy ? "Creating the project…" : undefined}
                  disabled={Boolean(createReason)}
                  disabledReason={createReason}
                >
                  {githubImport ? "Create project and choose repository" : "Create project"}
                </Button>
              }
            />
          </div>
        }
      >
        <div className="space-y-4">
          {locked && (
            <Callout tone="info" compact>
              {shortfall}
            </Callout>
          )}
          <Field label="Project name" error={fieldError} help={help}>
            <Input
              data-tour="project-name"
              ref={inputRef}
              name="name"
              value={name}
              placeholder="Enter a project name"
              autoComplete="off"
              spellCheck={false}
              autoFocus
              maxLength={PROJECT_NAME_MAX + 20}
              disabled={locked || busy}
              className="h-12"
              onChange={(e) => {
                setName(e.target.value);
                setTouched(true);
                setError(null);
              }}
            />
          </Field>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <Button
              variant="ghost"
              size="sm"
              className="!h-9 !px-3.5 !bg-inset !text-ink enabled:hover:!bg-line"
              disabled={!boot || locked || busy}
              disabledReason={!boot ? "Loading the workspace…" : locked ? shortfall : "Creating the project…"}
              title="Suggest an unused project name"
              onClick={suggest}
            >
              Suggest a name
            </Button>
          </div>
        </div>
      </FocusedFlow>
    </form>
  );
}
