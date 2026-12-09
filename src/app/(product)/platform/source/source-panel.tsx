"use client";
/**
 * Bind, unbind and statically inspect the workspace's GitHub source, then apply the proposed deploy
 * plan to a project. The browser only ever receives repository names, versions, detected build and
 * deploy plans and env var NAMES: never a token, file contents or an env value.
 */
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { RoleName } from "@/components/platform/labels";
import { Card } from "@/components/ui/card";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { api } from "@/lib/client/api";
import { browserMutation } from "../_lib/browser-api";
import { ApplyPlan, type ProjectOption } from "./apply-plan";
import { InspectionResult, InspectionSkeleton, type InspectionView } from "./inspection-view";
import { classifySourceError, type SourceErrorContext, type SourceErrorView } from "./source-errors";

export interface SourceBindingView {
  owner: string; repo: string; version: number; state: "connected" | "revoked";
  revokedReason?: "user_unbind" | "installation_deleted" | "installation_suspended" | "repositories_removed";
}

const WHY: Record<NonNullable<SourceBindingView["revokedReason"]>, string> = {
  user_unbind: "An admin unbound this repository.",
  installation_deleted: "The GitHub App was uninstalled from the account.",
  installation_suspended: "The GitHub App installation was suspended.",
  repositories_removed: "GitHub removed this repository from the installation.",
};

const OWNER_NAME = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9._-]{1,100}$/;

