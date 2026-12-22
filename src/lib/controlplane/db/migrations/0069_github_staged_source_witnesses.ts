/** Private source equality facts from a completed, human-reviewed staging request;
 * this table never grants deployment, data access, spending or provider rights. */
export const migration0069GithubStagedSourceWitnesses = {
  version: 69, name: "github_staged_source_witnesses", sql: `
create table if not exists platform.github_staged_source_witnesses (
  workspace_id text not null, project_id text not null, service_id text not null,
  witness jsonb not null check (jsonb_typeof(witness)='object' and octet_length(witness::text)<=8192),
  receipt_digest text not null check(receipt_digest ~ '^[a-f0-9]{64}$'),
  reviewed_at timestamptz not null default clock_timestamp(),
  primary key(workspace_id,project_id,service_id),
  foreign key(workspace_id,project_id) references platform.github_project_sources(workspace_id,project_id) on delete cascade,
  check(witness->>'format'='zenith.staged-github-source.v1' and witness->>'workspaceId'=workspace_id and witness->>'projectId'=project_id and witness->>'serviceId'=service_id)
);
alter table platform.github_staged_source_witnesses enable row level security;
-- Service-internal function. Call in the very same DB transaction as a reservation/claim:
-- a separate check, even against the same database, does not protect that write.
create or replace function platform.github_current_source_witness(
  p_workspace text,p_project text,p_service text,p_repository text,p_sha text,p_dockerfile text,p_context text,p_digest text
) returns table(receipt_digest text,witness jsonb) language sql volatile security invoker
set search_path = pg_catalog,pg_temp as $github_current$
  select r.receipt_digest,r.witness from platform.github_staged_source_witnesses r
  join platform.github_project_sources a on (a.workspace_id,a.project_id)=(r.workspace_id,r.project_id)
  join platform.github_source_bindings b on b.workspace_id=a.workspace_id and b.binding_id=a.binding_id
  where (r.workspace_id,r.project_id,r.service_id)=(p_workspace,p_project,p_service)
    and a.detached_at is null and b.revoked_at is null and b.name_current
    and r.witness->>'bindingId'=b.binding_id and r.witness->>'appId'=b.app_id
    and r.witness->>'installationId'=b.installation_id::text and r.witness->>'repositoryId'=b.repository_id::text
    and r.witness->>'bindingVersion'=b.version::text and r.witness->>'sourceVersion'=a.version::text
    and r.witness->>'branch'=a.ref and r.witness->>'root'=a.root and r.witness->>'contextDir'=a.context_dir
    and r.witness->>'repository'=p_repository and lower(b.owner||'/'||b.repo)=p_repository
    and r.witness->>'commitSha'=p_sha and r.witness->>'dockerfile'=p_dockerfile
    and r.witness->>'contextDir'=p_context and r.witness->>'contextDigest'=p_digest
  for share of b,a,r;
$github_current$;
do $github_witness$ declare r text; begin
  revoke all on function platform.github_current_source_witness(text,text,text,text,text,text,text,text) from public;
  foreach r in array array['anon','authenticated'] loop
    if exists (select 1 from pg_roles where rolname=r) then
      execute format('revoke all on table platform.github_staged_source_witnesses from %I',r);
      execute format('revoke all on function platform.github_current_source_witness(text,text,text,text,text,text,text,text) from %I',r);
    end if;
  end loop;
  if exists(select 1 from pg_roles where rolname='service_role') then
    revoke all on table platform.github_staged_source_witnesses from service_role;
    grant select,insert,update on table platform.github_staged_source_witnesses to service_role;
    grant execute on function platform.github_current_source_witness(text,text,text,text,text,text,text,text) to service_role;
  end if;
end $github_witness$;
`,
} as const;
