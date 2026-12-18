import type { WorkspaceRole } from "@/lib/domain/roles";

/**
 * An offline rehearsal, not a GitHub adapter. There are no environment reads,
 * credentials, URLs, stores, webhooks, timers, or callbacks to a deploy engine.
 * Fixture provenance is NOT proof of a GitHub signature. A future adapter must
 * authenticate raw deliveries and check live authority before writing anything.
 */
export const GITHUB_STAGING_FIXTURE = Object.freeze({
  workspaceId: "fixture-workspace",
  projectId: "fixture-project",
  appId: 101,
  installationId: 202,
  repositoryId: 303,
  repository: "zenith-fixtures/staging-source",
  branch: "pilot",
  environmentId: "fixture-staging",
  environmentClass: "staging",
} as const);

const scope = GITHUB_STAGING_FIXTURE;
const ref = `refs/heads/${scope.branch}`;
const maxReceipts = 100;

export interface FixtureActor {
  readonly workspaceId: string;
  readonly role: WorkspaceRole;
  readonly githubAppAdmin?: boolean;
}

export const GITHUB_FIXTURE_ADMIN: FixtureActor = Object.freeze({
  workspaceId: scope.workspaceId, role: "admin", githubAppAdmin: true,
});

export interface FixturePush {
  readonly deliveryId: string;
  readonly provenance: "verified-fixture" | "unverified-fixture";
  readonly appId: number;
  readonly installationId: number;
  readonly repositoryId: number;
  readonly ref: string;
  /** Exact Git commit, not a mutable branch reference. Null represents deletion. */
  readonly commit: string | null;
  readonly at: string;
}

export interface FixtureDeployIntent {
  readonly provenance: "local-fixture";
  readonly workspaceId: string;
  readonly projectId: string;
  readonly appId: number;
  readonly installationId: number;
  readonly repositoryId: number;
  readonly ref: string;
  readonly commit: string;
  readonly environmentId: string;
  readonly environmentClass: "staging";
  readonly outcome: "would-queue" | "approval-required";
}

const messages = {
  "automation-off": "Skipped: automatic deployment is off in the fixture.",
  "installation-inactive": "Skipped: the fixture installation is inactive.",
  "wrong-branch": "Skipped: this branch is not mapped to staging.",
  "branch-deleted": "Skipped: this event deleted a branch.",
  "stale-head": "Skipped: this commit is no longer the selected branch head.",
  "already-planned": "Skipped: this exact commit already has a fixture intent.",
  "fixture-failed": "The fixture recorder was unavailable. No intent was recorded.",
  "would-queue": "Would request a staging deployment. Nothing was started.",
  "approval-required": "Would request staging approval. Nothing was approved or started.",
} as const;

type Reason = keyof typeof messages;
type Status = "delivered" | "skipped" | "failed";

export interface FixtureAttempt {
  readonly at: string;
  readonly status: Status;
  readonly reason: Reason;
  readonly message: string;
}

export interface FixtureDelivery {
  readonly provenance: "local-fixture";
  readonly deliveryId: string;
  readonly repository: string;
  readonly ref: string;
  readonly commit: string | null;
  readonly at: string;
  readonly status: Status;
  readonly message: string;
  readonly attempts: readonly FixtureAttempt[];
  readonly intent?: FixtureDeployIntent;
}

type Receipt = { readonly sequence: number; readonly push: FixturePush; readonly delivery: FixtureDelivery };
type Refusal = {
  readonly ok: false;
  readonly reason: "unauthorized" | "app-unavailable" | "install-first" | "scope-mismatch" | "unverified"
    | "invalid-event" | "conflicting-delivery" | "fixture-full" | "not-found" | "not-retryable";
};
type Change = { readonly ok: true; readonly provenance: "local-fixture" } | Refusal;
type Deliver =
  | { readonly ok: true; readonly duplicate: boolean; readonly delivery: FixtureDelivery }
  | Refusal;

