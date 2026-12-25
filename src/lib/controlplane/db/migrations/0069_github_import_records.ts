/**
 * What an import will build, and who accepted what Zenith could not determine.
 *
 *   github_import_reviews           one row per (service, exact source): the static findings at the pinned commit
 *                                   (names, evidence paths and lines; never file content or variable values)
 *   github_import_acknowledgements  who accepted the unknowns of exactly that review
 *   github_binding_checks           the last time a repository grant was confirmed with GitHub
 *   github_install_requests         an organization owner still has to approve the GitHub App
 *
 * Plain expand: new tables only. The emitted Supabase SQL's aggregate hardening revokes anon/authenticated.
 *
 * NUMBERING: the beta import stream reserved platform versions 95 to 99 and Supabase 0037. Versions must be
 * contiguous, so this is written as the next free one and renumbered at integration; the SQL is version-independent.
 */
export const migration0069GithubImportRecords = {
  version: 69,
  name: "github_import_records",
  sql: `
create table if not exists platform.github_import_reviews (
  workspace_id text not null check (length(workspace_id) between 1 and 128),
  project_id text not null check (length(project_id) between 1 and 128),
  service_id text not null check (length(service_id) between 1 and 128),
  source_digest text not null check (source_digest ~ '^[0-9a-f]{64}$'),
  binding_id text,
  commit_sha text not null check (commit_sha ~ '^[0-9a-f]{40}$'),
  branch text not null check (length(branch) between 1 and 250),
  root text not null default '' check (length(root) <= 200),
  review jsonb not null check (jsonb_typeof(review) = 'object' and octet_length(review::text) <= 524288),
  review_digest text not null check (review_digest ~ '^[0-9a-f]{64}$'),
  created_by text not null check (length(created_by) between 1 and 128),
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  primary key (workspace_id, project_id, service_id, source_digest)
);
create table if not exists platform.github_import_acknowledgements (
  workspace_id text not null check (length(workspace_id) between 1 and 128),
  project_id text not null check (length(project_id) between 1 and 128),
  service_id text not null check (length(service_id) between 1 and 128),
  acknowledgement_digest text not null check (acknowledgement_digest ~ '^[0-9a-f]{64}$'),
  actor_id text not null check (length(actor_id) between 1 and 128),
  created_at timestamptz not null default clock_timestamp(),
  primary key (workspace_id, project_id, service_id, acknowledgement_digest)
);
create table if not exists platform.github_binding_checks (
  workspace_id text not null check (length(workspace_id) between 1 and 128),
  binding_id text not null check (length(binding_id) between 1 and 128),
  outcome text not null check (outcome in ('connected', 'revoked', 'unconfirmed')),
  checked_at timestamptz not null default clock_timestamp(),
  confirmed_at timestamptz,
  primary key (workspace_id, binding_id),
  foreign key (workspace_id, binding_id) references platform.github_source_bindings (workspace_id, binding_id)
);
create index if not exists github_binding_checks_due on platform.github_binding_checks (checked_at);
create table if not exists platform.github_install_requests (
  workspace_id text not null check (length(workspace_id) between 1 and 128),
  actor_id text not null check (length(actor_id) between 1 and 128),
  requested_at timestamptz not null default clock_timestamp(),
  primary key (workspace_id)
);
alter table platform.github_import_reviews enable row level security;
alter table platform.github_import_acknowledgements enable row level security;
alter table platform.github_binding_checks enable row level security;
alter table platform.github_install_requests enable row level security;
`,
} as const;
