"use client";
/**
 * 03 New project — name the project, then hand over to the first-service flow.
 *
 * Real: `project.create` (role from the action catalog), the slug rule, the
 * existing projects (bootstrap). Name suggestions use the same slug rule
 * and check against the current workspace list locally.
 */
import { useCallback, useMemo, useRef, useState, type FormEvent } from "react";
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
import { ApiError, executeAction } from "@/lib/client/api";
import { checkProjectName, PROJECT_NAME_MAX, suggestProjectName } from "@/lib/view/workspace-home-new-project";

import { isWorkspaceAdmin, NON_ADMIN_REASON } from "@/lib/view/setup-github";

const TITLE_ID = "new-project-title";
const ACTION_ID = "project.create";

interface CreatedProject {
  projectId?: string;
  slug?: string;
}

export function NewProjectForm({ githubImport = false }: { githubImport?: boolean } = {}) {
  const router = useRouter();
  const { boot, catalog } = useShell();
  const refresh = useRefreshAfterAction();

  const [name, setName] = useState("");
  const [touched, setTouched] = useState(false);
  const attempt = useRef(0);
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const [error, setError] = useState<unknown>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const existing = useMemo(
    () => (boot?.projects ?? []).map((p) => ({ name: p.name, slug: p.slug })),
    [boot?.projects]
  );
  const check = checkProjectName(name, existing);
  const required = requiredRoleOf(catalog, ACTION_ID, "editor");
  const shortfall = githubImport && !boot ? "Loading your workspace…" : githubImport && boot && !isWorkspaceAdmin(boot.role, boot.auth?.configured ?? true)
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

  const createReason = locked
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
    if (submitting.current || busy || locked || !check.ok) return;
    submitting.current = true;
    setBusy(true);
    setError(null);
    try {
      // `withEnvironment` is left to its default (a sandbox environment): the
      // project pages cannot open a project with no environment yet
      // (ProjectProvider waits for one), so an env-less project would land on
      // "We couldn't open this project".
      const result = await executeAction(ACTION_ID, { input: { name: name.trim() } });
      const data = (result.data ?? {}) as CreatedProject;
      if (!result.ok || !data.slug) {
        setError(new ApiError(result.summary, 400, result.error ?? "Nothing was created. Try again."));
        submitting.current = false; setBusy(false);
        return;
      }
      refresh();
      // Stay busy: the page is leaving, a second press must not create twice.
      router.push(`/p/${encodeURIComponent(data.slug)}/setup${githubImport ? "/github" : ""}`);
    } catch (e) {
      setError(e);
      submitting.current = false; setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} aria-labelledby={TITLE_ID} noValidate className="contents">
      <FocusedFlow
        title={githubImport ? "Import from GitHub" : "New project"}
        titleId={TITLE_ID}
        subtitle={githubImport ? "Name your project first. Next, choose the repository and branch to import into its draft." : "You can add services after you create the project."}
        illustration={
          <IconTile tone="signal" size={46}>
            <FolderPlus />
          </IconTile>
        }
        width="narrow"
        align="start"
        footer={
          <div className="space-y-4">
            {Boolean(error) && <ErrorNote error={error} />}
            <FlowActions
              layout="spread"
              className="flex-nowrap"
              secondary={
                <Button variant="quiet" size="lg" onClick={() => router.push("/overview")}>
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
                  title={busy ? "Creating the project…" : undefined}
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
