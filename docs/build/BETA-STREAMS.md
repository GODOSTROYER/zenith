# Private beta work streams: rules and file ownership

Several sessions work at once, each on its own branch cut from `claude/stoic-thompson-dqakcz`. An orchestrator merges them.
Scope and gates are in [OPTION-B-SELF-SERVICE-BETA.md](../platform/operations/OPTION-B-SELF-SERVICE-BETA.md) and
[REVIEW-BRANCH-HANDOFF.md](../platform/operations/REVIEW-BRANCH-HANDOFF.md). Your prompt holds the task itself.

## Ownership

Write only your own paths, plus tests for them. Read anything.

| Stream | Owns |
| --- | --- |
| hold | `src/lib/bridge/guided-beta-admission.ts`, `src/lib/beta/profile.ts`, `src/lib/workflows/start-intent.ts`, `src/lib/agent-access/v3/**`, `src/lib/portability/**`, `src/lib/execution/mixed/**`, `src/lib/workflows/mixed-activities.ts` |
| aws-connect | `src/lib/credentials/aws/**`, `src/lib/connections/**`, `src/lib/actions/defs/connection*.ts`, `src/lib/actions/defs/env-target.ts`, `src/lib/beta/aws-*.ts`, `deploy/aws/**`, `src/app/(product)/platform/connections/**` |
| import | `src/lib/sources/**`, `src/app/api/platform/v1/github/**`, `src/app/(product)/p/[slug]/setup/**`, `src/lib/{view,client}/setup-*`, `src/lib/actions/defs/system/services.ts`, `src/components/sources/**` |
| installer | `scripts/deploy/**`, `deploy/self-hosted/**`, `docs/platform/INSTALLATION.md`, `Dockerfile`, `docker/**` |
| temporal | `deploy/temporal/**`, `scripts/ops/temporal-*`, new smoke workflow files under `src/lib/workflows/`, `workers/**`, `.github/workflows/images.yml` |
| queue | `src/lib/db/pg/reviewed-deployment.ts`, `src/lib/actions/defs/{deploy,reviewed-deploy,deploy-retry}.ts`, `src/lib/bridge/{deploy,lifecycle,projection,deps,workflow-start}.ts`, `src/lib/ops/**`, `scripts/reviewed-deployment-postgres.mjs` |
| evidence | `src/lib/execution/{verify,release,release-safety,images}.ts`, `src/lib/release-safety/**`, `src/lib/platform/release.ts`, `src/lib/managed-serving/**`, `src/lib/server/rollback-baseline.ts` |
| logs | `src/lib/observability/**`, `src/lib/server/deployment-log-journal.ts`, `src/lib/logsim/**`, `src/app/api/{logs,health}/**`, `src/app/api/deployments/[id]/{logs,events}/**`, `src/app/(product)/p/[slug]/{logs,metrics,overview}/**`, `src/lib/{view,client}/project-views-*` |
| guardrails | `src/lib/actions/defs/env.ts`, `src/lib/platform/housekeeping.ts`, new `src/lib/env-lifetime/**`, new `deploy/aws-guardrails/**`, `src/components/panels/environment-create/**`, `scripts/ops/beta-*` |
| admission | `src/lib/waitlist/**`, `src/app/api/{waitlist,admin/waitlist}/**`, `scripts/ops/{admit,supabase}-*`, `docs/platform/operations/REVIEW-BRANCH-HANDOFF.md` |
| isolation | `tests/adversarial/**`, `src/lib/providers/aws/drivers/shared/security-group.ts`, `src/lib/execution/{build-isolation,tenant-isolation,isolation-custody}.ts`, `src/lib/providers/aws/drivers/compute/codebuild-*.ts` |
| managed-aws | new `src/lib/managed-aws/**`, new `deploy/managed-aws/**`, new `docs/platform/MANAGED-AWS.md`, `src/lib/execution/context.ts` |

Shared registries (`src/lib/sensitivedata/inventory.ts`, `.env.local.example`, route, action and outbound inventories in
`tests/**`, `docs/platform/operations/README.md`, `scripts/ci/apply-supabase-migrations.sh`): append your own entries only. Do
not reorder or reformat. `docs/ops/ENV-INVENTORY.md` is generated; leave it to the orchestrator.

Need a change in someone else's file? Export what you need from your side, write the exact one-line change under "Requests" in
your progress note, and carry on.

**Supabase migration numbers:** queue `0034`, guardrails `0035`, aws-connect `0036`, import `0037`, managed-aws `0038`,
admission `0039`. Use only yours. Platform-schema migrations: queue 80–84, guardrails 85–89, aws-connect 90–94, import 95–99,
managed-aws 100–104. If the registry requires contiguous numbers, keep yours last and say so in your note.

## Rules

1. **Never contact a cloud, a customer system or a live service.** No real credentials. Do not merge to `master`, open a pull
   request, or push to any branch but your own.
2. **This repository is public.** Commit messages, comments and notes say what the code now does. Do not describe how an
   unfixed weakness could be used.
3. **Fail closed, and never fake success.** Unknown is reported as unknown. Mocked or local proof is labelled as such.
4. **A failing test comes first** for every behaviour you change. Never skip or weaken a test to get green.
5. **Real dependencies over mocks where they run here:** Postgres 16 in `/usr/lib/postgresql/16/bin`; start `dockerd` for
   Docker, `temporalio/temporal` for Temporal, `caddy`, `postgres`. Mock AWS and GitHub.
6. **Let CI run the full suite.** Pushing your branch runs it. Locally run your own test files,
   `node scripts/redesign/typecheck-paths.mjs <paths>` and `npx eslint <paths>`. The full local suite takes 20 minutes.
7. **Save constantly.** Commit and push after every finished piece, at least every 15 minutes. The account's usage limit can
   end a session without warning, and only pushed work survives.
8. **Spend tokens carefully.** Work alone unless two pieces are truly independent; then at most two helper agents. Read
   selectively.
9. Keep `docs/build/beta-progress/<stream>.md` current: done, in progress, next, Requests, what was proven and how, what only a
   live run can prove.

When finished, send the orchestrator one message: branch, commit, what is proven and how, Requests, open questions.
