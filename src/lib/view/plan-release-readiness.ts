/**
 * 49 Deployment readiness — pure view models (no React, no fetch).
 *
 * The release check list is composed here from what is REAL today, each check
 * carrying the source it came from:
 *
 * - the deploy plan (`deploy.plan`, read-only): `blocked` → a blocker; advisory
 *   `warnings` → attention (validation warnings it repeats are dropped, they
 *   come from `workingIssues` below);
 * - manifest validation (`ProjectPayload.workingIssues`);
 * - security findings (`ProjectPayload.findings`, open, this environment or project-wide);
 * - secret presence: `vault:` references in the working manifest vs `GET /api/secrets`;
 * - drift on the target (`GET /api/environments/[id]/drift`);
 * - the environment budget (policy + the plan's own budget warning);
 * - the hosting connection and provider availability (bootstrap).
 *
 * No fallback sample can turn a missing observation into a passing check.
 */
import type { ActionPlan } from "@/lib/actions/core";
import type { Changeset, Environment, SecurityFinding } from "@/lib/domain/types";
import type { ValidationIssue } from "@/lib/domain/graph";
import type { WorkspaceRole } from "@/lib/domain/roles";
import type { DriftItem } from "@/lib/drift";
import type { ReadinessCheck, ReadinessKind } from "@/lib/stubs/readiness";
import { groupChangeItems, type ChangeGroup } from "./changes";
import { estimateDelta, money, type EstimateDelta } from "./cost";
import type { ManifestGraph } from "./manifest-shape";
import { serviceKindOf } from "./service-kind";

/* --------------------------------- checks --------------------------------- */

import { reviewValue } from "./plan-release-redaction";

export type CheckStatus = "pass" | "attention" | "blocker";

export interface ReleaseCheck {
  id: string;
  kind: ReadinessKind | "plan";
  status: CheckStatus;
  /** "Missing API secret" */
  title: string;
  /** "The API needs APP_TOKEN to start." */
  detail: string;
  /** where the verdict came from — shown with the check */
  source: string;
  /** a screen that resolves it: "Fix" → Variables tab, "Review" → drift */
  fix?: { label: string; href: string };
}

/** What a drift read answered, in the three shapes the screen can meet. */
export type DriftState =
  | { status: "ok"; simulated: boolean; items: Pick<DriftItem, "nodeId" | "nodeName" | "detail" | "kind">[] }
  | { status: "not_deployed" }
  | { status: "error"; message: string };

export type SecretsState =
  | { status: "ok"; configured: boolean; refs: string[] }
  | { status: "error"; message: string };

export interface ConnectionState {
  /** connection label ("Zenith Sandbox"); undefined when the env names no known connection */
  label?: string;
  status?: string;
  providerName?: string;
  availability?: "available" | "preview" | "planned";
}

/** URLs the checks link to — built by the screen with `useProjectHref`, so `?env=` survives. */
export interface CheckLinks {
  variables: (serviceId: string) => string;
  service: (nodeId: string) => string;
  drift: string;
  manifest: string;
  security: string;
  budget: string;
  cloudAccounts: string;
}

export interface SecretReference {
  /** "vault:APP_TOKEN" */
  ref: string;
  /** "APP_TOKEN" — the env var key the service reads */
  key: string;
  serviceId: string;
  serviceName: string;
}

/** Every `vault:` reference in the manifest's service env, one per (service, ref). */
export function vaultReferences(manifest: Pick<ManifestGraph, "services">): SecretReference[] {
  const out: SecretReference[] = [];
  for (const s of manifest.services)
    for (const e of s.env ?? [])
      if (e.secretRef?.startsWith("vault:")) out.push({ ref: e.secretRef, key: e.key, serviceId: s.id, serviceName: s.name });
  return out;
}

const issueLine = (i: Pick<ValidationIssue, "message" | "fix">) => `${i.message}${i.fix ? ` ${i.fix}` : ""}`;

export interface ComposeInput {
  envName: string;
  plan: Pick<ActionPlan, "blocked" | "warnings">;
  workingIssues: ValidationIssue[];
  findings: Pick<SecurityFinding, "id" | "environmentId" | "severity" | "title" | "detail" | "status">[];
  environmentId: string;
  manifest: ManifestGraph;
  secrets: SecretsState;
  drift: DriftState;
  budgetUsdMonthly?: number;
  projectedMonthlyUsd?: number;
  connection: ConnectionState;
  links: CheckLinks;
}