const refuse = (reason: Refusal["reason"]): Refusal => ({ ok: false, reason });
const changed = Object.freeze({ ok: true, provenance: "local-fixture" } as const);
const knownRole = (actor: FixtureActor): boolean =>
  actor.workspaceId === scope.workspaceId && ["viewer", "editor", "admin"].includes(actor.role);
const validSha = (sha: string): boolean => /^[0-9a-f]{40}$/.test(sha) && !/^0+$/.test(sha);
const validTime = (at: string): boolean => Number.isFinite(Date.parse(at));

/** Produce deterministic commit identifiers; not a GitHub API. */
export function githubFixtureCommit(index: number): string {
  if (!Number.isSafeInteger(index) || index < 1) throw new Error("Bad fixture commit index.");
  return index.toString(16).padStart(40, "0");
}

/** Only this fixed fixture repo and branch are in scope, even when enabled. */
export function createGithubStagingFixture({
  appAvailable = true,
  approvalRequired = false,
}: { appAvailable?: boolean; approvalRequired?: boolean } = {}) {
  const receipts = new Map<string, Receipt>();
  const plannedCommits = new Set<string>();
  let installed = false;
  let enabled = false;
  let head = githubFixtureCommit(1);

  function attempt(previous: Receipt | undefined, push: FixturePush, at: string, recorderUnavailable: boolean): FixtureDelivery {
    const sha = push.commit;
    let status: Status = "skipped";
    let reason: Reason;
    let intent: FixtureDeployIntent | undefined;
    if (!installed) reason = "installation-inactive";
    else if (!enabled) reason = "automation-off";
    else if (push.ref !== ref) reason = "wrong-branch";
    else if (sha === null) reason = "branch-deleted";
    // Consult the current simulated branch head here, not the head at receipt time.
    else if (sha !== head) reason = "stale-head";
    else if (plannedCommits.has(sha)) reason = "already-planned";
    else if (recorderUnavailable) {
      status = "failed";
      reason = "fixture-failed";
    } else {
      status = "delivered";
      reason = approvalRequired ? "approval-required" : "would-queue";
      intent = Object.freeze({
        provenance: "local-fixture", workspaceId: scope.workspaceId, projectId: scope.projectId,
        appId: scope.appId, installationId: scope.installationId, repositoryId: scope.repositoryId,
        ref, commit: sha, environmentId: scope.environmentId, environmentClass: "staging", outcome: reason,
      });
      plannedCommits.add(sha);
    }
    const result = Object.freeze({ at, status, reason, message: messages[reason] });
    const delivery = Object.freeze({
      provenance: "local-fixture" as const, deliveryId: push.deliveryId, repository: scope.repository,
      ref: push.ref, commit: push.commit, at: push.at, status, message: result.message,
      attempts: Object.freeze([...(previous?.delivery.attempts ?? []), result]),
      ...(intent && { intent }),
    });
    receipts.set(push.deliveryId, { sequence: previous?.sequence ?? receipts.size + 1, push, delivery });
    return delivery;
  }

  return {
    /** github.installation: workspace members can read only the single fixture repository. */
    installation(actor: FixtureActor) {
      if (!knownRole(actor)) return null;
      return {
        provenance: "local-fixture" as const,
        appAvailable,
        active: installed,
        repository: installed ? scope.repository : null,
      };
    },
    /** github.beginAuthorization: no external redirect or installation. */
    beginAuthorization(actor: FixtureActor): Change {
      if (!knownRole(actor) || actor.role !== "admin" || !actor.githubAppAdmin) return refuse("unauthorized");
      if (!appAvailable) return refuse("app-unavailable");
      installed = true;
      return changed;
    },
    /** sources.autoDeploy: default-off and scoped to the fixture staging destination. */
    autoDeploy(actor: FixtureActor) {
      return knownRole(actor) ? { provenance: "local-fixture" as const, enabled, branch: scope.branch, environmentClass: scope.environmentClass } : null;
    },
    /** sources.setAutoDeploy: a staging-only local preference, never live settings. */
    setAutoDeploy(actor: FixtureActor, requested: { enabled: boolean; branch: string; environmentId: string; environmentClass: string }): Change {
      if (!knownRole(actor) || actor.role !== "admin") return refuse("unauthorized");
      if (requested.branch !== scope.branch || requested.environmentId !== scope.environmentId || requested.environmentClass !== "staging")
        return refuse("scope-mismatch");
      if (!installed && requested.enabled) return refuse("install-first");
      enabled = requested.enabled;
      return changed;
    },
    /** Harness-only: emulate a fresh branch read without using a provider. */
    setFixtureBranchHead(commit: string): void {
      if (!validSha(commit)) throw new Error("Bad fixture branch head.");
      head = commit;
    },
    /** Harness-only: model loss of installation authorization. */
    suspendFixtureInstallation(): void {
      installed = false;
      enabled = false;
    },
    /** Only fixture events: provenance and immutable identity gate all receipt storage. */
    receiveFixturePush(event: FixturePush, { recorderUnavailable = false }: { recorderUnavailable?: boolean } = {}): Deliver {
      if (event.provenance !== "verified-fixture") return refuse("unverified");
      if (event.appId !== scope.appId || event.installationId !== scope.installationId || event.repositoryId !== scope.repositoryId)
        return refuse("scope-mismatch");
      if (!/^[a-z0-9-]{1,80}$/i.test(event.deliveryId) || !event.ref.startsWith("refs/heads/")
        || event.ref === "refs/heads/" || event.ref.length > 255 || !validTime(event.at)
        || (event.commit !== null && !validSha(event.commit))) return refuse("invalid-event");
      const previous = receipts.get(event.deliveryId);
      if (previous) {
        if (previous.push.ref !== event.ref || previous.push.commit !== event.commit)
          return refuse("conflicting-delivery");
        return { ok: true, duplicate: true, delivery: previous.delivery };
      }
      if (receipts.size >= maxReceipts) return refuse("fixture-full");
      const delivery = attempt(undefined, Object.freeze({ ...event }), event.at, recorderUnavailable);
      return { ok: true, duplicate: false, delivery };
    },
    /** sources.pushes: newest-first with stable cursor and optional status. */
    pushes(actor: FixtureActor, { status, cursor, limit = 25 }: { status?: Status; cursor?: number; limit?: number } = {}) {
      if (!knownRole(actor)) return null;
      const before = typeof cursor === "number" && Number.isSafeInteger(cursor) && cursor > 0 ? cursor : Infinity;
      const count = Number.isSafeInteger(limit) ? Math.max(1, Math.min(limit, 50)) : 25;
      const matching = [...receipts.values()].reverse().filter(({ sequence, delivery }) =>
        sequence < before && (!status || status === delivery.status));
      const page = matching.slice(0, count);
      return {
        provenance: "local-fixture" as const,
        pushes: page.map(({ delivery }) => delivery),
        ...(matching.length > count && { nextCursor: page.at(-1)?.sequence }),
      };
    },
    /** sources.delivery: the exact receipt with its recorded attempts, never invented. */
    delivery(actor: FixtureActor, deliveryId: string): FixtureDelivery | null {
      return knownRole(actor) ? receipts.get(deliveryId)?.delivery ?? null : null;
    },
    /** sources.retryDelivery: no network redelivery; re-evaluate the already recorded push. */
    retryDelivery(actor: FixtureActor, deliveryId: string, at: string): Deliver {
      if (!knownRole(actor) || actor.role === "viewer") return refuse("unauthorized");
      if (!validTime(at)) return refuse("invalid-event");
      const previous = receipts.get(deliveryId);
      if (!previous) return refuse("not-found");
      if (previous.delivery.status !== "failed") return refuse("not-retryable");
      return { ok: true, duplicate: false, delivery: attempt(previous, previous.push, at, false) };
    },
  };
}
