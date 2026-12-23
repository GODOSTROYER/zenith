"use client";
/**
 * Repository connections (PR #74) plus the analysis-ai deploy plan: connect, verify and stop repository access,
 * inspect an exact commit, then review the proposed plan and apply it to a project. The browser only ever receives
 * repository names, versions, detected build and deploy plans and env var NAMES: never a token, file contents or
 * an env value.
 */

import Link from "next/link";
import { resumeGithubProject } from "@/lib/view/github-import";
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { RoleName } from "@/components/platform/labels";
import { Card } from "@/components/ui/card";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { api, ApiError } from "@/lib/client/api";
import { lostReadAccess } from "@/lib/client/read-recovery";
import { RepositoryPicker, githubUrl, sourceError, type RepositorySelection, type SourceBindingView, type SourceInspection } from "@/components/sources/repository-picker";
import { browserMutation } from "../_lib/browser-api";
import { ApplyPlan, type ProjectOption } from "./apply-plan";
import { InspectionResult, type InspectionView } from "./inspection-view";

export type { SourceBindingView } from "@/components/sources/repository-picker";

interface DiscoveredRepository { repositoryId: number; owner: string; repo: string; private: boolean; defaultBranch: string }
interface DiscoveryPage { repositories: DiscoveredRepository[]; nextCursor?: string | null; expiresAt: string; truncated?: boolean }
const WHY: Record<NonNullable<SourceBindingView["revokedReason"]>, string> = {
  user_unbind: "An admin stopped workspace access.",
  installation_deleted: "The GitHub App was uninstalled from this account.",
  installation_suspended: "The GitHub App installation is suspended.",
  repositories_removed: "This repository was removed from the GitHub App installation.",
};

/** Where an operator finds the registration steps; shown as text, the doc lives in the repository. */
export const GITHUB_APP_SETUP_DOC = "docs/platform/operations/GITHUB-APP-SETUP.md";
/** `loading` until the first binding read answers: never claim "not configured" before the server said so. */
export type GithubAppState = "loading" | "configured" | "unconfigured" | "unknown";

/** A 503 whose message says the GitHub App is not configured (as opposed to an outage). */
export function githubAppNotConfigured(error: unknown): boolean {
  return error instanceof ApiError && error.status === 503 && /\bnot[ _-]configured\b/i.test(`${error.message} ${error.fix ?? ""}`);
}

function GithubAppNotConfigured() {
  return <Callout tone="info" title="GitHub App not configured">
    <p>Connecting private repositories needs a GitHub App registered for this Zenith server. Ask a Zenith operator to follow <code className="break-all">{GITHUB_APP_SETUP_DOC}</code>.</p>
    <p className="mt-2">They set <code>ZENITH_GITHUB_APP_ID</code>, <code>ZENITH_GITHUB_APP_PRIVATE_KEY_FILE</code>, <code>ZENITH_GITHUB_APP_CLIENT_ID</code>, <code>ZENITH_GITHUB_APP_CLIENT_SECRET_FILE</code>, <code>ZENITH_GITHUB_APP_WEBHOOK_SECRET_FILE</code> and <code>ZENITH_PLATFORM_ORIGIN</code> on the server, then restart it.</p>
    <p className="mt-2">Public repositories can still be inspected below.</p>
  </Callout>;
}