/** The release check list, blockers first, then attention, then passes (stable within each). */
export function composeReadinessChecks(input: ComposeInput): ReleaseCheck[] {
  const checks: ReleaseCheck[] = [];
  const { links, envName } = input;

  // 1. Deploy plan: the server's own refusal leads.
  if (input.plan.blocked)
    checks.push({
      id: "plan:blocked",
      kind: "plan",
      status: "blocker",
      title: "Deployment would be refused",
      detail: input.plan.blocked,
      source: "Deployment plan",
    });

  // 2. Manifest validation.
  const errors = input.workingIssues.filter((i) => i.level === "error");
  const warns = input.workingIssues.filter((i) => i.level === "warning");
  input.workingIssues.forEach((issue, n) =>
    checks.push({
      id: `validation:${n}`,
      kind: "validation",
      status: issue.level === "error" ? "blocker" : "attention",
      title: issue.level === "error" ? "Manifest problem" : "Manifest warning",
      detail: issueLine(issue),
      source: "Manifest validation",
      fix: issue.nodeId
        ? { label: "Fix", href: links.service(issue.nodeId) }
        : { label: "Review", href: links.manifest },
    })
  );
  if (errors.length === 0 && warns.length === 0)
    checks.push({
      id: "validation",
      kind: "validation",
      status: "pass",
      title: "Manifest is valid",
      detail: "Every service and connection is complete.",
      source: "Manifest validation",
    });

  // 3. Plan warnings the validation list does not already show.
  const validationLines = new Set(warns.map(issueLine));
  let budgetWarned = false;
  input.plan.warnings
    .filter((w) => !validationLines.has(w))
    .forEach((w, n) => {
      const budget = /budget/i.test(w);
      if (budget) budgetWarned = true;
      checks.push({
        id: budget ? "budget" : `plan:warning:${n}`,
        kind: budget ? "budget" : "plan",
        status: "attention",
        title: budget ? "Over budget" : "Plan warning",
        detail: w,
        source: "Deployment plan",
        ...(budget ? { fix: { label: "Review", href: links.budget } } : {}),
      });
    });
  if (!budgetWarned && input.budgetUsdMonthly !== undefined) {
    const estimate = input.projectedMonthlyUsd;
    const known = typeof estimate === "number" && Number.isFinite(estimate);
    const within = known && estimate <= input.budgetUsdMonthly;
    checks.push({
      id: "budget",
      kind: "budget",
      status: within ? "pass" : "attention",
      title: !known ? "Budget estimate unavailable" : within ? "Within budget" : "Estimated over budget",
      detail: !known ? "Zenith cannot compare this draft with the budget without a current estimate." :
        `Estimated ${money(estimate, { perMonth: true })} against ${envName}'s ${money(input.budgetUsdMonthly, { perMonth: true })} budget.`,
      source: "Environment budget",
      ...(within ? {} : { fix: { label: "Review", href: links.budget } }),
    });
  }

  // 4. Security findings.
  const open = input.findings.filter(
    (f) => f.status === "open" && (!f.environmentId || f.environmentId === input.environmentId)
  );
  for (const f of open)
    checks.push({
      id: `security:${f.id}`,
      kind: "security",
      status: "attention",
      title: sentenceCase(f.title),
      detail: f.detail,
      source: "Security report",
      fix: { label: "Review", href: links.security },
    });
  if (open.length === 0)
    checks.push({
      id: "security",
      kind: "security",
      status: "pass",
      title: "No open security findings",
      detail: `The security report has nothing open for ${envName}.`,
      source: "Security report",
    });

  // 5. Secret presence.
  const refs = vaultReferences(input.manifest);
  if (input.secrets.status === "error") {
    if (refs.length > 0)
      checks.push({
        id: "secret:unknown",
        kind: "secret",
        status: "attention",
        title: "Couldn't check secrets",
        detail: input.secrets.message,
        source: "Secret store",
      });
  } else {
    const present = new Set(input.secrets.refs);
    const missing = refs.filter((r) => !present.has(r.ref));
    for (const m of missing)
      checks.push({
        id: `secret:${m.serviceId}:${m.ref}`,
        kind: "secret",
        status: "attention",
        title: `Missing ${m.serviceName} secret`,
        detail: input.secrets.configured
          ? `${m.serviceName} needs ${m.key} to start.`
          : `${m.serviceName} needs ${m.key} to start, and the secret store isn't set up on this server.`,
        source: "Checked against the secret store",
        fix: { label: "Fix", href: links.variables(m.serviceId) },
      });
    if (missing.length === 0)
      checks.push({
        id: "secret",
        kind: "secret",
        status: "pass",
        title: refs.length ? "Secrets are set" : "No stored secrets needed",
        detail: refs.length
          ? `All ${refs.length} secret reference${refs.length === 1 ? "" : "s"} exist in the secret store.`
          : "No service reads a value from Zenith's secret store.",
        source: "Checked against the secret store",
      });
  }

  // 6. Drift on the target.
  if (input.drift.status === "ok") {
    const tag = input.drift.simulated ? " (simulated)" : "";
    for (const item of input.drift.items)
      checks.push({
        id: `drift:${item.nodeId || item.nodeName}:${item.kind}`,
        kind: "drift",
        status: "attention",
        title: `${item.nodeName} changed outside Zenith`,
        detail: item.detail,
        source: `Drift check on ${envName}${tag}`,
        fix: { label: "Review", href: links.drift },
      });
    if (input.drift.items.length === 0)
      checks.push({
        id: "drift",
        kind: "drift",
        status: "pass",
        title: "No drift",
        detail: `${envName} matches its deployed revision.`,
        source: `Drift check on ${envName}${tag}`,
      });
  } else if (input.drift.status === "not_deployed") {
    checks.push({
      id: "drift",
      kind: "drift",
      status: "pass",
      title: "Nothing deployed yet",
      detail: `${envName} has never been deployed, so nothing can have drifted.`,
      source: "Drift check",
    });
  } else {
    checks.push({
      id: "drift:unknown",
      kind: "drift",
      status: "attention",
      title: "Couldn't check drift",
      detail: input.drift.message,
      source: "Drift check",
      fix: { label: "Review", href: links.drift },
    });
  }

  // 7. Hosting connection and provider.
  const c = input.connection;
  if (!c.label)
    checks.push({
      id: "connection",
      kind: "connection",
      status: "blocker",
      title: "No hosting account",
      detail: `${envName} is not connected to a hosting account.`,
      source: "Cloud accounts",
      fix: { label: "Fix", href: links.cloudAccounts },
    });
  else if (c.availability === "planned")
    checks.push({
      id: "provider",
      kind: "provider",
      status: "blocker",
      title: `${c.providerName ?? c.label} isn't available yet`,
      detail: "Deployments to this provider are planned, not available.",
      source: "Provider availability",
      fix: { label: "Fix", href: links.cloudAccounts },
    });
  else if (c.status && c.status !== "healthy")
    checks.push({
      id: "connection",
      kind: "connection",
      status: "attention",
      title: "Hosting account needs attention",
      detail: `${c.label} last reported “${c.status}”.`,
      source: "Cloud accounts",
      fix: { label: "Review", href: links.cloudAccounts },
    });
  else
    checks.push({
      id: "connection",
      kind: "connection",
      status: "pass",
      title: "Hosting account connected",
      detail:
        c.availability === "preview"
          ? `${c.label} is connected. ${c.providerName ?? "This provider"} is in preview.`
          : `${c.label} is connected.`,
      source: "Cloud accounts",
    });

  const rank: Record<CheckStatus, number> = { blocker: 0, attention: 1, pass: 2 };
  return checks
    .map((check, i) => ({ check, i }))
    .sort((a, b) => rank[a.check.status] - rank[b.check.status] || a.i - b.i)
    .map((x) => x.check);
}

