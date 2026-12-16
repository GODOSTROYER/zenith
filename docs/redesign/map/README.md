# Design → code maps

Six documents, one per group of screens, written before any code. Each lists, per screen, the layout, what backs
every control today (EXISTS / PARTIAL / MISSING) and the open questions with a recommended answer.

Two things changed after the maps were written — the ledger wins where they differ:

**Pure selectors are not stubs.** Items such as `serviceKindLabel`, `primaryHostFor`, `bindingFacts`,
`groupChangeItems`, `perReplicaMonthlyUsd`, `roles.label`, the deploy-phase roll-up, `projects.status` live in
`src/lib/view/` (or in the owning slice's `src/lib/view/<slice>-*.ts`), not in `src/lib/stubs/`.

**Stub names in the maps → names in the ledger (`../STUBS.md`).**

| In a map | In the ledger |
| --- | --- |
| `metrics.serviceUsage` | `metrics.current` |
| `services.health` | `health.status` |
| `github.installationSummary`, `sources.listRepositories` | `github.installation` |
| `sources.autoDeploy.get/set` | `sources.autoDeploy` / `sources.setAutoDeploy` |
| `release.deployers`, `approvals.eligibleApprovers` | `approvals.deployers` |
| `release.requestApproval` | `approvals.request` |
| `releases.checks` | `readiness.check` |
| `cost.priceNodeVariants` | `plan.nodeSizePrices` |
| `draft.revertNode` | `release.revertNode` |
| `project.discardDraft` | `release.discardDraft` |
| `project.mergeBlueprint` | `catalog.addTemplate` |
| `revision.sourceCommit` | `revisions.commit` |
| `deployments.attempt` | the `attempt` field of `deployments.source` |
| `deploy.retry` | `deployments.retry` |
| `incidents.forAlert` | `incidents.get` |
| `incidents.assessment` | `incidents.assess` |
| `services.versionLabel` | `services.version` |
| `analysis.serviceBuildFacts`, build/start manifest fields | `services.buildSettings` / `services.setBuildSettings` |
| `networking.privateAddress` | `domains.privateAddress` |
| `routes.setPrimary` | `domains.primaryAddress` / `domains.setPrimaryAddress` |
| `environments.serviceSelection`, `capacityProfile` | `environments.overlay` / `environments.setOverlay` |
| `tours.getState/setState` | `tour.state` / `tour.saveState` |

Client-side state (`gimbal.open`, `canvas.commands`, `canvas.history`, explain mode) and compositions of existing
endpoints (`domains.claim/verify/list/revoke`, `simulation.run` via plan mode) are neither stubs nor selectors:
the owning slice or foundation session implements them directly.

Backend changes the maps found that are **not** stubs and are out of scope here (PLAN D3) — recorded for the
backend backlog: `workspace.ensureDefault` at sign-in; `system.updateService` dropping `dockerfile` /
`contextDir` on a repository change and not accepting `healthPath: null`; exposing `RevisionMeta.deployedTo` and
`Deployment.rollbackOf`; an `env.clone` class override; an account avatar field.
