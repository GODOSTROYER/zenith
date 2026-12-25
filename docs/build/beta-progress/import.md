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

10. **Source page.** "Verify access" says when access is gone and what that stops and keeps; the page shows a pending organization
    approval; stopping access lists the same effects.
11. **Periodic re-check.** The `github-bindings` job in `critical-jobs.ts` runs every minute for at most 20 seconds and re-checks
    connections older than 15 minutes. It needs the App ID and private key in the Temporal worker's environment; without them it
    reports `configured: 0`.
12. **Network sentence.** The review of an environment on AWS says the app can reach the internet over HTTPS and nothing else public.
13. The service inspector warns about a reset Dockerfile path and build folder only when the repository changes.

The platform migration is **71**. `0029_platform_core.sql` stays generated and rewritten in place; `SUPABASE-BETA.md` says that
existing databases are upgraded with `scripts/platform/migrate.ts`.

## Limits today

- The confirmation and the source-access check hold on the review page. Deployments started another way are not held yet; the
  helper exists and is tested, and is wired once the queue stream has merged (below).

## Waiting for the queue stream

`sourceDeployRefusal(openDb, { project, manifest, items })` in `@/lib/sources/github/deploy-refusal` returns one sentence or
undefined. It covers `singleRepositoryViolation` and `importDeployBlock` for the services a change creates or updates, and refuses when
the record can't be read. Both places run only for real providers, so rehearsals keep working:

- `src/lib/actions/defs/deploy.ts`, `deployPlan`, in the `kind === "workflow"` branch before `addWorkflowCheck`:
  `plan.blocked = await sourceDeployRefusal(platformDb, { project, manifest: project.workingManifest, items: cs.items })`,
  then skip the policy check when it is set.
- `src/lib/bridge/deploy.ts`, `proposeDeployment`, for `deployment.deploy` only (a rollback builds nothing), before
  `broker.propose`: the same call with the revision's manifest and `changeset.items`; a sentence returns
  `{ ok: false, summary: "Deployment was not proposed.", error }`.
- Tests to add with it: plan blocked, execute refused with no operation created, rollback unaffected, sandbox unaffected.

## Proof

Everything below uses a mocked GitHub.

- Fixtures (`tests/sources/github-fixture-*.ts`): a monorepo with two Dockerfiles, a repository without one, an archived one and
  an empty one. They are hand-written in GitHub's response format, not captured from github.com.
- Route tests with the real guards and PGlite: `tests/sources/github-import-routes.test.ts`.
- Screen tests: `tests/redesign/setup/*`.
- Recorder: `tests/acceptance/github-app-acceptance.test.ts`.
- Browser: `node tests/e2e/github-import/journey.mjs [folder]` starts its own development server on 3410 and passed at 1440 and 390,
  light and dark, with no AI key. It covers the approval request, connecting four repositories, the empty, missing-Dockerfile and
  archived cases, choosing a monorepo app, review, confirmation, importing again from another branch, and lost access on the Source
  and review pages. The AWS network sentence is shown by changing only the provider name the page receives.
  GitHub and the identity provider are local doubles. It does not click Deploy.
- Connecting GitHub needs a person signed in with an authenticator, so the keyless demo mode cannot import from a private repository.
- Most new tests were written next to the code, so they were not all seen failing first.

## Only a live run can prove

GitHub's real install, approval request, callback, repository removal and webhook delivery, and a private repository import.