const COMPOSED_KINDS: ReadonlySet<string> = new Set([
  "secret", "drift", "validation", "security", "budget", "connection", "provider",
]);

/** Stub checks whose kind the composition above cannot derive — today none. */
export function stubOnlyChecks(stub: readonly ReadinessCheck[]): ReadinessCheck[] {
  return stub.filter((c) => !COMPOSED_KINDS.has(c.kind));
}

function sentenceCase(s: string): string {
  return s ? s[0].toUpperCase() + s.slice(1) : s;
}

export interface CheckSummary {
  blockers: number;
  attention: number;
  passed: number;
  /** "2 checks need attention", "All checks passed" */
  heading: string;
}

export function summarizeChecks(checks: readonly Pick<ReleaseCheck, "status">[]): CheckSummary {
  const blockers = checks.filter((c) => c.status === "blocker").length;
  const attention = checks.filter((c) => c.status === "attention").length;
  const passed = checks.length - blockers - attention;
  const open = blockers + attention;
  return {
    blockers,
    attention,
    passed,
    heading: open === 0 ? "All checks passed" : `${open} check${open === 1 ? "" : "s"} need${open === 1 ? "s" : ""} attention`,
  };
}

/* ------------------------------ release CTA ------------------------------- */

export type ReleaseCta =
  | { kind: "deploy" }
  | { kind: "request" }
  | { kind: "resolve"; reason: string }
  | { kind: "nothing"; reason: string }
  | { kind: "restricted"; reason: string };

