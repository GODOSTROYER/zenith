# Import stream

Goal: importing a repository records exactly what will be built, and nobody deploys without seeing what Zenith is unsure about.
Branch `claude/beta-import`.

## What the code does now

1. **Exact source.** An import needs a 40-character commit, a Dockerfile and a build-context digest. An app without a
   Dockerfile is "Needs a Dockerfile" with a next step, and Continue stays off.
2. **App folder, Dockerfile, build folder.** Choose lists the detected folders and every Dockerfile, suggests a build folder,
   and carries all three to the draft, the project source and the build.
3. **One repository per project.** Checked in `system.addService`, `system.updateService` and the project-source route.
   Several services may come from the same repository.
4. **Open points with evidence.** Choose and Review show commit, branch, Dockerfile, build folder, port, health path, variable
   names, data stores and unknowns, with file and line. Defaults are labelled as assumptions. Deploy on the review page stays off
   until each service's open points are confirmed. A changed commit, choice or finding needs a new confirmation.
5. **Organization approval.** `setup_action=request` leads to "Waiting for your organization"; nothing is connected.
   A signed `github_app_authorization` event is accepted and changes nothing.
6. **Importing again** from another branch updates the service; name, port and replicas stay as they are.
7. **Connections are re-checked** with GitHub on the review page, before Deploy and on "sync", so a missed webhook is found.
   The screens say what losing access does not do: running apps keep running and uploaded source is not deleted.
8. **Cross-workspace refusals** are tested on branches, inspect, build-draft, project-source and sync.
9. **Live run**: `scripts/acceptance/github-app-acceptance.md` and `.mjs`. Not executed.

`system.updateService` keeps `dockerfile` and `contextDir` when only the branch changes.

## Limits today

- `src/lib/sources/github/deploy-gate.ts` enforces the confirmation, repository access and the one-repository rule on the server:
  in `deploy.plan`, in `deploy.apply`, and again when a workflow is about to start, about the saved revision. Records that can't be
  read refuse. A waiting reservation stays on hold with the reason `import_review`, until the check passes or its hold time ends.
  Rollback, promotion of a deployed revision, a Sandbox retry and teardown do not ask. Agent access v3 starts its own workflows
  and does not ask yet; the private beta refuses those, because they have no reservation.
- The periodic re-check needs the scheduler entry below. Until then it runs when someone opens Review, deploys from it or syncs.

## Requests

- **scheduler owner** (`src/lib/platform/critical-jobs.ts`): add
  `"github-bindings": { cadenceMs: 60_000, leaseTtlMs: 120_000, kind: "observation", durableOnly: true }` and a `MAINTENANCE_JOBS`
  entry that calls `reconcileGithubBindings(db)` from `@/lib/sources/github/reconcile`.
- **owner of `src/app/(product)/platform/source/source-panel.tsx`**: use `<RevokeEffects />` (`@/components/sources/import-review`) in
  the stop-access confirmation; show `<ApprovalWaiting>` (`@/components/sources/approval-waiting`) when the binding answer has
  `pendingApproval`; handle sync answering `state: "revoked"` (today it always announces "verified").
- **owner of `src/lib/view/service-inspector-config.ts`**: `sourceResetWarning` should warn only when the repository changes.
- **docs owner**: `docs/redesign/GITHUB-GUIDED-IMPORT.md` step 3 and `GITHUB-APP-SETUP.md` step 8 should describe the behaviour above.
- **orchestrator**: the platform migration is registered as **71** in a commit of its own, to be renumbered to 72 once the managed-aws
  migration takes 71. Its SQL and checksum do not depend on the number. After renumbering, run `npx tsx scripts/platform/emit-sql.ts` and
  update the inventory in `DEPLOYING.md` and the lists in `tests/controlplane/{migrations,wave5-compat}.test.ts`. The Supabase number
  0037 is unused: like the merged streams, the cumulative `0029_platform_core.sql` is regenerated in place. A database that already
  recorded that file as applied needs `scripts/platform/migrate.ts` to get the new tables.
- **aws-connect**: `tests/security/sensitive-inventory.test.ts` reports three stale columns in its entries
  (`aws_connection_checks.policy_version`, `aws_environment_bindings.account_id` and `.authority_digest`). They came with the merge.
- Edited outside the owned list because the migration needs them: `src/lib/controlplane/db/migrations/**`,
  `supabase/migrations/0029_platform_core.sql`, the table list in `scripts/ci/apply-supabase-migrations.sh`, the migration inventory in
  `docs/platform/operations/DEPLOYING.md`, `tests/migrations/0066-quarantine.test.ts` (reads the registry instead of a fixed list), and
  appended entries in `src/lib/sensitivedata/inventory.ts`.

## Proof

Everything below uses a mocked GitHub.

- Fixtures (`tests/sources/github-fixture-*.ts`): a monorepo with two Dockerfiles, a repository without one, an archived one and
  an empty one. They are hand-written in GitHub's response format, not captured from github.com.
- Route tests with the real guards and PGlite: `tests/sources/github-import-routes.test.ts`.
- Screen tests: `tests/redesign/setup/*`.
- Recorder: `tests/acceptance/github-app-acceptance.test.ts`.
- Browser: `node tests/e2e/github-import/journey.mjs [folder]` starts its own development server on 3410 and passed at 1440 and 390,
  light and dark, with no AI key. It covers the approval request, connecting four repositories, the empty, missing-Dockerfile and
  archived cases, choosing a monorepo app, review, confirmation, importing again from another branch, and lost access.
  GitHub and the identity provider are local doubles. It does not click Deploy.
- Connecting GitHub needs a person signed in with an authenticator, so the keyless demo mode cannot import from a private repository.
- Most new tests were written next to the code, so they were not all seen failing first.

## Only a live run can prove

GitHub's real install, approval request, callback, repository removal and webhook delivery, and a private repository import.
