# Stub implementation status


For the subsequent implementation against the 11 selected decisions, see [Decision results](DECISION-RESULTS.md). That pass preserves the 66-entry planning inventory below.
This file tracks runtime behavior of the redesign. [STUBS.md](STUBS.md) is the generated definition and fixture ledger. A definition retained for a fixture or fallback does not prove that its production UI uses example data. Removing a definition also does not prove the real feature.

## This pass

32 implemented, 26 available only within the stated scope, and 4 blocked. At the end of this pass, 46 unique stub IDs are directly referenced by product source, down from 83. One of the 62 IDs in this pass remains a direct callsite: the explicitly unavailable external database setup. The 128 registered definitions are retained for documentation, fixtures and supported fallbacks.

## Follow-up: first-service external dependency

The Supabase first-service preview no longer calls `firstService.connectExternalDatabase`. It guides the user to add an app service, then opens the existing scoped external dependency planner for an eligible authenticated workspace admin. The planner reviews saved records and may request a review; it does not connect a database, accept secrets, deploy or claim provider access. The historical count above describes the earlier pass; the retained definition remains a fixture, not live behavior.

## Status definitions

- **Implemented:** Wired to real code or stored data for the stated scope. Local verification is not provider or production acceptance.
- **Limited:** A real path exists, but only on the supported store/provider, or the UI intentionally shows partial evidence.
- **Blocked:** Keep unavailable rather than claim success. A safe data, scope, or execution prerequisite is missing.

## Workspace and approvals

| Stub ID | Status | Actual behavior |
| --- | --- | --- |
| `projects.suggestName` | implemented | Project creation uses collision-aware local name suggestions. |
| `usage.workspaceEstimate` | implemented | Server-derived workspace estimate; estimates are not invoices. |
| `billing.nextPayment` | limited | Issued test invoice or a labeled current-period projection; no live charge. |
| `access.simulate` | implemented | Preview uses current workspace roles and environment policy; not impersonation. |
| `members.lastActive` | limited | Latest activity within the bounded audit scan, not online presence. |
| `approvals.list` | implemented | Pending scoped Product deployments; no unrelated agent proposals. |
| `approvals.deployers` | implemented | Role and policy-based list of deployers and approvers. |
| `approvals.request` | limited | Pending-only creation on the local single-writer Sandbox; no dispatch in the request. |
| `audit.list` | implemented | Scoped list and filters from audit records. |
| `audit.get` | implemented | Scoped captured event detail; changes not recorded are not inferred. |
| `firstService.connectExternalDatabase` | blocked | No atomic resource-plus-secret write across the existing stores. |

## Planning and revisions

| Stub ID | Status | Actual behavior |
| --- | --- | --- |
| `plan.resourceAddresses` | limited | Confirmed AWS Terraform declarations only; unsupported providers omit addresses. |
| `plan.terraformPreview` | implemented | Hash-bound draft and pinned deployed previews redact inline values. |
| `plan.nodeSizePrices` | implemented | Prices requested sizes against the environment, with labeled basis. |
| `drift.previewRestore` | limited | Shows exact observed and saved values only; no cost or mutation promise. |
| `drift.acceptLive` | blocked | Provider observation cannot prove a safely writable field yet. |
| `readiness.check` | implemented | Composes real plan and validation results; does not deploy. |
| `release.revertNode` | limited | Reviewed local draft edit only; PostgreSQL cross-row CAS not available. |
| `release.discardDraft` | limited | Pinned local baseline only; refuses unreviewed V2 metadata loss or PostgreSQL. |
| `catalog.estimate` | implemented | Quotes supported builds and separates externally billed items. |
| `catalog.addTemplate` | implemented | Two additive reviewed templates; no automatic routing or deploy. |
| `revisions.estimate` | implemented | Prices an exact scoped revision in the selected environment. |
| `environments.estimate` | implemented | Estimates a proposed environment from the current shared draft. |
| `environments.createFrom` | implemented | Explicit staging copy of supported settings only; no data, secrets or deploy. |

## Observability and deployment records

| Stub ID | Status | Actual behavior |
| --- | --- | --- |
| `health.status` | limited | Scoped recorded state and provenance; no synthetic health passed off as measured. |
| `notices.latest` | implemented | Latest recorded resolved alert/notice, or no notice. |
| `services.version` | implemented | Version label from the recorded immutable revision/source. |
| `services.buildSettings` | limited | Shows recorded source/Dockerfile configuration, not unsupported auto-detection. |
| `services.restartHistory` | limited | Scoped audit events only; provider-side restarts without records are unknown. |
| `deployments.recent` | implemented | Real workspace-scoped recent deployments. |
| `deployments.impact` | implemented | Uses scoped previous/current revisions and recorded estimate data. |
| `deployments.source` | implemented | Recorded repository, ref or image; no guessed commit metadata. |
| `deployments.approval` | implemented | Actor and time only when the exact successful approval is in the audit trail. |
| `deployments.investigate` | implemented | Actual stopped phase/error, live revision and available recovery context. |
| `revisions.commit` | implemented | Only a recorded revision/source pin is shown. |
| `incidents.get` | implemented | Exact workspace/project/environment alert record; deny and stale states are explicit. |
| `incidents.assess` | implemented | Explains recorded alert evidence; does not fabricate causes or execute recovery. |

## Retry and recovery