const REACH: Record<WorkspaceRole, number> = { viewer: 0, editor: 1, admin: 2 };

/**
 * The aside's primary button. Order matters: a viewer never sees a deploy verb;
 * no changes on a deployed environment means nothing to ship; a blocker
 * disables; then the plan decides between Deploy and Request approval.
 */
export function releaseCta(input: {
  role: WorkspaceRole | null | undefined;
  /** `plan.requiredRole` (deploy.apply → editor) */
  requiredRole?: WorkspaceRole;
  requiresApproval: boolean;
  changeCount: number;
  deployed: boolean;
  blockers: number;
}): ReleaseCta {
  const required = input.requiredRole ?? "editor";
  if (input.role && REACH[input.role] < REACH[required])
    return {
      kind: "restricted",
      reason: `Deploying needs the ${required === "editor" ? "Developer" : "Admin"} role. You can view this release.`,
    };
  if (input.changeCount === 0 && input.deployed)
    return { kind: "nothing", reason: "Nothing to deploy — this environment already runs the draft." };
  if (input.blockers > 0) return { kind: "resolve", reason: "Resolve the blocking checks first." };
  return input.requiresApproval ? { kind: "request" } : { kind: "deploy" };
}

/** "You can deploy to Production." — from the caller's real role and the env policy, plus named members when known. */
export function deployersLine(input: {
  envName: string;
  approvalRequired: boolean;
  role: WorkspaceRole | null | undefined;
  members: { id: string; name: string; role: WorkspaceRole }[];
  viewerId?: string;
}): string {
  const { envName, approvalRequired, role } = input;
  const others = input.members.filter((m) => m.id !== input.viewerId);
  const approvers = others.filter((m) => m.role === "admin").map((m) => shortName(m.name));
  const deployers = others.filter((m) => m.role === "admin" || m.role === "editor").map((m) => shortName(m.name));
  const list = (names: string[]) => (names.length <= 2 ? names.join(" and ") : `${names.slice(0, 2).join(", ")} and ${names.length - 2} more`);
  if (!role || role === "viewer") {
    if (approvalRequired) return approvers.length ? `${list(approvers)} can approve releases to ${envName}.` : `A workspace admin can approve releases to ${envName}.`;
    return deployers.length ? `${list(deployers)} can deploy to ${envName}.` : `Developers and admins can deploy to ${envName}.`;
  }
  if (approvalRequired)
    return approvers.length
      ? `${envName} needs approval. ${list(approvers)} can approve.`
      : `${envName} needs approval from a workspace admin.`;
  return `You can deploy to ${envName}.`;
}

/** "Arnav Bose" → "Arnav B." */
export function shortName(name: string): string {
  const parts = name.trim().split(/\s+/);
  return parts.length > 1 ? `${parts[0]} ${parts[parts.length - 1][0]}.` : name.trim();
}

/* ------------------------------ release plan ------------------------------ */

export interface ReleaseRow {
  key: string;
  nodeId: string;
  op: ChangeGroup["op"];
  /** "web", "postgres", "Shared networking" */
  name: string;
  /** "New website", "Updated API service", "Removed database" */
  what: string;
  /** right of the arrow: technology ("Node.js") or the size tier ("Standard size"); null when unknown */
  target: string | null;
  mark: ReturnType<typeof serviceKindOf>["mark"] | null;
  /** "$12/mo" (node estimate after the change) or "−$6/mo" (a removal) */
  price: string;
  group: ChangeGroup;
}

const OP_WORD = { create: "New", update: "Updated", delete: "Removed" } as const;
const TIER: Record<string, string> = { nano: "Nano size", small: "Small size", standard: "Standard size", performance: "Performance size" };

