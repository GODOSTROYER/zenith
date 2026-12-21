/**
 * Integration-test harness. Uses a disposable SQLite database and a synthetic worker
 * journal. Never import this from app/runtime code or apply its schema to the product DB.
 */
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

const LEASE_MS = 1_000;
const RETRY_MS = 250;
const MAX_ATTEMPTS = 3;

type Terminal = "succeeded" | "failed" | "cancelled";
type WorkerState = "running" | Terminal;
type State = "staged" | "claimed" | "delivery_unknown" | WorkerState;
interface Review {
  workspace: string;
  project: string;
  environment: string;
  receipt: string;
  sourceDigest: string;
}
interface View extends Review {
  mode: "local-rehearsal";
  id: string;
  operation_id: string;
  state: State;
  attempt: number;
  worker: string | null;
  lease_until: number | null;
  available_at: number;
  cancel_requested: 0 | 1;
}
type Claim = Pick<View, "mode" | "workspace" | "id" | "operation_id" | "attempt"> & { worker: string };
type Stage = { status: "staged" | "existing"; intent: View } | { status: "review_conflict" | "environment_busy" };

const setup = `
  create table if not exists rehearsal_intents (
    mode text not null default 'local-rehearsal' check (mode = 'local-rehearsal'),
    id text primary key, operation_id text not null unique,
    workspace text not null, project text not null, environment text not null, receipt text not null,
    sourceDigest text not null,
    state text not null default 'staged'
      check (state in ('staged', 'claimed', 'delivery_unknown', 'running', 'succeeded', 'failed', 'cancelled')),
    attempt integer not null default 0, worker text, lease_until integer, available_at integer not null,
    cancel_requested integer not null default 0 check (cancel_requested in (0, 1)),
    unique (workspace, project, environment, receipt)
  );
  create unique index if not exists rehearsal_active_environment
    on rehearsal_intents (workspace, project, environment)
    where state in ('staged', 'claimed', 'delivery_unknown', 'running');
  create table if not exists rehearsal_worker_observation (
    operation_id text primary key, workspace text not null, intent_id text not null,
    attempt integer not null, worker text not null,
    state text not null check (state in ('running', 'succeeded', 'failed', 'cancelled'))
  );
`;
const fence = "workspace = ? and id = ? and operation_id = ? and attempt = ? and worker = ?";
function claimKey(c: Claim): [string, string, string, number, string] {
  if (c.mode !== "local-rehearsal") throw new Error("Not a simulated claim");
  return [c.workspace, c.id, c.operation_id, c.attempt, c.worker];
}

class DeploymentRehearsalConnection {
  private readonly db: DatabaseSync;
  constructor(filename: string, private readonly clock: () => number) {
    this.db = new DatabaseSync(filename);
    this.db.exec(setup);
  }
  close(): void { this.db.close(); }

  private now(): number {
    const now = this.clock();
    if (!Number.isSafeInteger(now) || now < 0 || now > Number.MAX_SAFE_INTEGER - LEASE_MS)
      throw new Error("Invalid rehearsal time");
    return now;
  }

  read(workspace: string, id: string): View | undefined {
    return this.db.prepare("select * from rehearsal_intents where workspace = ? and id = ?").get(workspace, id) as unknown as View | undefined;
  }

  stage(r: Review): Stage {
    const keys = [r.workspace, r.project, r.environment, r.receipt] as const;
    if (!keys.slice(0, 3).every(k => /^[a-z0-9_-]{1,64}$/i.test(k)) || ![r.receipt, r.sourceDigest].every(d => /^[a-f0-9]{64}$/.test(d)))
      throw new Error("Invalid fixture review");
    const id = `rehearsal-${randomUUID()}`;
    const written = this.db.prepare(`
      insert into rehearsal_intents (id, operation_id, workspace, project, environment, receipt, sourceDigest, available_at)
      values (?, ?, ?, ?, ?, ?, ?, ?) on conflict do nothing
    `).run(id, `fixture:${id}`, ...keys, r.sourceDigest, this.now());
    const row = this.db.prepare(`
      select * from rehearsal_intents where workspace = ? and project = ? and environment = ? and receipt = ?
    `).get(...keys) as unknown as View | undefined;
    // A row is never deleted. If this insert collided on the active environment rather than receipt,
    // require another explicit resubmission; do not replay a different deployment on the caller's behalf.
    if (!row) return { status: "environment_busy" };
    if (row.sourceDigest !== r.sourceDigest) return { status: "review_conflict" };
    return { status: written.changes ? "staged" : "existing", intent: row };
  }

