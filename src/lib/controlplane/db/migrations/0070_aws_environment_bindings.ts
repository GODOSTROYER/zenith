/**
 * Where an environment's releases go in AWS, with a version that moves on every change. Expand-only: one new table, no
 * change to any existing table, function or grant.
 *
 * One row per environment. `authority_digest` covers the connection, its exact config, how often its access was rotated,
 * the account, the region and the project; when it differs from the stored one the version advances. A reviewed release
 * keeps the version it was reviewed against, so a later change (and a change back) no longer matches it.
 *
 * NUMBERING: versions must be contiguous, so this takes the next free number; an integrator may renumber it. The SQL
 * text is version-independent, so renumbering does not change the checksum.
 */
export const migration0070AwsEnvironmentBindings = {
  version: 70,
  name: "aws_environment_bindings",
  sql: `
create table if not exists platform.aws_environment_bindings (
  workspace_id text not null,
  environment_id text not null,
  project_id text not null,
  connection_id text not null,
  account_id text not null check (account_id ~ '^[0-9]{12}$'),
  region text not null check (length(region) between 1 and 40),
  authority_digest text not null check (authority_digest ~ '^[0-9a-f]{64}$'),
  version integer not null default 1 check (version > 0),
  bound_at timestamptz not null default clock_timestamp(),
  primary key (workspace_id, environment_id),
  foreign key (workspace_id, connection_id) references platform.provider_connections (workspace_id, id)
);
alter table platform.aws_environment_bindings enable row level security;
`,
} as const;