export function releaseRows(
  changeset: Pick<Changeset, "items" | "cost">,
  manifests: { working: ManifestGraph; deployed?: ManifestGraph }
): ReleaseRow[] {
  return groupChangeItems(changeset, manifests).map((g) => {
    const m = g.op === "delete" ? (manifests.deployed ?? manifests.working) : manifests.working;
    const node =
      m.services.find((s) => s.id === g.nodeId) ?? m.resources.find((r) => r.id === g.nodeId);
    const kind = node ? serviceKindOf(m, g.nodeId) : null;
    const head = g.items[0];
    const perNode = changeset.cost?.perNodeMonthlyUsd[g.nodeId];
    const price =
      g.op === "delete" || perNode === undefined
        ? money(g.costDeltaUsd, { perMonth: true, sign: true })
        : money(perNode, { perMonth: true });
    return {
      key: g.key,
      nodeId: g.nodeId,
      op: g.op,
      name: node ? node.name : g.nodeType === "manifest" ? head.nodeName : g.title,
      what: node && kind ? `${OP_WORD[g.op]} ${kind.label.toLowerCase()}` : g.subtitle,
      target: kind?.technology ?? (node?.size ? (TIER[node.size] ?? null) : null),
      mark: kind?.mark ?? null,
      price,
      group: g,
    };
  });
}

export interface RevisionStep {
  /** the live revision number, or null when the environment was never deployed */
  current: number | null;
  next: number;
  /** "Revision 2 → Revision 3" / "First release · Revision 4" */
  label: string;
}

/** Same rule as deploy.apply: next = highest revision number in the project + 1. */
export function revisionStep(
  env: Pick<Environment, "deployedRevisionId">,
  revisions: readonly { id: string; number: number }[]
): RevisionStep {
  const next = revisions.reduce((max, r) => Math.max(max, r.number), 0) + 1;
  const live = env.deployedRevisionId ? revisions.find((r) => r.id === env.deployedRevisionId) : undefined;
  const current = live?.number ?? null;
  return {
    current,
    next,
    label: current === null ? `First release · Revision ${next}` : `Revision ${current} → Revision ${next}`,
  };
}

export interface ReleaseEstimate extends EstimateDelta {
  current: string;
  change: string;
  after: string;
  changeTone: "increase" | "decrease" | "neutral";
}

export function releaseEstimate(changeset: Pick<Changeset, "projectedMonthlyUsd" | "totalCostDeltaUsd" | "cost">): ReleaseEstimate {
  const d = estimateDelta(changeset);
  return {
    ...d,
    current: money(d.currentUsd, { perMonth: true }),
    change: money(d.deltaUsd, { perMonth: true, sign: true }),
    after: money(d.afterUsd, { perMonth: true }),
    changeTone: d.deltaUsd > 0.005 ? "increase" : d.deltaUsd < -0.005 ? "decrease" : "neutral",
  };
}

/** "Zenith Sandbox · local-1" — the provider and the environment region's own label, never a guessed cloud region. */
export function hostingLine(
  env: Pick<Environment, "region" | "connectionId">,
  connections: readonly { id: string; provider: string; label: string }[],
  providers: readonly { id: string; displayName: string; regions: { id: string; label: string }[] }[]
): string | null {
  const conn = connections.find((c) => c.id === env.connectionId);
  if (!conn) return null;
  const provider = providers.find((p) => p.id === conn.provider);
  const region = provider?.regions.find((r) => r.id === env.region)?.label ?? env.region;
  return `${provider?.displayName ?? conn.label} · ${region}`;
}

/** The commit row on 49s3: only a commit the project really recorded (a GitHub-analysis import). */
export function knownSourceCommit(origin: { type: string; source?: string; commitSha?: string; repository?: string } | undefined) {
  if (origin?.type === "import" && origin.source === "github-analysis" && origin.commitSha)
    return { sha: origin.commitSha.slice(0, 7), repository: origin.repository };
  return null;
}

/** `?env=` for a drift read: never-deployed environments have nothing to compare. */
export function driftUrl(env: Pick<Environment, "id" | "deployedRevisionId">): string | null {
  return env.deployedRevisionId ? `/api/environments/${encodeURIComponent(env.id)}/drift` : null;
}

/** A ChangeItem field value as text: "—" for nothing, JSON for objects, never a secret (manifests hold refs only). */
export function fieldText(value: unknown, field = ""): string {
  value = reviewValue(value, field);
  if (value === undefined || value === null || value === "") return "—";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}
