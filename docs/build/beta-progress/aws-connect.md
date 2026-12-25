# aws-connect progress

## Done

1. **Verification proves refusal.** The observe, deploy and secret writer roles must refuse a random external ID, no external
   ID, or a token for a connection that does not exist. An accepted decoy or an inconclusive answer leaves the connection
   unhealthy. Results are stored per exact config in `platform.aws_connection_checks`; the credential broker refuses deploy
   and secret-writer sessions without one. Connections verified earlier keep read access and must verify again to deploy.
2. **Deploy-permission check.** Verification reads the deploy role's policies, the trust policies and the six boundaries and
   compares them with `compiler-actions.ts`. Missing actions, excessive access, missing boundaries and unreadable policies
   leave the connection degraded and unable to deploy. `awsDeployReadiness` (pure) and `loadAwsDeployReadiness` in
   `src/lib/connections/aws-readiness.ts` answer "may this connection deploy now"; unknown or older than 7 days is no.
   Existing stacks need one update with the same parameters (two read-only statements on the observe role).
   Policy readback is used instead of `iam:SimulatePrincipalPolicy`; the reasons are in `deploy-permissions.ts`.
   The OpenTofu module now renders the name suffix in every resource pattern, as the CloudFormation template does.

3. **Release binding.** `src/lib/connections/aws-release-binding.ts` keeps one row per environment in
   `platform.aws_environment_bindings`; its version advances when the connection, its config, its rotation count, the account,
   the region or the project changes. `reviewAwsRelease` returns the exact target to store with a review and
   `recheckAwsRelease` refuses it at dispatch when anything changed. Both also apply `loadAwsDeployReadiness` and
   `validateAwsBetaTarget`. Nothing calls them yet; see Requests.
4. **Session policies for apply, destroy, deploy, rollback and drift repair.** They deny changing, deleting or retagging
   another environment's tagged resources and creating anything as another environment. They do not shorten the list of
   allowed actions: about 250 actions do not fit in 2,048 characters. Limits are in the `session-policy.ts` header.

5. **Provider choices.** Under and outside the beta profile, `/platform/connections` shows Google Cloud, Azure and Oracle
   disabled under one "Coming soon" label. Existing connections to them stay manageable and the server API is unchanged.
   Outside the profile, Kubernetes and Zenith managed stay available: they have their own gates.

Also: `logs.read` sessions can read the runtime groups `/zenith/zenith-<env>-<name>`, only when the group carries this
environment's `zenith:environment` tag. Exported: `runtimeLogGroupPrefix`. A group without the tag is refused.

Also: rotating an external ID keeps offering the same new ID until it verifies, so the customer can trust it first.

## Requests

- **queue, review** (`src/lib/bridge/deploy.ts`, `proposeDeployment`, after the `privateWorkflowBlock` check). For an AWS
  connection when `awsPrivateBetaEnabled()`:
  `const target = await reviewAwsRelease(await bridgeDeps().connectionSql(), { workspaceId: ctx.workspaceId, projectId: env.projectId, environmentId: env.id, connectionId: env.connectionId, region: env.region });`
  `if (!target.ok) return { ok: false, summary: "Deployment was not proposed.", error: target.message };`
  Store `target.reviewed` unchanged with the review or operation input.
- **queue, dispatch** (in the worker, right before the first deploy session; `ec` is the execution context):
  `const check = await recheckAwsRelease(sql, { workspaceId: ec.workspaceId, projectId: ec.product.project.id, environmentId: ec.environmentId, connectionId: ec.product.environment.connectionId, region: ec.product.environment.region }, storedReviewed, { resourceTypes });`
  `if (!check.ok) throw new StepFailedError(check.message);`
  `resourceTypes` are the plan's OpenTofu types. A missing stored target is refused, so older operations need a new review.
- **owner of project settings** (`src/app/(product)/p/[slug]/settings/connections.tsx:297`): the provider select says
  "planned — cannot be connected yet" or "plans and exports only"; disable every `isUpcomingCloudOption(p.id, awsOnly)`
  provider and label it "Coming soon".
- **guardrails** (`src/components/panels/environment-create/create-form.tsx:105-106`): use
  `isUpcomingCloudOption(c.provider, awsOnly)` for `outsideBeta` and `"Coming soon"` for its reason, so the same clouds are
  disabled outside the profile.
- **owner of the landing page** (`src/app/page.tsx:88`, `src/app/_landing/cloud-orbit.tsx:68`): "Planned · later" and "Coming
  later" should read "Coming soon". Onboarding and the cloud accounts screen already use that label.
- **owner of CI** (`.github/workflows/ci.yml`, `tofu` job): run `tests/credentials/bootstrap-templates.test.ts` with
  `ZENITH_TEST_TOFU=1` and the pinned `tofu` on `PATH`. Its `tofu validate` and `tofu test` of `deploy/aws/tofu-module` are skipped everywhere today.
- **orchestrator**: add `ZENITH_BETA_AWS_REGION`, `ZENITH_BETA_AWS_CONTROL_ACCOUNT_ID`, `ZENITH_BETA_AWS_MANAGED_ACCOUNT_ID` and
  `ZENITH_BETA_AWS_MANAGED_TARGET_ID` with `node scripts/ops/env-inventory.mjs --write`. `tests/ops/env-inventory.test.ts`
  fails until then.

## Notes for the integrator

- The platform registry requires contiguous versions, so this stream's migrations are **69** (`aws_connection_checks`) and **70**
  (`aws_environment_bindings`), not 90 to 94. Renumbering keeps its checksum. After merging, re-run `npx tsx scripts/platform/emit-sql.ts` and refresh the
  inventory in `DEPLOYING.md` and the version lists in `tests/controlplane/{migrations,wave5-compat}.test.ts`.
- Files outside the ownership table that needed small edits: `src/lib/credentials/types.ts` (three denial reasons),
  `src/lib/platform/credentials.ts` (passes the stored proof to the broker), `src/lib/controlplane/db/migrations/**`.

## Proven, and how

- Mocked STS (`tests/credentials/trust-refusal.test.ts`): correct trust, missing or loose conditions, wildcard principal,
  wrong account, throttling, network and expired-token answers, discarded decoy sessions.
- Real PGlite store and broker over mocked STS and IAM (`tests/connections/aws-checks.test.ts`).
- Real PGlite store (`tests/connections/aws-release-binding.test.ts`): changed connection, account, region, project,
  rotation and rotation back, revoked, expired, foreign workspace, operator accounts, concurrent reviews.
- A small IAM evaluator over the generated session policies (`tests/credentials/session-policy.test.ts`): every compiler
  action stays allowed on this environment's and untagged resources; changes to another environment's are denied.
- Mocked IAM serving the policies rendered from the real template (`tests/credentials/aws/deploy-permissions.test.ts`):
  missing and excessive actions, missing boundaries, unreadable or malformed policies.
- `tests/platform/deploy-e2e.test.ts` runs the composed deploy over the real broker with a stored trust proof (its Temporal
  part is skipped locally).
- Templates: `tests/credentials/bootstrap-templates.test.ts` (sizes, statement inventory, OpenTofu copies up to date).
  `cfn-lint` and `tofu validate` were **not** run in this session.

## Only a live account can prove

- The exact error AWS returns for a refused decoy in each mode, and that a freshly changed trust policy has propagated.
- That the observe role can read the bootstrap's roles and policies with the two new statements, and that the policies as
  read allow every call a real deploy makes (service control policies and resource patterns are not evaluated).
- That AWS accepts the deploy session policy together with the session tags (packed size), and which services send
  `aws:ResourceTag` for each call, including the four log reads (documented by AWS, not tried here).