  claim(workspace: string, worker: string): Claim | undefined {
    const now = this.now();
    const r = this.db.prepare(`
      update rehearsal_intents
      set state = 'claimed', attempt = attempt + 1, worker = ?, lease_until = ?
      where id = (
        select id from rehearsal_intents
        where workspace = ? and state = 'staged' and available_at <= ? and attempt < ?
        order by available_at, rowid limit 1
      )
      returning mode, workspace, id, operation_id, attempt, worker
    `).get(worker, now + LEASE_MS, workspace, now, MAX_ATTEMPTS);
    return r as unknown as Claim | undefined;
  }

  /** Only an unexpired owner can close a known pre-delivery attempt. */
  retryUnsent(c: Claim): boolean {
    const now = this.now();
    return this.db.prepare(`
      update rehearsal_intents
      set state = case when attempt < ? then 'staged' else 'failed' end,
          worker = null, lease_until = null, available_at = ? + ? * attempt
      where ${fence} and state = 'claimed' and lease_until > ?
    `).run(MAX_ATTEMPTS, now, RETRY_MS, ...claimKey(c), now).changes === 1;
  }

  reapUnsent(workspace: string): number {
    const now = this.now();
    return Number(this.db.prepare(`
      update rehearsal_intents
      set state = case when attempt < ? then 'staged' else 'failed' end,
          worker = null, lease_until = null, available_at = ? + ? * attempt
      where workspace = ? and state = 'claimed' and lease_until <= ?
    `).run(MAX_ATTEMPTS, now, RETRY_MS, workspace, now).changes);
  }

  /** Durable uncertain boundary. A second begin, stale lease, or previous cancel always refuses. */
  beginHandoff(c: Claim): boolean {
    return this.db.prepare(`
      update rehearsal_intents set state = 'delivery_unknown'
      where ${fence} and state = 'claimed' and lease_until > ?
    `).run(...claimKey(c), this.now()).changes === 1;
  }

  /** Fakes a worker-side acceptance, with no provider, network, credentials, or request payload. */
  recordFixtureAcceptance(c: Claim): boolean {
    return this.db.prepare(`
      insert into rehearsal_worker_observation (operation_id, workspace, intent_id, attempt, worker, state)
      select operation_id, workspace, id, attempt, worker, 'running' from rehearsal_intents
      where ${fence} and state = 'delivery_unknown'
      on conflict (operation_id) do nothing
    `).run(...claimKey(c)).changes === 1;
  }

  /** Accept a fixture terminal observation once. No unaccepted, foreign, or conflicting observation settles. */
  recordFixtureOutcome(c: Claim, result: Terminal): boolean {
    return this.db.prepare(`
      update rehearsal_worker_observation set state = ?
      where workspace = ? and intent_id = ? and operation_id = ? and attempt = ? and worker = ? and state = 'running'
        and (? <> 'cancelled' or exists (
          select 1 from rehearsal_intents
          where workspace = rehearsal_worker_observation.workspace
            and id = rehearsal_worker_observation.intent_id and cancel_requested = 1
        ))
    `).run(result, ...claimKey(c), result).changes === 1;
  }

  reconcile(workspace: string, id: string): View | undefined {
    this.db.prepare(`
      update rehearsal_intents as i set state = o.state, lease_until = null
      from rehearsal_worker_observation as o
      where i.workspace = ? and i.id = ? and i.state in ('delivery_unknown', 'running')
        and o.workspace = i.workspace and o.intent_id = i.id
        and o.operation_id = i.operation_id and o.attempt = i.attempt and o.worker = i.worker
    `).run(workspace, id);
    // No observation is NOT proof of no delivery. This continues holding the environment.
    return this.read(workspace, id);
  }

  cancel(workspace: string, id: string): View | undefined {
    this.db.prepare(`
      update rehearsal_intents set cancel_requested = 1,
        state = case when state in ('staged', 'claimed') then 'cancelled' else state end,
        lease_until = case when state in ('staged', 'claimed') then null else lease_until end
      where workspace = ? and id = ? and state in ('staged', 'claimed', 'delivery_unknown', 'running')
    `).run(workspace, id);
    return this.read(workspace, id);
  }
}

/** All handles share one private fixture DB; disconnect and reopen to rehearse a lost response. */
export function createDeploymentRehearsal(clock: () => number) {
  const directory = mkdtempSync(join(tmpdir(), "zenith-queue-rehearsal-"));
  const filename = join(directory, "fixture.sqlite");
  const connections = new Set<DeploymentRehearsalConnection>();
  let closed = false;
  return {
    connect() {
      if (closed) throw new Error("Fixture is closed");
      const connection = new DeploymentRehearsalConnection(filename, clock);
      connections.add(connection);
      return connection;
    },
    disconnect(connection: DeploymentRehearsalConnection) {
      if (connections.delete(connection)) connection.close();
    },
    close() {
      if (closed) return;
      closed = true;
      for (const connection of connections) connection.close();
      connections.clear();
      rmSync(directory, { recursive: true, force: true });
    },
  };
}
