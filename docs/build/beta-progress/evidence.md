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
2. **orchestrator** (`src/lib/execution/apply.ts` has no owner). The infrastructure apply runs before `deployWorkloads`, so the
   full decision must also run there. In `applyInfrastructure`, after the `isDirectZenith` line:
   `await decideRollbacks(rt, ec, requireExecutable(rt, ec).graph, new AbortController().signal);`
   with `import { decideRollbacks } from "./release-safety";`. Until then a refusal comes after the apply step.
3. **aws-connect**: `ecr:BatchGetImage` on the observe role would let a platform digest be related to its index digest. Without
   it that case stays `unknown`.
4. **Owner of `src/lib/view/host.ts`**: `primaryHost` builds an address from the route. Show it as a link only when a
   `kind: "url"` output exists for that host.
5. **Owner of the previous release card**: `held` results may carry `missing`; show it. `recorded` results now have
   `provenHosts`, `provenAt`, `runtimeConfigurationDigest` and `pinnedSecretVersions`.

## Open questions

- A web service with managed DNS off, TLS off or no route ends its deployments as `unknown`. Restart and scale do too. Is that
  the wanted result for a customer-managed DNS record?
- An environment with a scheduled job cannot be rolled back on AWS: ECS scheduled jobs have no serving readback, so there is no
  known-good record to restore.

## What was proven and how

Mocked AWS clients (a hand-written model of the documented behaviour), a local HTTPS server with a private certificate
authority, PGlite for the stores. **No live AWS run.** Local run at `3691122e`: 2756 tests passed and 145 skipped in the
execution, release-safety, platform, docs and deploys suites, and a typecheck of those paths. The skipped tests include the
workflow tests that need the Temporal CLI and the journey that needs OpenTofu.

CI has not completed on the latest commit: its run was cancelled. On `2c16e5c2` four jobs failed (`generated`, `verify-unit (2)`,
`build`, `docker`) for two causes fixed in `3691122e`: the rollback guide's source header and the card test's fixture. In that run
`workflows`, `platform-postgres` and `verify-unit (3)` were cancelled before a result.

## What only a live run can prove

See the last section of `docs/platform/operations/GUIDED-ROLLBACK-BASELINE.md`.
