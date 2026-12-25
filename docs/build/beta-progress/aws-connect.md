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

## In progress

3. Bind each release to its exact account, region, connection and binding version.

## Next

4. Session policies for apply and deploy sessions. 5. Consistent provider choices.

## Notes for the integrator

- The platform registry requires contiguous versions, so this stream's migration is **69** (`aws_connection_checks`), not
  90 to 94. Renumbering keeps its checksum. After merging, re-run `npx tsx scripts/platform/emit-sql.ts` and refresh the
  inventory in `DEPLOYING.md` and the version lists in `tests/controlplane/{migrations,wave5-compat}.test.ts`.
- Files outside the ownership table that needed small edits: `src/lib/credentials/types.ts` (three denial reasons),
  `src/lib/platform/credentials.ts` (passes the stored proof to the broker), `src/lib/controlplane/db/migrations/**`.

## Proven, and how

- Mocked STS (`tests/credentials/trust-refusal.test.ts`): correct trust, missing or loose conditions, wildcard principal,
  wrong account, throttling, network and expired-token answers, discarded decoy sessions.
- Real PGlite store and broker over mocked STS and IAM (`tests/connections/aws-checks.test.ts`).
- Mocked IAM serving the policies rendered from the real template (`tests/credentials/aws/deploy-permissions.test.ts`):
  missing and excessive actions, missing boundaries, unreadable or malformed policies.
- Templates: `tests/credentials/bootstrap-templates.test.ts` (sizes, statement inventory, OpenTofu copies up to date).
  `cfn-lint` and `tofu validate` were **not** run in this session.

## Only a live account can prove

- The exact error AWS returns for a refused decoy in each mode, and that a freshly changed trust policy has propagated.
- That the observe role can read the bootstrap's roles and policies with the two new statements, and that the policies as
  read allow every call a real deploy makes (service control policies and resource patterns are not evaluated).
