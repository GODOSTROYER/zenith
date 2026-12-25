/**
 * Zenith Managed AWS bindings and host names. Expand-only: two new tables, no change to any existing object.
 *
 * `managed_aws_bindings` says which environment may use the shared workload account, and at which version. One row per
 * environment, kept after release so a released environment cannot be bound again under a lower version.
 * `managed_aws_hosts` makes a host name unique across every workspace and never reusable: a released host stays recorded
 * against the environment that had it, so a later environment cannot take over its visitors.
 *
 * NUMBERING: versions must be contiguous, so this takes the next free number; an integrator may renumber it. The SQL text
 * is version-independent, so renumbering does not change the checksum.
 */
export const migration0069ManagedAws = {
  version: 69,
  name: "managed_aws",
  sql: `
create table if not exists platform.managed_aws_bindings (
  workspace_id text not null check (length(workspace_id) between 1 and 128),
  project_id text not null check (length(project_id) between 1 and 128),
  environment_id text not null primary key check (length(environment_id) between 1 and 128),
  managed_target_id text not null check (managed_target_id ~ '^[a-z0-9][a-z0-9-]{0,40}$'),
  account_id text not null check (account_id ~ '^[0-9]{12}$'),
  region text not null check (region ~ '^[a-z]{2}(-[a-z]+)+-[0-9]{1,2}$'),
  binding_version integer not null check (binding_version > 0),
  target_digest text not null check (target_digest ~ '^[0-9a-f]{64}$'),
  resource_key text not null unique check (resource_key ~ '^zmt-[0-9a-f]{20}$'),
  state text not null check (state in ('active','draining','released')),
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  unique (workspace_id, environment_id)
);
create table if not exists platform.managed_aws_hosts (
  host text primary key check (host = lower(host) and length(host) between 4 and 253),
  workspace_id text not null,
  environment_id text not null,
  state text not null check (state in ('claimed','released')),
  claimed_at timestamptz not null default clock_timestamp(),
  released_at timestamptz,
  foreign key (workspace_id, environment_id) references platform.managed_aws_bindings (workspace_id, environment_id),
  check ((state = 'released') = (released_at is not null))
);
create unique index if not exists managed_aws_hosts_one_per_environment on platform.managed_aws_hosts (workspace_id, environment_id) where state = 'claimed';
alter table platform.managed_aws_bindings enable row level security;
alter table platform.managed_aws_hosts enable row level security;
`,
} as const;
