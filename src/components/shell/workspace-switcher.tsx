"use client";
/**
 * The workspace name in the top bar, and the switcher it opens: every
 * workspace you belong to with your role, create a workspace, and the way to
 * its sharing. Switching returns to Projects so no route from the previous
 * workspace is retained.
 */
import { useCallback, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Check, ChevronDown, Plus, Settings, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Dialog } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { MenuItem, MenuNote, Popover } from "@/components/ui/popover";
import { api, ApiError } from "@/lib/client/api";
import { cx } from "@/lib/format";
import type { Workspace } from "@/lib/domain/types";
import { useShell } from "./shell-context";
import { projectSlugOf } from "./destinations";

/**
 * Name a new workspace and enter it. `workspace.create` is a route, not an
 * action, because it happens before the membership an action would role-check.
 */
export function CreateWorkspaceDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { refresh } = useShell();
  const router = useRouter();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError>();

  const submit = async () => {
    setBusy(true);
    setError(undefined);
    try {
      // The route selects what it creates, so the next render lands inside it.
      await api<{ workspace: Workspace }>("/api/workspace", {
        method: "POST",
        body: JSON.stringify({ name: name.trim() }),
      });
      setName("");
      onClose();
      refresh();
      router.push("/overview");
      router.refresh();
    } catch (err) {
      setError(err instanceof ApiError ? err : new ApiError(String(err), 0));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Create workspace"
      description="A separate set of projects, connections, members and history. Nothing is shared with the one you are in."
      width={420}
      footer={
        <>
          <Button variant="quiet" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            busy={busy}
            disabled={!name.trim()}
            disabledReason="Give the workspace a name first."
            onClick={submit}
          >
            Create and switch
          </Button>
        </>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim() && !busy) void submit();
        }}
      >
        <Field label="Name" help="You can rename it later from Settings.">
          <Input
            autoFocus
            value={name}
            maxLength={60}
            placeholder="Kepler Labs"
            onChange={(e) => setName(e.target.value)}
          />
        </Field>
        {error && (
          <Callout tone="err" className="mt-3" compact title={error.message}>
            {error.fix}
          </Callout>
        )}
      </form>
    </Dialog>
  );
}

/**
 * Enter another workspace, then land on its Projects — a route from the
 * previous workspace would belong to someone else's project.
 */
export function useWorkspaceSelect(): { select: (workspaceId: string) => Promise<void>; error?: string } {
  const { refresh } = useShell();
  const router = useRouter();
  const [error, setError] = useState<string>();
  const select = useCallback(
    async (workspaceId: string) => {
      setError(undefined);
      try {
        await api("/api/workspace/select", { method: "POST", body: JSON.stringify({ workspaceId }) });
        refresh();
        router.push("/overview");
        router.refresh();
      } catch (err) {
        setError(err instanceof ApiError ? (err.fix ?? err.message) : String(err));
      }
    },
    [refresh, router]
  );
  return { select, error };
}

/** The workspace name; a button that opens the switcher. */
export function WorkspaceSwitcher({ className }: { className?: string }) {
  const { boot } = useShell();
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const { select: enter, error: switchError } = useWorkspaceSelect();
  const select = (workspaceId: string) => {
    close();
    return enter(workspaceId);
  };

  if (!boot?.workspace)
    return <span className="h-5 w-24 animate-pulse rounded-ctl bg-inset" aria-hidden="true" />;

  // Workspace settings still live under a project (the one open, else the first).
  const slug = projectSlugOf(pathname) ?? boot.projects[0]?.slug;
  const settings = slug ? `/p/${encodeURIComponent(slug)}/settings` : undefined;
  const noProject = "Workspace settings live under a project, and this workspace has none yet.";
  // Demo mode has one local user who is admin of everything, so a second
  // workspace would only be a second name for the same permissions.
  const canCreate = boot.auth.configured;
  const workspaces = [
    { ...boot.workspace, role: boot.role },
    ...boot.workspaces.filter((workspace) => workspace.id !== boot.workspace.id),
  ];

  return (
    <>
      <Popover
        open={open}
        onClose={close}
        label={`Workspace ${boot.workspace.name}`}
        align="start"
        width={272}
        trigger={
          <button
            type="button"
            aria-haspopup="menu"
            aria-expanded={open}
            title={`Workspace · ${boot.workspace.name}`}
            onClick={() => setOpen((o) => !o)}
            className={cx(
              "group inline-flex min-h-9 max-w-[240px] items-center gap-1.5 rounded-ctl px-2 text-[15px] font-semibold text-ink",
              "transition-colors duration-[var(--dur-fast)] [transition-timing-function:var(--ease-swift)] hover:bg-inset",
              "[@media(pointer:coarse)]:min-h-11",
              className
            )}
          >
            <span className="truncate">{boot.workspace.name}</span>
            <ChevronDown
              className="h-3.5 w-3.5 shrink-0 text-ink-faint opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100 group-aria-expanded:opacity-100"
              aria-hidden="true"
            />
          </button>
        }
      >
        <MenuNote>
          {boot.role
            ? `You are ${boot.role} in this workspace.`
            : "Your role in this workspace is not known yet."}
          {switchError && (
            <>
              <br />
              <span className="text-err">{switchError}</span>
            </>
          )}
        </MenuNote>

        {workspaces.map((workspace) => (
          <div key={workspace.id} role="none" className="flex items-center">
            <div role="none" className="min-w-0 flex-1">
              <MenuItem
                icon={
                  workspace.id === boot.workspace.id ? (
                    <Check className="h-3.5 w-3.5 text-signal-text" aria-hidden="true" />
                  ) : (
                    <span className="block h-3.5 w-3.5" aria-hidden="true" />
                  )
                }
                hint={workspace.role ?? undefined}
                onClick={() => (workspace.id === boot.workspace.id ? close() : void select(workspace.id))}
              >
                {workspace.name}
              </MenuItem>
            </div>
            <Link
              role="menuitem"
              href={"/workspace?workspace=" + encodeURIComponent(workspace.id)}
              aria-label={"Share " + workspace.name}
              onClick={close}
              className="mr-2 inline-flex min-h-9 shrink-0 items-center rounded-ctl px-2 text-xs font-medium text-signal-text hover:bg-inset focus-visible:bg-inset"
            >
              Share
            </Link>
          </div>
        ))}
        <MenuItem
          icon={<Plus className="h-3.5 w-3.5" aria-hidden="true" />}
          onClick={() => {
            close();
            setCreating(true);
          }}
          disabled={!canCreate}
          disabledReason="Zenith in demo mode runs one workspace. Configure Supabase auth for real identities and multiple workspaces."
        >
          Create workspace…
        </MenuItem>

        <div className="my-1 border-t border-line" role="none" />
        <MenuItem
          href={settings}
          onClick={close}
          icon={<Settings className="h-3.5 w-3.5" aria-hidden="true" />}
          description="Name, environments, connections"
          disabled={!settings}
          disabledReason={noProject}
        >
          Rename workspace
        </MenuItem>
        <MenuItem
          href={"/workspace?workspace=" + encodeURIComponent(boot.workspace.id)}
          onClick={close}
          icon={<Users className="h-3.5 w-3.5" aria-hidden="true" />}
          hint={boot.members.length || undefined}
          description="Invite people, roles and ownership"
        >
          Sharing and members
        </MenuItem>
      </Popover>
      <CreateWorkspaceDialog open={creating} onClose={() => setCreating(false)} />
    </>
  );
}
