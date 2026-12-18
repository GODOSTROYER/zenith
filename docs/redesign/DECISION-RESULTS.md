# Selected decisions: review-branch results

This is the implementation report for the 66 entries in the [acceptance register](DECISION-ACCEPTANCE.md), not an assertion that they are live or all closed. Previous status for the other 62 entries is in [STUB-STATUS.md](STUB-STATUS.md). Prototype panels and generated fixtures remain separate from provider authority.

| Area | Entries | Available in the local review build | Still off or unverified |
|---|---:|---|---|
| Sandbox runtime | 11 | Guarded local rehearsals of restart/status/cancel, health check run/status/cancel, binding, and DB reachability/status. Custom draft health path can be saved and cleared; reconnect is a review-only read. | No real provider reconnect, service restart, network/DB probe or operated health check. |
| Backup and restore-to-copy | 9 | Scoped historical readback and in-memory synthetic list/get/policy, backup/cancel, restore/cancel, readback checks and scratch discard. | No real backup policy, scheduled execution, provider copy or connection change. |
| Observability and alerts | 8 | Local opt-in metrics and logs reader scoped to a deployed Sandbox revision, explicit missing/stale/refused data and threshold preview. | No read from a real provider, no published alert rule or notification; three service-panel example metric chips remain separately labeled. |
| Project permissions | 7 | Workspace-only roles, copy-only project link, and explicit refusal to broaden scoped invites or grants. | Per-project/per-person/environment access remains intentionally unavailable. |
| GitHub and auto-deploy | 7 | Local single-repo/branch staging rehearsal with evidence and skipped stale/duplicate deliveries; disconnected source UI correctly shows auto-deploy off. | No live installation, events, webhooks, registry credentials or real deployment authorization. |
| Recovery and promotion | 6 | Scoped drift, whole-revision and recovery review; pre-existing approval-gated whole promotion and rollback preserved. | Selective promotion, new provider recovery execution, DB switch and approval remain off. |
| Billing and spend | 5 | Dashboard makes billing unavailable without fake invoices/cards, retains existing estimates and environment budgets. | No workspace invoice or card action, spend notification write, Stripe integration or live charging. |
| Service runtime scope | 5 | Dockerfile precedence and draft-only autoscaling/visibility facts. | Build command override, replica-policy writes, private routing changes and measured provider support aren’t available. |
| Environment lifetime and overlays | 4 | Opt-in local Sandbox preview review deadline and readback; no automatic teardown. | General overlays read/write intentionally deferred. |
| Custom domain routing | 3 | Read-only staging CNAME target from exact workspace, environment and verified-scope configuration when explicitly enabled. | No DNS writes, apex/redirects, primary-host changes, or verified live DNS/TLS. |
| Manifest source of truth | 1 | Stored Zenith draft as authority, redacted YAML export; no implied Git link. | Git-first path/reference and synchronization remain unavailable. |

The cloud picker offers AWS as the only selectable external cloud; other providers remain visible as disabled options in the redesign. Existing environments and connection-health readback are not reassigned. Zenith-managed is a separately configured substrate; AWS is the first planned hosting target, not an automatic fallback. Sandbox and LocalStack remain distinctly labeled local paths.

Do not run this branch against production or merge on fixture evidence. Verify the intended provider in a separately approved disposable environment with a named owner, expiry, hard spend ceiling, synthetic fixtures, scoped targets and explicit cleanup. Do not enable cutover or promotion merely because the rehearsal succeeded.
