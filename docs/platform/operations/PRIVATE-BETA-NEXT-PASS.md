# Private beta: first-deploy and recovery review

Base: `d7d7e2287df97317dc50d9ea84e55f5655c3b5a3`. This is an implementation review, not release authorization. No live authentication, AWS account access, provider deployment, DNS changes, production migrations, spend, or merge to master are part of this pass.

## What's implemented

| Surface | Improvement | Evidence boundary |
|---|---|---|
| Empty workspace | GitHub import is the prominent admin CTA; manual and sample projects remain available; non-admin access explained. | Paired component screenshots with synthetic state; real app demo route checked separately. |
| GitHub source | Review pinned repository, branch, root and commit, inferred service/dependencies, missing draft variable names and unresolved decisions. No import-triggered deploy. | Source fixtures; not a live GitHub App install. |
| Review reservation | Explicit opt-in `deploy.reserveReviewed`; immutable reviewed hold, scoped retry/cancel tombstone, worker fence. | Database tests and local validation-only worker; **not** a hosted builder/provider execution lane. |
| AWS ownership | Admin-only read-only ownership check; distinct customer-owned AWS and Zenith-managed evidence contracts. | Same source/target offline fixtures; no STS, IAM, build or runtime proof. Missing/ambiguous evidence remains unconfirmed. |
| Settings | AWS-only cloud picker and connection routing, disabled unsupported options, stale environment choice refusal, draft vs recorded config comparison. | Actual component screenshots, staged/recorded synthetic data. No provider credentials read or validated. |
| Recovery | Separate the latest failed attempt from recorded last release; link its exact run journal, qualify reported addresses, strengthen rollback and cleanup evidence. | Local fixtures and offline canary checker. No public URL from a DB pointer or a submitted observation. |
| Browser checks | V2 Plan-first keyboard interactions replace retired Bento assertions; closed intake and open dialog explicitly differ. | Local/demo browser only; hosted OAuth/import and native AWS remain separate. |

## Safe execution boundaries

Migrations 0034/0035 add cancellation and validation-only leases. They have not been applied on the hosted database. No default flag flip, release of the existing AWS private-beta dispatch hold, automatic deploy on import or push, or ordinary worker access to held receipts. The local inspector must not receive provider credentials. The optional AWS ownership reporting witness is intentionally not installed by this pass; see [AWS ownership preflight](./AWS-OWNERSHIP-PREFLIGHT.md). The existing [operator handoff](./REVIEW-BRANCH-HANDOFF.md) remains relevant.

## Before inviting users

1. Validate the final clean install and hosted invitation → GitHub OAuth → separately authorized GitHub App install/revoke → private repo import, confirming exact selected root and commit.
2. Complete production durable dispatch to tenant-isolated build/runtime with immutable images, redacted provider outputs, bounded quota and explicit approval. Keep held reservations cancelable even when a provider cannot be reached.
3. Prove two independently scoped, priced AWS canaries with the same owned test repo. Zenith Managed Kubernetes is not proof of Zenith-operated AWS. Verify permissions, quota, workload separation, exact serving digest/HTTPS, rollback and teardown for each. Keep the public link hidden until trusted serving evidence.
4. Confirm capture evidence against actual authenticated states and supported viewports; local screenshot fixtures are not live product evidence. Test negative/empty/stale/denied states and keyboard navigation. Run clean dependency installation, full build, typecheck, lint and CI against the reviewed commit before rollout.

Do not infer production readiness from targeted unit tests, a local PostgreSQL evaluator, recorded deployment status, an identity-only connection check, or a screenshot. No live deployment is authorized by this review.
