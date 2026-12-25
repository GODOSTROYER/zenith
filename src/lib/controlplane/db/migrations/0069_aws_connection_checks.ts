/**
 * Proof that an AWS connection was checked, kept per exact connection config. Expand-only: one new table, no change to
 * any existing table, function or grant.
 *
 * One row per (connection, config digest, kind). A changed config has a different digest and therefore no proof, and a
 * rotation candidate can be proven before it is promoted. `kind = 'trust'` says the roles accept only this connection;
 * `kind = 'deploy_permissions'` says what the deploy role may do. No row means unknown, and unknown never deploys, so
 * connections verified before this table existed must be verified again before their next deploy.
 *
 * Rows hold identifiers and fixed vocabulary only: never credentials, tokens or provider error text.
 *
 * NUMBERING: versions must be contiguous, so this takes the next free number; an integrator may renumber it. The SQL
 * text is version-independent, so renumbering does not change the checksum.
 */
export const migration0069AwsConnectionChecks = {
  version: 69,
  name: "aws_connection_checks",
  sql: `
create table if not exists platform.aws_connection_checks (
  workspace_id text not null,
  connection_id text not null,
  config_digest text not null check (config_digest ~ '^[0-9a-f]{64}$'),
  kind text not null check (kind in ('trust','deploy_permissions')),
  outcome text not null check (outcome in ('passed','failed','inconclusive')),
  check_version integer not null check (check_version > 0),
  policy_version text check (policy_version is null or length(policy_version) between 1 and 200),
  detail jsonb not null default '{}'::jsonb check (jsonb_typeof(detail) = 'object'),
  checked_at timestamptz not null default clock_timestamp(),
  expires_at timestamptz,
  primary key (workspace_id, connection_id, config_digest, kind),
  foreign key (workspace_id, connection_id) references platform.provider_connections (workspace_id, id),
  check (expires_at is null or expires_at > checked_at)
);
alter table platform.aws_connection_checks enable row level security;
`,
} as const;