function GithubDiscovery({ workspaceId, session, disabled, onAuthorize }: { workspaceId: string; session: string; disabled: boolean; onAuthorize: (repositoryId: number) => Promise<void> }) {
  const [query, setQuery] = useState("");
  const [page, setPage] = useState<DiscoveryPage>();
  const [activeQuery, setActiveQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const request = useRef(0);
  const lifetime = useRef<AbortController | null>(null);
  const load = useCallback(async (search: string, cursor?: string) => {
    const current = ++request.current;
    const signal = lifetime.current?.signal;
    setBusy(true); setError(undefined);
    // Search results authorize a particular choice; do not keep the previous query's rows
    // actionable if the new search fails. A retryable next-page failure may keep its current page.
    if (!cursor) setPage(undefined);
    const params = new URLSearchParams({ session, q: search });
    if (cursor) params.set("cursor", cursor);
    try {
      const next = await api<DiscoveryPage>(`/api/platform/v1/github/discovery?${params}`, { credentials: "same-origin", headers: { "x-zenith-workspace": workspaceId }, signal });
      if (!Array.isArray(next.repositories)) throw new Error("Invalid repository discovery response");
      if (current === request.current && !signal?.aborted) { setPage(next); setActiveQuery(search); }
    } catch (failure) {
      if (current === request.current && !signal?.aborted) {
        if (failure instanceof ApiError && (lostReadAccess(failure) || failure.status === 410)) setPage(undefined);
        setError(sourceError(failure));
      }
    }
    finally { if (current === request.current && !signal?.aborted) setBusy(false); }
  }, [session, workspaceId]);
  useEffect(() => { const controller = new AbortController(); lifetime.current = controller; void load(""); return () => controller.abort(); }, [load]);
  return <section aria-label="Choose an authorized repository" className="space-y-4">
    <p className="text-[13px] text-ink-mute">Choose a repository you administer from the access granted on GitHub. Connecting it makes it available to authorized source workflows in this workspace. GitHub will verify your permission again.</p>
    <form className="flex items-end gap-2" onSubmit={event => { event.preventDefault(); void load(query.trim()); }}>
      <div className="min-w-0 flex-1"><Field label="Search authorized repositories"><Input value={query} onChange={event => setQuery(event.target.value)} maxLength={140} disabled={busy || disabled} autoComplete="off" /></Field></div>
      <Button type="submit" busy={busy} disabled={disabled}>Search</Button>
    </form>
    {page && <>
      {page.truncated && <Callout tone="warn">This discovery reached its repository limit. A repository may be missing from this list. Use the connection-by-name option and verify the exact repository on GitHub.</Callout>}
      <p className="text-[12px] text-ink-mute">Selection expires {new Date(page.expiresAt).toLocaleString()}. Missing a repository? Check the selected repositories and organization approval in GitHub settings.</p>
      {page.repositories.length ? <ul className="divide-y divide-line rounded-ctl border border-line">{page.repositories.map(repo => <li key={repo.repositoryId} className="flex flex-wrap items-center justify-between gap-3 p-3">
        <div className="min-w-0 text-[13px]"><strong className="break-all">{repo.owner}/{repo.repo}</strong><span className="block text-ink-mute">{repo.private ? "Private" : "Public"} · default branch {repo.defaultBranch}</span></div>
        <Button size="sm" disabled={disabled || busy} onClick={() => void onAuthorize(repo.repositoryId)} aria-label={`Connect ${repo.owner}/${repo.repo}`}>Connect repository</Button>
      </li>)}</ul> : <p className="text-[13px] text-ink-mute">No matching authorized repositories. Change your search or update the GitHub App’s selected repositories.</p>}
      {page.nextCursor && <Button variant="quiet" onClick={() => void load(activeQuery, page.nextCursor ?? undefined)} disabled={disabled} busy={busy}>Next repositories</Button>}
    </>}
    <div aria-live="polite">{busy && <p role="status" className="text-[13px] text-ink-mute">Reading authorized repositories…</p>}{error && <Callout tone="err">{error}</Callout>}</div>
  </section>;
}

export function SourcePanel({ workspaceId, viewerRole, discoverySession, projects = [] }: { workspaceId: string; viewerRole: RoleName; discoverySession?: string; projects?: ProjectOption[] }) {
  const router = useRouter();
  const blocked = viewerRole !== "admin";
  // Only a successful full read can establish an empty workspace. Never reuse old grants while
  // reconciling a revocation or after a denied/unavailable inventory read.
  const [inventory, setInventory] = useState<SourceBindingView[] | "loading" | "unavailable">("loading");
  const bindings = Array.isArray(inventory) ? inventory : null;
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [appState, setAppState] = useState<GithubAppState>("loading");
  const [repository, setRepository] = useState("");
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [busy, setBusy] = useState<string>();
  const [confirmRevoke, setConfirmRevoke] = useState<string>();
  const [selection, setSelection] = useState<RepositorySelection | null>(null);
  /** The latest inspection with its deploy plan (analysis-ai), and how to re-plan one app of a multi-app repository. */
  const [inspected, setInspected] = useState<{ view: InspectionView; reinspect: (root: string) => void }>();
  const inFlight = useRef(false);
  const lifetime = useRef(0);
  const readRequest = useRef(0);
  const scope = `${workspaceId}:${viewerRole}`;
  const currentScope = useRef(scope);
  currentScope.current = scope;
  const load = useCallback(async (signal?: AbortSignal, cursor?: string) => {
    if (blocked || currentScope.current !== scope) return;
    const epoch = lifetime.current, request = ++readRequest.current;
    const current = () => !signal?.aborted && epoch === lifetime.current && request === readRequest.current && currentScope.current === scope;
    if (!cursor) {
      setInventory("loading"); setNextCursor(null);
      setSelection(null); setInspected(undefined); setConfirmRevoke(undefined);
    }
    try {
      const url = "/api/platform/v1/github/binding" + (cursor ? `?${new URLSearchParams({ cursor })}` : "");
      const out = await api<{ appConfigured: boolean; bindings: SourceBindingView[]; nextCursor?: string | null }>(url, { credentials: "same-origin", headers: { "x-zenith-workspace": workspaceId }, signal });
      if (!current()) return;
      if (!Array.isArray(out.bindings) || typeof out.appConfigured !== "boolean") throw new Error("Invalid repository inventory");
      setInventory(previous => [...new Map([...(cursor && Array.isArray(previous) ? previous : []), ...out.bindings].map(binding => [binding.bindingId, binding])).values()]);
      setNextCursor(out.nextCursor ?? null); setAppState(out.appConfigured === true ? "configured" : "unconfigured"); setSelection(null);
    } catch (failure) {
      if (!current()) return;
      // A transient error fetching another page does not erase an already loaded page. Losing
      // workspace access, however, invalidates every page, its picker selection and the plan.
      if (!cursor || (failure instanceof ApiError && lostReadAccess(failure))) {
        setInventory("unavailable"); setNextCursor(null);
        setSelection(null); setInspected(undefined); setConfirmRevoke(undefined);
        setAppState("unknown");
      }
      if (githubAppNotConfigured(failure)) { setAppState("unconfigured"); return; }
      setError(sourceError(failure));
    }
  }, [workspaceId, blocked, scope]);
  useEffect(() => {
    const controller = new AbortController();
    const epoch = ++lifetime.current;
    inFlight.current = false;
    setInventory("loading"); setNextCursor(null); setAppState("loading"); setRepository(""); setSelection(null); setInspected(undefined); setConfirmRevoke(undefined);
    setBusy(undefined); setError(undefined); setNotice(undefined);
    void load(controller.signal);
    return () => { controller.abort(); lifetime.current = epoch + 1; };
  }, [load]);
  const run = async (key: string, action: (current: () => boolean) => Promise<void>) => {
    if (blocked || inFlight.current) return;
    const epoch = lifetime.current;
    const current = () => epoch === lifetime.current && currentScope.current === scope;
    inFlight.current = true; setBusy(key); setError(undefined); setNotice(undefined);
    try { await action(current); } catch (failure) {
      if (!current()) return;
      // A server that lost (or never had) its App configuration answers 503 with that reason: show the same
      // operator callout as the initial read instead of a generic outage message.
      if (githubAppNotConfigured(failure)) setAppState("unconfigured"); else setError(sourceError(failure));
    }
    finally { if (current()) { inFlight.current = false; setBusy(undefined); } }
  };
  const redirect = (raw: string | undefined) => {
    const destination = githubUrl(raw);
    if (!destination) throw new Error("Invalid provider destination");
    window.location.assign(destination);
  };
  const begin = () => run("connect", async current => {
    const out = await browserMutation<{ installUrl: string }>(workspaceId, "/api/platform/v1/github/discovery", { returnTo: "/platform/source" });
    if (current()) redirect(out.installUrl);
  });
  const bind = () => run("bind", async current => {
    const out = await browserMutation<{ installUrl: string }>(workspaceId, "/api/platform/v1/github/binding", { repository: repository.trim(), returnTo: "/platform/source" });
    if (current()) redirect(out.installUrl);
  });
  const authorize = (repositoryId: number) => run("authorize", async current => {
    const out = await browserMutation<{ authorizeUrl: string }>(workspaceId, "/api/platform/v1/github/discovery", { session: discoverySession, repositoryId });
    if (current()) redirect(out.authorizeUrl);
  });
  const verify = (binding: SourceBindingView) => run(`verify-${binding.bindingId}`, async current => {
    const out = await browserMutation<{ state: "connected"; verifiedAt: string }>(workspaceId, "/api/platform/v1/github/binding/sync", { bindingId: binding.bindingId, version: binding.version });
    if (!current()) return;
    await load();
    if (current()) setNotice(`GitHub access to ${binding.owner}/${binding.repo} was verified at ${new Date(out.verifiedAt).toLocaleString()}.`);
  });
  const revoke = (binding: SourceBindingView) => run(`revoke-${binding.bindingId}`, async current => {
    await browserMutation(workspaceId, "/api/platform/v1/github/binding/unbind", { bindingId: binding.bindingId, version: binding.version });
    if (!current()) return;
    setConfirmRevoke(undefined);
    await load();
    if (!current()) return;
    setNotice(`Workspace source access to ${binding.owner}/${binding.repo} has stopped. Running applications continue.`);
    router.refresh();
  });
  const appConfigured = appState === "configured";
  const connectDisabledReason = appState === "loading" ? "Checking whether this server's GitHub App is configured."
    : appState === "unconfigured" ? "A Zenith operator must configure the GitHub App before repositories can be connected."
      : "GitHub App configuration could not be checked. Refresh connections to retry.";
  const [resume, setResume] = useState<{ scope: string; name: string; href: string }>();
  useEffect(() => {
    let target: { name: string; href: string } | undefined;
    try { target = resumeGithubProject(window.sessionStorage, workspaceId, projects); } catch { /* storage blocked */ }
    setResume(previous => previous?.scope === scope && previous?.href === target?.href && previous?.name === target?.name
      ? previous : target ? { ...target, scope } : undefined);
  }, [workspaceId, scope, projects]);
  const continueHref = selection ? `/platform/coding-agent?${new URLSearchParams({ ...(selection.bindingId ? { bindingId: selection.bindingId } : { repository: selection.repository }), ref: selection.ref, root: selection.root, contextDir: selection.contextDir ?? "" })}` : undefined;

  if (blocked) return <Callout tone="info" title="Repository access requires an admin">Only workspace admins can connect, inspect, or stop repository access. Ask an admin to attach the source your project needs.</Callout>;
  return <div className="space-y-5">
    {resume?.scope === scope && <Callout tone="info" title="Continue your project import">
      {discoverySession ? "First authorize a repository below. Then return to your draft to choose a branch." : "Once the repository is connected, choose its branch in your project."}{" "}
      <Link className="font-semibold text-signal-text hover:underline" href={resume.href}>Return to {resume.name} import</Link>
    </Callout>}
    <Card title="Connect repository access" subtitle="GitHub access is separate from your Google or GitHub sign-in.">
      <div className="space-y-4">
        <p className="text-[13px] text-ink-mute">On GitHub, choose <strong>Only select repositories</strong> and grant access to the repositories you want Zenith to read. Each connection is managed independently; adding one keeps your other connections. A GitHub repository administrator must authorize shared code access for this workspace.</p>
        <div className="flex flex-wrap gap-2"><Button onClick={() => void begin()} busy={busy === "connect"} disabled={!appConfigured || !!busy} disabledReason={appConfigured ? undefined : connectDisabledReason}>Connect GitHub repositories</Button><Button variant="ghost" onClick={() => void run("refresh", () => load())} busy={busy === "refresh"} disabled={!!busy}>Refresh connections</Button></div>
        {appState === "loading" && <p role="status" className="text-[12px] text-ink-mute">Checking GitHub App configuration…</p>}
        {appState === "unconfigured" && <GithubAppNotConfigured />}
        <details className="text-[13px]"><summary className="cursor-pointer text-ink-mute">Connect a repository by name</summary><div className="mt-3 space-y-3"><Field label="Repository (owner/name)" help="GitHub verifies your access before adding this repository to the workspace."><Input value={repository} onChange={event => setRepository(event.target.value)} maxLength={140} autoComplete="off" disabled={!!busy} /></Field><Button onClick={() => void bind()} busy={busy === "bind"} disabled={!appConfigured || !!busy || !/^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9._-]{1,100}$/.test(repository.trim())} disabledReason={appConfigured ? "Enter a repository as owner/name." : connectDisabledReason}>Install and connect repository</Button></div></details>
      </div>
    </Card>
    {discoverySession && <Card title="Choose a repository"><GithubDiscovery key={`${workspaceId}:${discoverySession}`} workspaceId={workspaceId} session={discoverySession} disabled={!!busy} onAuthorize={authorize} /></Card>}
    <Card title="Workspace repositories" subtitle="Stopping workspace access leaves the GitHub repository and running applications intact.">
      {inventory === "loading" ? <p role="status" className="text-[13px] text-ink-mute">Loading workspace repositories…</p>
        : !bindings ? <p className="text-[13px] text-ink-mute">Couldn’t load workspace repositories. Refresh connections to retry.</p>
        : !bindings.length ? <p className="text-[13px] text-ink-mute">No repositories connected yet.</p> : <ul className="divide-y divide-line">{bindings.map(binding => <li key={binding.bindingId} className="space-y-3 py-4 first:pt-0 last:pb-0">
        <div className="flex flex-wrap items-start justify-between gap-3"><div className="min-w-0"><h3 className="break-all text-[14px] font-semibold">{binding.owner}/{binding.repo}</h3><p className="text-[12px] text-ink-mute">{binding.state === "connected" ? "Connected · read access" : "Access revoked"} · permission version {binding.version}{binding.affectedProjectCount !== undefined ? ` · ${binding.affectedProjectCount} attached project${binding.affectedProjectCount === 1 ? "" : "s"}` : ""}</p></div>
          <div className="flex flex-wrap gap-2">{githubUrl(binding.manageUrl) && <a href={githubUrl(binding.manageUrl)} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-9 items-center rounded-ctl border border-line px-3 text-[13px] text-signal hover:underline">Manage access on GitHub</a>}{binding.state === "connected" && <Button size="sm" busy={busy === `verify-${binding.bindingId}`} disabled={!!busy} onClick={() => void verify(binding)} aria-label={`Verify access to ${binding.owner}/${binding.repo}`}>Verify access</Button>}{binding.state === "connected" && <Button variant="ghost" size="sm" disabled={!!busy} onClick={() => setConfirmRevoke(binding.bindingId)} aria-label={`Stop workspace access to ${binding.owner}/${binding.repo}`}>Stop workspace access</Button>}</div>
        </div>
        {binding.state === "revoked" && <Callout tone="warn">{binding.revokedReason ? WHY[binding.revokedReason] : "Source access was revoked."} Reconnect explicitly to authorize new analysis or builds. Previous approvals do not regain authority.</Callout>}
        {binding.nameCurrent === false && <p className="text-[12px] text-ink-mute">Historical grant for repository ID {binding.repositoryId}. This name now belongs to a different connected repository; the previous grant remains revoked.</p>}
        {confirmRevoke === binding.bindingId && <div role="group" aria-label={`Confirm access removal for ${binding.owner}/${binding.repo}`} className="space-y-3 rounded-ctl border border-line p-3"><p className="text-[13px]">Stop this workspace from reading {binding.owner}/{binding.repo}? Projects using this connection will need reconnection before new source analysis or builds. Other repository connections and running applications continue.</p><div className="flex gap-2"><Button variant="danger" autoFocus busy={busy === `revoke-${binding.bindingId}`} disabled={!!busy} onClick={() => void revoke(binding)}>Confirm stop access</Button><Button variant="ghost" disabled={!!busy} onClick={() => setConfirmRevoke(undefined)}>Keep access</Button></div></div>}
      </li>)}</ul>}
      {nextCursor && <Button variant="ghost" busy={busy === "more-connections"} disabled={!!busy} onClick={() => void run("more-connections", () => load(undefined, nextCursor))}>Load more connections</Button>}
    </Card>
    <Card title="Inspect and analyze a repository" subtitle="Select an exact source before Gimbal prepares a deployment proposal.">
      <RepositoryPicker workspaceId={workspaceId} initialBindings={bindings} initialNextCursor={nextCursor} disabled={!!busy} onChange={setSelection}
        onInspection={(inspection: SourceInspection | undefined, reinspect) => setInspected(inspection ? { view: inspection, reinspect } : undefined)} />
      {continueHref && <Link className="mt-4 inline-flex min-h-9 items-center rounded-ctl bg-signal px-3 text-[13px] font-medium text-on-signal" href={continueHref}>Continue with Gimbal</Link>}
    </Card>
    {inspected?.view.plan && <Card title="Deploy plan" subtitle="How Zenith would deploy this commit: services, datastores, variable names and a ready-to-apply plan. Nothing from the repository is run.">
      <InspectionResult result={inspected.view} busy={!!busy} onPickApp={inspected.reinspect} />
    </Card>}
    {inspected?.view.plan?.proposal && <Card title="Apply to project" subtitle="Review the changes, then create a project or replace a project's working copy. Nothing is deployed until you deploy it.">
      <ApplyPlan key={`${inspected.view.commitSha}:${inspected.view.plan.root ?? ""}`} manifest={inspected.view.plan.proposal.manifest}
        source={{ owner: inspected.view.owner, repo: inspected.view.repo, commitSha: inspected.view.commitSha, root: inspected.view.plan.root ?? "" }}
        projects={projects} viewerRole={viewerRole} />
    </Card>}
    {inspected?.view.plan?.needsAppChoice && <Card title="Apply to project"><p className="text-[13px] text-ink-mute">Pick an app in the deploy plan above to get a plan you can apply.</p></Card>}
    <div aria-live="polite">{error && <Callout tone="err">{error}</Callout>}{notice && <p role="status" className="text-[13px] text-ink-mute">{notice}</p>}</div>
  </div>;
}
