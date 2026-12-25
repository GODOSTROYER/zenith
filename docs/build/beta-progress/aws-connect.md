# aws-connect progress

## Done

1. **Verification proves refusal.** The observe, deploy and secret writer roles must refuse a random external ID, no external
   ID, or a token for a connection that does not exist. An accepted decoy or an inconclusive answer leaves the connection
   unhealthy. Results are stored per exact config in `platform.aws_connection_checks`; the credential broker refuses deploy
   and secret-writer sessions without one. Connections verified earlier keep read access and must verify again to deploy.

## Notes for the integrator

- The platform registry requires contiguous versions, so this stream's migration is **69** (`aws_connection_checks`), not
  90 to 94. Renumbering keeps its checksum. After merging, re-run `npx tsx scripts/platform/emit-sql.ts` and refresh the
  inventory in `DEPLOYING.md` and the version lists in `tests/controlplane/{migrations,wave5-compat}.test.ts`.
- Files outside the ownership table that needed small edits: `src/lib/credentials/types.ts` (three denial reasons),
  `src/lib/platform/credentials.ts` (passes the stored proof to the broker), `src/lib/controlplane/db/migrations/**`.

## Proven, and how

- Mocked STS (`tests/credentials/trust-refusal.test.ts`): correct trust, missing or loose conditions, wildcard principal,
  wrong account, throttling, network and expired-token answers, discarded decoy sessions.
- Real PGlite store and broker over mocked STS (`tests/connections/aws-trust-proof.test.ts`).

## Only a live account can prove

- The exact error AWS returns for a refused decoy in each mode, and that a freshly changed trust policy has propagated.
