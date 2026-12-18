# Zenith redesign: 66-item acceptance register

**Review-only scope.** The eleven decisions select what to build and validate in
local fixtures. They do not grant staging or production access. Do not provision
infrastructure, link real accounts, run provider commands, charge, change DNS,
restore real data, promote, cut over, or tear down an environment. Local proof
does not make the redesign ready to merge or deploy.

[Decision evidence register](decision-evidence.json) maps all 66 IDs
(**30 reads, 36 writes**) to their approved scope and acceptance checks. The
[stub ledger](STUBS.md) lists definitions; the
[runtime status](STUB-STATUS.md) describes the prior 62-item pass. Neither a
definition nor its removal is evidence of provider behavior. The older blocked
items (external DB setup, accepting live drift, measured CPU projection and
withdrawing a DB switch) stay separate.

## AWS direction

**AWS is the default target to design for and the first candidate for a future
Zenith-managed pilot.** This is not a runtime selection or account authorization.
The present `zenith` provider is Kubernetes-backed, its managed database adapter
is Neon, and managed object storage has an S3-compatible interface with an AWS
IAM endpoint default. The existing bring-your-own AWS provider is a separate
lane. No new AWS runtime registration, automatic fallback to BYOC, assumed
managed RDS support, or live infrastructure verification follows from this
choice. See the [current managed platform contract](../platform/MANAGED-PLATFORM.md).

## Sequence by dependency, not by number of IDs

| Order | Decision | IDs | Local target | Keep out of this round |
| --- | --- | ---: | --- | --- |
| 1 | Manifest source of truth | 1 | Stored draft is authoritative; generated YAML is an export. | Git sync or linked-file claim. |
| 1 | Project permissions | 7 | Keep workspace roles and existing environment policy; hide and refuse project grants. | Project-only invite widened to workspace access; per-person deploy overrides. |
| 1 | Environment lifetime and overlays | 4 | Persistent by default; mark an opted-in preview expired for review. | Automatic teardown or general overlays. |
| 2 | Sandbox runtime | 11 | One fixture service and one synthetic DB; scoped restart, health and connectivity state. | Provider sessions, real network targets and success inferred from a requested action. |
| 2 | Observability and alerts | 8 | One labeled fixture source for latency, CPU, errors and logs; preview or local threshold configuration. | External notifications, measured claims from synthetic or missing data. |
| 2 | Billing and spend | 5 | Off by default; if exercised, masked synthetic/test-mode contract and in-product alerts only. | Live cards, sessions, invoices, charges or notifications. |
| 3 | Backup and restore-to-copy | 9 | Local synthetic backup, separate unbound copy, readback and cleanup. | Production data or a binding change. |
| 3 | GitHub and auto-deploy | 7 | Synthetic installation and one selected repo/branch; delivery, stale branch and retry checks. | Real installation or automated dispatch. |
| 3 | Service runtime scope | 5 | Dockerfile precedence; one-provider capability semantics and test flags for scaling and private visibility. | Live build, scale or exposure change; promises of provider parity. |
| 3 | Custom domain routing | 3 | Preview a CNAME for a fixture subdomain. | Apex domains, automatic redirects, DNS/TLS probes or writes. |
| 4 | Recovery and promotion | 6 | Revision-bound preview, affected-resource diff and approval rules. | Selective promotion, provider execution and database cutover. |

## Local review gate

- [ ] Pin the exact revision (including fixtures) under review. Ensure data is
  disposable and synthetic. Explicitly set local/fixture mode and keep any
  provider, payment, delivery, notification or scheduler integration disabled.
  A read-only provider request is still out of scope.
- [ ] Check the real entry point, including the UI, status text and durable state
  where applicable. Use the feature's tests, then run the redesign tests, type
  check and lint for affected files. The dashboard browser smoke is loopback
  only; use it only with a seeded local demo and no external integrations. Do
  not use a live acceptance, deploy, migration or provider smoke command.
- [ ] For implemented operations, test the missing provider case, workspace and
  environment scope, role boundary, invalid inputs and stale revisions. For a
  local write show that an invalid, duplicate or canceled request leaves the
  expected state and does not dispatch an external effect. For a disabled
  feature show the truthful UI and a deny or no-op at the server boundary if
  one exists. Hiding a button alone does not test access control.
- [ ] Verify operation records separately from state. For recovery, the source
  and bindings stay unchanged; for observability, absence/staleness is visible;
  for routing, a record is not proof of serving; for billing, an estimate is
  not a charge. Record test skips and hold unsupported cases rather than
  treating a mock, green screenshot, passing lint or test count as live proof.
- [ ] Update only evidence that was checked on the integrated revision. Record
  failures and unresolved parts alongside passes. Compare new routes and jobs
  with existing authentication, tenant-scope and route-inventory tests. Inspect
  the final diff for provider defaults, deployment hooks, credentials and
  real data.
- [ ] If preparing the authorized GitHub review-branch update, require the
  branch-specific deployment guard on the exact candidate. Confirm no PR,
  merge, workflow dispatch or deploy is part of the operation; the config
  gate alone does not verify GitHub Actions or an external CI/CD integration.
  Share only sanitized test summaries and public-safe source references.

Dependency-free, offline structural check from the repo root:

```sh
node --test scripts/redesign/decision-acceptance.test.mjs
```

For the candidate destined for `review/zenith-dashboard-stubs`, also require
its explicit no-Vercel-deployment entry. This command only reads files:

```sh
ZENITH_REVIEW_PUBLICATION=1 node --test scripts/redesign/decision-acceptance.test.mjs
```

### Recording evidence

Track a row by its ID in `localEvidence`. No record means **unverified within
this round**, not implemented or failed. A scope decision and a test outcome are
different:

- `fixture-pass`: the allowed fixture, preview or replacement passed. Include
  repo-relative implementation paths in `entrypoints`, and `tests` as
  `{"path":"tests/…","case":"exact test text or stable fragment"}` entries.
- `disabled-pass`: a deliberately unavailable feature was checked; reference
  the implementation and test in the same way. It is not an implemented
  capability.
- `partial`: only part of the acceptance check was exercised; give the precise
  limit and include the references for what passed.
- `blocked`: a prerequisite is missing or the gate did not pass; record the
  reason rather than citing a success.

Each result needs a short `note`. Record the pinned revision, commands, actual
results and any baseline failures in the integration handoff. The offline
register test verifies coverage, vocabulary, references and branch policy. It
does **not** run the referenced tests, validate product behavior or certify a
release. Never put real credentials, provider IDs, raw logs, real billing
records or copied user data into the register.

## Future staging: stop until separately authorized

For any later one-provider pilot, confirm separate approval for the exact
account and environment; designate an owner, an expiry and a hard spending
limit; name the scoped identity, allowed reads and writes, service, synthetic
DB and cleanup owner. Start with read-only observation. Only then consider a
bounded operation followed by independent readback, failure/retry rehearsal and
cleanup evidence. GitHub installation, a staging subdomain, test billing and
any additional identities require their own scope. A passing restore does not
authorize a switch. Before considering any promotion or cutover, require a
named approver, exact target/revision and a rehearsed rollback or reconciliation
plan. No staging or production go decision is recorded here.