export function SourcePanel({ workspaceId, viewerRole, initial, projects = [] }: { workspaceId: string; viewerRole: RoleName; initial: SourceBindingView | null; projects?: ProjectOption[] }) {
  const router = useRouter();
  const blocked = viewerRole !== "admin" ? "Only a workspace admin can change or inspect the GitHub source." : undefined;
  const [bindRepository, setBindRepository] = useState("");
  const [repository, setRepository] = useState("");
  const [ref, setRef] = useState("HEAD");
  const [root, setRoot] = useState("");
  const [error, setError] = useState<{ view: SourceErrorView; context: SourceErrorContext; retry?: () => void }>();
  const [busy, setBusy] = useState<"bind" | "unbind" | "inspect">();
  const [result, setResult] = useState<InspectionView>();
  const inFlight = useRef(false);

  const run = async (kind: "bind" | "unbind" | "inspect", action: () => Promise<void>, retry?: () => void) => {
    if (blocked || inFlight.current) return;
    inFlight.current = true; setBusy(kind); setError(undefined);
    const context: SourceErrorContext = kind === "inspect" ? "inspect" : "bind";
    try { await action(); } catch (failure) { setError({ view: classifySourceError(failure, context), context, retry }); }
    finally { inFlight.current = false; setBusy(undefined); }
  };
  const bind = () => run("bind", async () => {
    const out = await browserMutation<{ installUrl: string }>(workspaceId, "/api/platform/v1/github/binding", { repository: bindRepository.trim() });
    window.location.assign(out.installUrl);
  });
  const unbind = () => run("unbind", async () => {
    if (!initial) return;
    await browserMutation(workspaceId, "/api/platform/v1/github/binding/unbind", { version: initial.version });
    router.refresh();
  });
  /** `appRoot` re-plans one app of a multi-app repository; `""` is the repository root app. */
  const inspect = (appRoot?: string): Promise<void> => run("inspect", async () => {
    const query = new URLSearchParams({ ref: ref.trim() || "HEAD" });
    const chosen = appRoot !== undefined ? appRoot : root.trim();
    if (appRoot !== undefined) { query.set("root", appRoot === "" ? "." : appRoot); setRoot(appRoot); }
    else if (chosen) query.set("root", chosen);
    if (!initial) query.set("repository", repository.trim());
    setResult(await api<InspectionView>(`/api/platform/v1/github/inspect?${query}`, { credentials: "same-origin", headers: { "x-zenith-workspace": workspaceId } }));
  }, () => void inspect(appRoot));

  const connected = initial?.state === "connected";
  const bindReady = OWNER_NAME.test(bindRepository.trim());
  const inspectGap = blocked ?? (initial?.state === "revoked" ? "Source access is revoked. Bind a repository again first."
    : !initial && !OWNER_NAME.test(repository.trim()) ? "Enter a public repository as owner/name." : undefined);
  const proposal = result?.plan?.proposal;

  return <div className="space-y-5">
    <Card title="Inspect a repository" subtitle="See how Zenith would deploy it: services, datastores, variables and a ready-to-apply plan. Nothing from the repository is run.">
      <div className="space-y-4">
        <div className="grid max-w-[720px] gap-4 sm:grid-cols-[2fr_1fr]">
          {initial
            ? <Field label="Repository" help="The workspace's bound repository."><Input value={`${initial.owner}/${initial.repo}`} readOnly disabled /></Field>
            : <Field label="Public repository (owner/name)" help="For a private repository, bind it below first."><Input value={repository} onChange={(event) => setRepository(event.target.value)} placeholder="vercel/commerce" maxLength={140} autoComplete="off" disabled={busy !== undefined || Boolean(blocked)} /></Field>}
          <Field label="Ref" help="Branch, tag or commit."><Input value={ref} onChange={(event) => setRef(event.target.value)} maxLength={250} disabled={busy !== undefined || Boolean(blocked)} /></Field>
        </div>
        <div className="max-w-[440px]">
          <Field label="Subdirectory (optional)" help="For monorepos: plan only the app in this directory."><Input value={root} onChange={(event) => setRoot(event.target.value)} placeholder="apps/web" maxLength={200} disabled={busy !== undefined || Boolean(blocked)} /></Field>
        </div>
        <Button variant="primary" onClick={() => void inspect()} busy={busy === "inspect"} disabled={Boolean(inspectGap) || busy !== undefined} disabledReason={inspectGap ?? "Wait for the current request to finish."}>Inspect repository</Button>
        {blocked && <p className="text-[13px] text-ink-mute">{blocked}</p>}

        {error?.context === "inspect" && <Callout tone="err" title={error.view.title}>
          <p>{error.view.message}</p>
          {error.retry && <Button size="sm" className="mt-3" onClick={error.retry} disabled={busy !== undefined} disabledReason="A request is already running.">Retry</Button>}
        </Callout>}
        {busy === "inspect" && !result && <InspectionSkeleton />}
        {!result && busy !== "inspect" && !error && <p className="text-[13px] text-ink-mute">Results appear here: detected apps, services with ports and health checks, datastores, variable names, build commands and a proposed deploy plan.</p>}
        {result && <div className={busy === "inspect" ? "opacity-60" : undefined} aria-busy={busy === "inspect"}>
          <InspectionResult result={result} busy={busy !== undefined} onPickApp={(r) => void inspect(r)} />
        </div>}
      </div>
    </Card>

    {result && proposal && <Card title="Apply to project" subtitle="Review the changes, then create a project or replace a project's working copy. Nothing is deployed until you deploy it.">
      <ApplyPlan key={`${result.commitSha}:${result.plan?.root ?? ""}`} manifest={proposal.manifest}
        source={{ owner: result.owner, repo: result.repo, commitSha: result.commitSha, root: result.plan?.root ?? "" }}
        projects={projects} viewerRole={viewerRole} />
    </Card>}
    {result?.plan?.needsAppChoice && <Card title="Apply to project"><p className="text-[13px] text-ink-mute">Pick an app above to get a deploy plan you can apply.</p></Card>}

    <Card title="Connection" subtitle={initial ? `${initial.owner}/${initial.repo}` : "No repository connected"}>
      <div className="space-y-4">
        {connected && <p className="text-[13px] text-ink-mute">Builds fetch this repository with a short-lived GitHub App token limited to read access on this one repository. Unbinding stops new source access; running deployments are not touched.</p>}
        {initial?.state === "revoked" && <Callout tone="warn" title="Source access is blocked">{initial.revokedReason ? WHY[initial.revokedReason] : "Source access was revoked."} New builds from this repository are refused until an admin binds a repository again.</Callout>}
        {!initial && <p className="text-[13px] text-ink-mute">Connect a repository to build from private source. Public repositories can be inspected without connecting.</p>}
        {connected && <Button variant="danger" onClick={() => void unbind()} busy={busy === "unbind"} disabled={Boolean(blocked)} disabledReason={blocked}>Unbind repository</Button>}
      </div>
    </Card>
    <Card title={connected ? "Replace repository" : "Bind a repository"} subtitle="Installs the Zenith GitHub App, then confirms your access on GitHub">
      <div className="space-y-4">
        <div className="max-w-[440px]">
          <Field label="Repository (owner/name)" help="Binding replaces this workspace's current source binding.">
            <Input value={bindRepository} onChange={(event) => setBindRepository(event.target.value)} maxLength={140} autoComplete="off" disabled={Boolean(blocked) || busy !== undefined} />
          </Field>
        </div>
        <Button onClick={() => void bind()} busy={busy === "bind"} disabled={Boolean(blocked) || !bindReady} disabledReason={blocked ?? "Enter the repository as owner/name."}>Install and bind repository</Button>
        {error?.context === "bind" && <Callout tone="err" title={error.view.title}>{error.view.message}</Callout>}
      </div>
    </Card>
  </div>;
}
