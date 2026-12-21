# AWS hosting preflight for the private beta

Written against branch `review/zenith-dashboard-stubs`, guide input at `821f5873a07ecdc36fe4aaa06065d52058af3367`. Source documentation only; deployment and recovery acceptance remain separately recorded.

**Status: HOLD for live AWS and self-service.** This is an offline operator checklist for the review branch, checked against `37d226e6fc0071cd682bc5d67357107b06fda85a`. Preparing a candidate does not authorize AWS access, registry publication, charges, deployment, invitations, a merge, or production changes. Keep the [reviewed-deployment hold](../../GUIDED-DEPLOY-CONTRACT.md#aws-release-gate-unchanged) in place.

## Name the target before preparing it

| Target | What has to run | What it proves |
| --- | --- | --- |
| **Zenith control plane on AWS** | Web/API, a long-running execution worker, a one-shot migrator, durable Postgres/Supabase services, authenticated Temporal and an HTTPS ingress. | A reachable dashboard, sign-in, and reviewed drafts if their own acceptance checks pass. It does not host users' apps. |
| **Zenith Managed on AWS** | A separately bound Zenith-owned workload account, an isolated build/registry lane and private ECS/Fargate tasks behind HTTPS. | Operator-owned deployment only after the live workload gates pass. The current [Zenith adapter](../../../src/lib/platform/release-zenith.ts) runs in Kubernetes tenant namespaces, not this AWS target. |
| **Customer-owned AWS** | A different account and a [verified delegated connection](AWS-SETUP.md), with separately scoped build, runtime, artifact, network and teardown evidence. | The app is running in that customer's AWS account and costs accrue there. Never interpret connection verification or a plan as deploy authority. |

For the first validation, plan for one isolated operator account in Mumbai, one allowlisted stateless Linux HTTP service, one test workspace, an app hostname separate from the control-plane login origin, and a short expiry. Confirm the customer-owned lane with a different owner-controlled test account. A Compose configuration is not an ECS task definition; the Kubernetes manifests are not a Fargate installer. An already-approved Linux Compose host is a lower-complexity control-plane rehearsal, with a single-host failure domain. For the AWS beta, price and review the actual control-plane topology instead of assuming either example provisions it. Managed Supabase and Temporal reduce that topology's operating burden; requiring both to be operated in your AWS account adds migration, availability and recovery work.

## Offline checks, before credentials

From the repo root on the Node 22 version supported by [package.json](../../../package.json), verify the checkout is clean and at the independently reviewed full SHA (`REVIEWED_SHA`). The last two commands below are independent inventories; an expected nonzero exit still means a gate was not met.

```sh
test "$(git rev-parse HEAD)" = "$REVIEWED_SHA" && test -z "$(git --no-optional-locks status --porcelain)"
node scripts/deploy/pin-digests.mjs --check
node scripts/ops/beta-cost-plan.mjs scripts/ops/fixtures/beta-mumbai-small.estimate.json
```

- **Pins:** at the baseline, the checker refuses the three all-zero API, worker and migrator references in [deploy/k8s](../../../deploy/k8s/README.md). Its listing mode prints the pending items. Do not apply those files, publish them as a staging render, replace a zero with an invented hash, or treat offline syntax as registry evidence. `--resolve` contacts the registry and rewrites files; it is not part of these checks.
- **Cost:** the five-app Mumbai example reports `over-ceiling` (exit 2): **$408.90 estimated including $50 reserve** vs a hypothetical $400 ceiling. The estimator only checks entered assumptions. Reprice the exact window and full fixed baseline, including auth/DB/Temporal, ingress, private endpoints, storage/logs, transfer, rollback overlap and teardown. The small one-task incremental estimate is not the price of a fresh AWS install. Keep a quota and reserve before dispatch; AWS Budgets is a delayed alert, not a hard cap. See [Option B's cost and enforcement](OPTION-B-SELF-SERVICE-BETA.md#reference-aws-cost-and-enforcement).

These commands only exercise synthetic records or print schemas. None migrates a database, talks to a registry or contacts AWS:

```sh
node --test tests/deploy/beta-release-receipt.test.mjs scripts/ops/beta-canary.test.mjs scripts/ops/beta-cost-plan.test.mjs
node scripts/deploy/beta-release-receipt.mjs --schema
node scripts/ops/beta-canary.mjs template
```

## Collect the release inputs, privately

| Input | Must be independently pinned or approved before live validation |
| --- | --- |
| **Scope and spend** | Written approval for exact account, region, environment and allowed operations; start/end UTC, priced ceiling, stop and cleanup owners, quota and teardown reserve. Obtain separate registry/build and live read/change authorization as applicable. No long-lived AWS user credentials. Do not paste access or secret values into Slack, files tracked in Git, or a public status site. |
| **Control-plane artifacts** | Three distinct registry outputs for the *same* reviewed source commit: [API](../../../Dockerfile), [worker](../../../docker/worker.Dockerfile) (target `production`), [migrator](../../../deploy/self-hosted/migrations.Dockerfile). Use clean source and lockfile, intended `linux/amd64` or `linux/arm64` architecture, and compare real manifest bytes and build provenance from the verified build run. Bake the approved site origin and public Supabase settings into the API image; not the service-role secret. The older [Kubernetes instructions](../../../deploy/k8s/README.md) refer to an arm64 publishing path on another branch. This branch's [Release workflow](../../../.github/workflows/release.yml) creates OCI archives from default-branch tags, not published image refs. It does not provide usable release pins for this review SHA. Do not retag an older image or present a local tarball as a published build. |
| **Data, auth, worker** | Exact HTTPS login origin with TLS-preserving ingress and auth redirect configured; Supabase/PostgREST and TLS Postgres linked to the same product/platform authority; transaction-pooler runtime connection and separate direct or session-mode migrator connection. Validate the product SQL migrations (including [0032](../../../supabase/migrations/0032_reviewed_deployment_outbox.sql)) as well as the platform migration ledger; the platform migrator is not a substitute for installing the product migrations. Use an authenticated TLS Temporal namespace, retain keys for recoverable backups, bind private config to the appropriate process, and rehearse restore. |
| **Workflow inputs** | [GitHub App](GITHUB-APP-SETUP.md) with independently approved repository selection and secret references. It is not the dashboard's GitHub sign-in credential. Target restrictions and egress are enforced outside the user-submitted source or AI draft. |
| **App canary artifacts** | One trusted fixture, two different known image digests and one exact HTTPS app origin for version change/rollback. The prebuilt fixture must not be presented as proof that GitHub source built or that customer tenancy is isolated. |

The checked-in [installation input example](../../../deploy/self-hosted/production.input.example.json) is *not* a runnable config. For an approved operator's private input file, check the three release pins before running the local Compose preparation helper. This check reports component names only; it does not check registry availability, authenticity or architecture.

```sh
node --input-type=module - "$PRIVATE_INPUT" <<'NODE'
import { readFileSync } from "node:fs";
import { isPinned } from "./scripts/deploy/pin-digests.mjs";

try {
  const { images } = JSON.parse(readFileSync(process.argv[2], "utf8"));
  const rejected = ["api", "worker", "migration"].filter(
    role => typeof images?.[role] !== "string" || !isPinned(images[role])
  );
  if (rejected.length) {
    console.error("HOLD: invalid image pins: " + rejected.join(", "));
    process.exitCode = 1;
  }
} catch {
  console.error("HOLD: cannot read private installation input");
  process.exitCode = 1;
}
NODE
```

Then, on the operator's trusted host with the approved input outside the checkout (mode 0600) and a **new** private output directory outside the checkout:

```sh
node scripts/deploy/installation.mjs prepare "$PRIVATE_INSTALL" "$PRIVATE_INPUT"
node scripts/deploy/installation.mjs preflight "$PRIVATE_INSTALL"
node scripts/deploy/installation.mjs compose-check "$PRIVATE_INSTALL"
```

`prepare` writes private keys and configuration; `preflight` reports structure only (`networkValidated: false`, `productionReady: false`); `compose-check` needs Docker but does not start services. Pass no secret values as CLI arguments and never print the raw installation or env files. Do not run these commands on live configuration just to collect offline evidence for the branch. The [installation guide](../INSTALLATION.md) covers private modes, auth build arguments and the actual startup procedure. **Packaging verification:** explicitly supply `ZENITH_BETA_PROFILE=aws-private`, `ZENITH_HOSTED_MODE=1` and one or more authorized `ZENITH_WAITLIST_ADMIN_IDS` through the private production input. Verify the profile and hosted mode in both rendered service environments and invite admission in API only; configure the separate GitHub App mounts. This is structural verification only and does not lift the held deployment or establish hosted runtime readiness. Its `readiness` subcommand makes HTTP requests; a migration `--dry-run` also reads the configured database. Neither belongs in an offline rehearsal.

## Release gates, not startup instructions

1. **Approved isolated control-plane drill:** apply only the authorized migration for the known target, then verify worker startup/polling and API readiness, sign-in, and current revision on the intended HTTPS origin. Check the prior control-plane revision can be restored at that same origin. The offline [release-receipt validator](BETA-RELEASE-RECEIPT.md) expects independent build-run provenance, matching publication and runtime observations, completed migration and rollback. A healthy `/api/readyz` response is not revision evidence. Save the receipt and underlying logs privately.
2. **Approved internal AWS canary:** use the [canary runbook](BETA-CANARY.md) with the distinct control-plane release receipt and fresh readback. Deploy the trusted fixture within account, quota and expiry; see the intended revision over TLS, capture attributable logs, exercise pause/drain, prove known-good rollback and confirm cleanup. This is not customer self-service and does not cover arbitrary source.
3. **Real GitHub-to-HTTPS acceptance, each ownership mode:** separately prove selected source and pinned commit → automatically built immutable artifact → verified HTTPS → rollback. Require tenant isolation across two workspaces, build/runtime logs, quota refusal before any work, crash/replay recovery, operation hold and cleanup (including residual charges). Private dashboard admission does not make an app URL private. Keep live deploy unavailable wherever an acceptance gate is missing.

Record the owner, reference and disposition for every gate. Write **HOLD** for anything missing or unverified. A prepared checkout, green fixture, passing receipt validator or working dashboard is not permission to invite users.
