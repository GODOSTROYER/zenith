# Private beta build review

This branch is an integration review, not a release authorization. It combines the approved homepage redesign (including its closed/open intake behavior) with the dashboard review base and the first set of audited beta fixes. The public site, authentication settings, provider accounts, and default branch have not been changed by preparing this branch.

## What this build changes

- **Entry:** one GitHub onboarding route; scope precondition before project creation; no empty project on a failed setup read; ambiguous creation checks Overview instead of inviting another write. Provider previews are labeled honestly.
- **Serving links:** a configured or reported address no longer appears as a verified production URL. Only an exact known local rehearsal can open as a simulated preview. Hosted preview pages require normal access and scoped reads.
- **Health and logs:** local-only simulation with revision/workspace-scoped reads. Hosted panels show unavailable unless they have appropriate evidence. This does not implement provider metrics or log ingestion.
- **Settings:** project and environment record deletion refuses when hosting, provider or ledger evidence makes removal unsafe or unverifiable. Workspace invitations and admission are explained separately. Platform Settings highlight the actual route.
- **Queue:** an opt-in disposable PostgreSQL evaluator exercises dedupe, contention, fences, reconciliation and retained capacity on ambiguous handoff. This is not wired to the production worker. Migration 0032 and live hold policy are unchanged.
- **Installer:** role-specific private GitHub App file mounts for production installer and joined workers, with custody checks and no secrets in prepared JSON. Actual native Compose and App install/import/revocation must be validated separately.

## Acceptance before authorizing a hosted walkthrough

Use one pinned combined commit and record its build identity. Use only an approved disposable environment and synthetic or otherwise explicitly authorized data.

1. Load the V2 homepage on desktop and phone. Confirm that the hero links to the system overview, example metrics are labeled, and the signed-out call to action matches the actual public-intake setting before and after hydration. Test both settings separately from private-beta admission.
2. Admit one approved test identity before first GitHub OAuth sign-in. Confirm an unadmitted test identity is refused, an admitted visitor can reach Projects, and a workspace invitation does not implicitly grant platform admission. Verify workspace/beta invite scopes separately.
3. From onboarding **and** from Projects, reach the same guided GitHub flow. Install or authorize only the selected test repo. Verify repo, default branch, chosen folder and pinned SHA; show an actionable check for unreadable or revoked access without offering to connect the repo again as though it had never been connected.
4. From the resulting project, review the draft and its environment, scope and estimated cost. Before any apply, stage a non-secret variable and confirm the active revision and deployment history do not change. Test wrong-environment secret access and missing secrets without printing values or calling providers. Do not copy production secrets into staging.
5. While cloud dispatch is held, the AWS surfaces must explain the hold rather than offering a working deployment or publishing a guessed URL. On the local rehearsal path, verify what appears is explicitly labeled simulation and distinguish unavailable health from healthy.

## Additional gates for a real AWS release

- Approved, scoped and separate staging targets for customer-owned and Zenith Managed AWS, with budgets, isolation, expiry and a named stop owner. No release based on account-identity checks alone.
- Real GitHub App installation, revocation and pinned private source; authenticated Temporal worker polling; tested clean install against the pinned images and target Supabase project.
- Durable dispatch into isolated builders, immutable artifacts and redacted real build/runtime logs. A rehearsal, local persistence, or a recorded workflow journal does not prove the live dispatch path.
- For each ownership mode, authorize and observe A → B → A in a small canary, preserving A until B is healthy. Confirm the trusted HTTPS serving revision, a rollback to A, and verified teardown. Project record removal is not provider cleanup.
- Run the permission, mobile, keyboard, loading/empty/error, and degraded-provider matrix on the final tree. Do not promote a tested component or an old preview to a release claim.

See [the operator checklist](./REVIEW-BRANCH-HANDOFF.md) and [Option B](./OPTION-B-SELF-SERVICE-BETA.md) for setup and phase gates.
