"use client";
import Link from "next/link";
import { GitCommitHorizontal } from "lucide-react";
import { buildProjectHref } from "@/components/shell/use-project-href";
import type { RevisionMeta } from "@/components/screens/project-data";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { TimeAgo } from "@/components/ui/time-ago";
import { useEnvironmentHealth } from "@/lib/client/environment-health";
import { recordedDeploymentTarget } from "@/lib/view/recorded-deployment-target";
import { readDisposition } from "@/lib/client/read-recovery";
import type { Deployment, DeploymentStatus, Environment } from "@/lib/domain/types";

const statusLabels: Record<DeploymentStatus, string> = {
  planning: "planning", awaiting_approval: "awaiting approval", applying: "applying",
  verifying: "verifying", succeeded: "succeeded", failed: "failed", rolling_back: "rolling back",
  rolled_back: "rolled back", cancelled: "cancelled",
};
const safeId = (s?: string): s is string => typeof s === "string" && /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(s);
const date = (s?: string): s is string => typeof s === "string"
  && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/.test(s)
  && Number.isFinite(Date.parse(s));

interface Props { recordedPlacement?:import("@/lib/domain/types").RequestedDeploymentPlacement|null;workspaceId?:string; env: Environment; revision?: RevisionMeta; deployment?: Deployment; projectSlug?: string }

/** A saved result, not a current resource or public endpoint. The API currently supports local simulation only. */
export function EnvironmentRecordedState({ recordedPlacement,workspaceId, env, revision, deployment, projectSlug }: Props) {
  const health = useEnvironmentHealth(env.id, env.deployedRevisionId, 0);
  const attempt = deployment?.projectId === env.projectId && deployment.environmentId === env.id
    && safeId(deployment.id) && Object.hasOwn(statusLabels, deployment.status) ? deployment : undefined;
  const revisionNumber = revision && revision.id === env.deployedRevisionId && Number.isSafeInteger(revision.number) && revision.number > 0 ? revision.number : undefined;
  const landed = attempt && attempt.status === "succeeded" && attempt.revisionId === env.deployedRevisionId ? attempt : undefined;
  const original=recordedDeploymentTarget(env,landed,workspaceId,recordedPlacement);
  // Only an explicit, correctly scoped simulation can contribute counts. Never display messages, service names or URLs.
  const snapshot = health.data?.environmentId === env.id && health.data?.revisionId === env.deployedRevisionId ? health.data : undefined;
  const simulated = snapshot?.state === "simulated" && snapshot.simulated && snapshot.source === "local_sandbox";
  const services = simulated ? Object.values(snapshot.services ?? {}) : [];
  const retry = health.error && readDisposition(health.error) === "transient";
  const attemptHref = attempt && safeId(projectSlug) && safeId(env.id) ? buildProjectHref(projectSlug, "deploys/" + encodeURIComponent(attempt.id), {env: env.id}) : undefined;
  const historyHref = !deployment && safeId(projectSlug) && safeId(env.id) ? buildProjectHref(projectSlug, "deploys", {env: env.id}) : undefined;
  const otherLink = landed && attemptHref ? {href: attemptHref, label: "View attempt"} : historyHref ? {href: historyHref, label: "View deployments"} : undefined;
  const linkStyle = "font-medium text-signal-text underline underline-offset-2";
  return <div>
    <h4 className="flex items-center gap-2 text-[13px] font-medium text-ink-mute"><GitCommitHorizontal size={15} aria-hidden/>Recorded deployment</h4>
    <p className="mt-2 text-[13px] text-ink">
      {env.deployedRevisionId ? (revisionNumber ? "Revision " + revisionNumber : "Revision recorded · number unavailable") : "No recorded revision."}
      {landed && date(landed.endedAt) ? <span className="text-ink-mute"> · <TimeAgo iso={landed.endedAt} prefix="recorded"/></span> : null}
    </p>
    {env.deployedRevisionId && <p className="mt-1.5 text-[12.5px] text-ink-mute">{original.state==="recorded"
      ? `Target requested for this run: ${original.label}${original.label!==original.provider ? " ("+original.provider+")" : ""} · ${original.region}.`
      : "Deployment target not recorded here."}</p>}
    {env.deployedRevisionId ? <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[12.5px] text-ink-mute">
      {health.error ? <><span>Runtime health unavailable.</span>{retry && <Button size="sm" variant="quiet" onClick={() => { if (health.reload) void health.reload(); else health.refresh(); }}>Reload health record</Button>}</>
        : health.loading ? <span>Reading health record…</span>
        : simulated ? <><Chip tone="info">Simulated</Chip><span>{services.length ? services.filter(s=>s?.status === "ok").length + "/" + services.length + " services OK in simulation" : "No services in this simulation."}</span></>
        : <span>Runtime health not measured.</span>}
    </div> : null}
    {attempt && !landed && <p className="mt-1.5 text-[12.5px] text-ink-mute">
      Latest deployment attempt: {statusLabels[attempt.status]}.{attemptHref ? <> <Link className={linkStyle} href={attemptHref}>View attempt</Link></> : null}
    </p>}
    {otherLink && <p className="mt-1.5 text-[12.5px]"><Link className={linkStyle} href={otherLink.href}>{otherLink.label}</Link></p>}
  </div>;
}
