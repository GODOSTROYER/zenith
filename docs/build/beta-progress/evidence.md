# Evidence stream progress

## Done

1. **No URL without proof.** Reachability alone publishes no URL under any profile. A web service never passes on zero HTTPS
   checks: the step is `unknown` and the evidence names the unverified service.
2. **`readServing` for ECS.** Service, primary deployment, every running task and their digests, read twice around the tasks.
   Partial rollouts, mixed task definitions, missing digests, denied access and persistent throttling are `unknown`. A circuit
   breaker rollback ends as a digest mismatch and fails the release.
3. **HTTPS proof of the revision.** `proveServing` chains DNS alias, load balancer, listener, rule, target group, tasks and
   targets around one independent TLS request. `verifyApplication` publishes a URL only when it is proven.
4. **Rollback decision and restore.** `decideRollback` (pure) returns the exact target or a non-secret reason.
   `decideRollbacks` runs it in `deployWorkloads` before secret delivery and rollout. The AWS restore pins every secret version,
   and the result is read back, compared and proven on the same hostname.
5. **Baseline card data and document.** The card needs the recorded configuration, secret versions and hostname proof.
6. **Rollback decided before the infrastructure apply.** `applyInfrastructure` calls `decideRollbacks` before any write.
7. **Links only for verified addresses.** `primaryHost` has a `url` only from a `url` output. Its one linking caller, the
   Overview header, otherwise shows the address as text marked "not verified".
8. **Baseline card in plain words**, including which evidence was not recorded.
9. **The same reason in the result.** `VerifyStepResult.detail` carries the unverified note into the operation's error, which the
   deployment's page shows. Activities, timers and signals are unchanged, and the recorded histories replay.
10. **The newest check decides.** Every checked address gets a `url` or a `text` row under one key, and `recordOutputs` replaces
   the row when its kind changes. The previous release card uses the newest probe only. The Overview header does not offer an
   address its own check left unproven; the services table still lists it.
11. **IPv6.** A hostname with an address record, or a resolved address, outside the load balancer is not proven.

Known limits: a restart or scale checks reachability but has no deployment to write rows on, so it does not change a
deployment's address. An open deployment page keeps the row it has until it next reads the deployment.

## Exports for other streams

- `readRollbackAdmission(db, { workspaceId, environmentId, provider, revisionId, services })` from
  `@/lib/server/rollback-baseline`: `{ ok: true }` or `{ ok: false, reason }`. Records only, no provider session.
- `decideRollbacks(rt, ec, graph, signal)` from `src/lib/execution/release-safety.ts`: full decision, observe session.
- `decideRollback`, `recordedRelease`, `recordedProofOf`, `matchesTarget` from `@/lib/release-safety`.
- `PROOF_STATEMENT`, `HostProof`, `ServingProofPort`, `ReleaseRestorePort` from `@/lib/release-safety/serving`.

## Requests

1. **queue**, `src/lib/actions/defs/deploy.ts`, in `deploy.rollback`. In `execute`, directly before
   `if (route.kind === "workflow") return startWorkflowRollback(`:

   ```ts
   if (route.kind === "workflow") {
     const services = resolved.revision.manifest.services.filter((s) => s.ownership === "managed" && s.kind !== "static").map((s) => `${s.kind === "cron" ? "scheduled_job" : "container_service"}/${s.name}`);
     const admission = await readRollbackAdmission(await platformDb(), { workspaceId: ctx.workspaceId, environmentId: env.id, provider: q.connection(env.connectionId)?.provider ?? "", revisionId: resolved.revision.id, services });
     if (!admission.ok) return refuse(admission.reason);
   }
   ```

   Do the same in `plan` and add `admission.reason` to `blocked`. Imports: `readRollbackAdmission` from
   `@/lib/server/rollback-baseline`, `platformDb` from `@/lib/controlplane/db`. A read that throws must refuse.
2. **aws-connect**: `ecr:BatchGetImage` on the observe role would let a platform digest be related to its index digest. Without
   it that case stays `unknown`.

## Decisions for the beta

- Customer-managed DNS, TLS off or no public route: unverified, with the note above.
- A scheduled job in the environment, or a release with no recorded configuration: rollback refused, with its own reason.

## What was proven and how

Mocked AWS clients (a hand-written model of the documented behaviour), a local HTTPS server with a private certificate
authority, PGlite for the stores. **No live AWS run.** At `20d2be4f` the changed suites (execution apply, journey, repair and
release safety, the deploy end-to-end, release-safety, view and deploys screens) pass, 558 with 15 skipped, and the changed paths
typecheck. A refused rollback is shown to run no infrastructure apply, open no deploy session and write no apply evidence.

The card, the Overview address and the unverified note were checked in Chromium against a seeded local server at 1440 and 390
pixels, light and dark: no page errors, no overflow, no link to an unverified address. The baseline responses and the note were
fixtures, so that shows the rendering only.

CI: see the branch. No complete run has finished on this branch yet; earlier runs were cancelled by later pushes.

## What only a live run can prove

See the last section of `docs/platform/operations/GUIDED-ROLLBACK-BASELINE.md`.
