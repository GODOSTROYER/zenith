/**
 * One AWS account belongs to one workspace. Expand-only: one new table, no change to any existing table, function or
 * grant.
 *
 * The primary key is the rule: an account has at most one row. A workspace takes the row in the same transaction that
 * records its connection as verified (`repos/aws-accounts.ts`), so two workspaces that verify at the same moment cannot
 * both succeed. The row passes to another workspace only when its holder has no connection to that account that is not
 * revoked. No row means unknown, and unknown never deploys: a connection verified before this table existed must be
 * verified again, which schema 69 already requires.
 *
 * Zenith's own managed account is not a connection and never appears here.
 *
 * NUMBERING: versions must be contiguous, so this takes the next free number; an integrator may renumber it. The SQL
 * text is version-independent, so renumbering does not change the checksum.
 */
export const migration0072AwsAccountClaims = {
  version: 72,
  name: "aws_account_claims",
  sql: `
create table if not exists platform.aws_account_claims (
  account_id text primary key check (account_id ~ '^[0-9]{12}$'),
  workspace_id text not null,
  claimed_at timestamptz not null default clock_timestamp()
);
create index if not exists aws_account_claims_workspace on platform.aws_account_claims (workspace_id);
alter table platform.aws_account_claims enable row level security;
`,
} as const;