| Stub ID | Status | Actual behavior |
| --- | --- | --- |
| `deployments.retry` | limited | Exact immutable revision on the admitted local Sandbox; original approval policy retained. |
| `recovery.options` | limited | Scoped revision history and reviewed plans; simulated restart remains labeled. |
| `backups.policy` | limited | Shows manifest policy intent and recorded provider retention if present. |
| `backups.status` | limited | Verified worker records only; no invented live or running job. |
| `backups.restorePlan` | limited | Read-only estimate for a verified backup and unbound new copy. |
| `backups.restoreStatus` | limited | Only recorded import/readback status for the scoped copy. |
| `backups.copyChecks` | limited | Shows existing recorded verification results; does not invent or run checks. |
| `backups.switchPlan` | limited | Read-only binding-key comparison for an evidenced copy; no cutover. |
| `backups.withdrawSwitch` | blocked | No exact parked switch provenance exists to safely cancel. |

## Runtime settings

| Stub ID | Status | Actual behavior |
| --- | --- | --- |
| `connections.health` | implemented | Shows real workspace account records and timestamps without invented health. |
| `connections.detail` | implemented | Scoped, masked metadata; no cloud credentials or guessed permissions. |
| `bindings.envAliases` | limited | Displays the primary URL alias; emitter support is explicitly scoped. |
| `bindings.setEnvAlias` | limited | Reviewed URL draft change; managed Zenith/AWS emitter coverage differs from other providers. |
| `domains.servingStatus` | limited | Managed certificate and gateway state only; no availability inference. |
| `domains.probe` | limited | Default off; requires fresh DNS proof and operator-pinned gateway in live staging. |
| `domains.privateAddress` | limited | Scoped deployed configuration where the provider can supply it. |
| `healthChecks.settings` | limited | Provider defaults and stored configuration; not a live probe result. |

## Guidance and simulations

| Stub ID | Status | Actual behavior |
| --- | --- | --- |
| `tour.state` | implemented | Private account and workspace-scoped persisted progress. |
| `tour.saveState` | implemented | Checked same-origin private update; local migration does not overwrite known state. |
| `simulation.suggest` | limited | Uses selected or sole managed service; no automatic attribution without telemetry. |
| `simulation.trafficPresets` | limited | Explicit manual +25%/+50% assumptions; no measured request baseline invented. |
| `simulation.projectUtilization` | blocked | Pure projection logic exists, but the app lacks a current service-bound CPU source. |
| `simulation.deployOutcome` | implemented | Plan and verification steps only, with hypothetical results and no deploy. |
| `simulation.assess` | implemented | Deterministic analysis labeled as hypothetical. |
| `gimbal.ask` | implemented | Scoped record-based answer or existing approval-gated plan; no deployment bypass. |

## The 66 decision-dependent entries

Each ID is assigned once. This ranking is by entries covered, not an implementation or rollout estimate. First select scope and policies, then obtain specific staging access. No live action is authorized by this list.

| Decision | Count | IDs |
| --- | ---: | --- |
| Sandbox runtime | 11 | `connections.reconnect`, `services.restart`, `services.restartStatus`, `services.cancelRestart`, `bindings.test`, `healthChecks.saveSettings`, `healthChecks.runCheck`, `healthChecks.run`, `healthChecks.cancelRun`, `resources.testAccess`, `resources.accessTest` |
| Backup and restore-to-copy | 9 | `backups.setPolicy`, `backups.list`, `backups.get`, `backups.create`, `backups.cancel`, `backups.restoreToCopy`, `backups.cancelRestore`, `backups.runCopyChecks`, `backups.discardCopy` |
| Observability and alerts | 8 | `metrics.current`, `metrics.currentAll`, `metrics.series`, `metrics.baseline`, `logs.query`, `logs.entry`, `alerts.thresholds`, `alerts.setThreshold` |
| Project permissions | 7 | `access.projectGrants`, `access.envAccess`, `access.suggestions`, `access.invite`, `access.setEnvAccess`, `access.grantProject`, `access.revokeProject` |
| GitHub and auto-deploy | 7 | `github.installation`, `github.beginAuthorization`, `sources.autoDeploy`, `sources.setAutoDeploy`, `sources.pushes`, `sources.delivery`, `sources.retryDelivery` |
| Recovery and promotion | 6 | `drift.restore`, `promotions.plan`, `promotions.promoteSelected`, `recovery.apply`, `backups.switchConnection`, `backups.approveSwitch` |
| Billing and spend | 5 | `billing.paymentMethod`, `billing.replaceCard`, `billing.spendingAlert`, `billing.setSpendingAlert`, `billing.invoice` |
| Service runtime scope | 5 | `services.setBuildSettings`, `services.autoscaling`, `services.setAutoscaling`, `services.visibility`, `services.setVisibility` |
| Environment lifetime and overlays | 4 | `environments.lifetime`, `environments.setLifetime`, `environments.overlay`, `environments.setOverlay` |
| Custom domain routing | 3 | `domains.routingRecord`, `domains.primaryAddress`, `domains.setPrimaryAddress` |
| Manifest source of truth | 1 | `manifest.sourceFile` |

## Release gate

Use a disposable staging environment before any provider rollout. The independently actionable pass does not grant authority to enable live billing, run deployments, touch DNS, restore/cut over production data, or relax scoped access. Validate actual provider evidence and role boundaries before enabling any limited path more broadly. The legacy raw download route remains separate from the redacted dashboard panes.
