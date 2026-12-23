# Zenith private beta handoff

Written against branch `review/zenith-dashboard-stubs`, guide input at `821f5873a07ecdc36fe4aaa06065d52058af3367`. Source documentation only; deployment and recovery acceptance remain separately recorded.

**Branch:** `review/zenith-dashboard-stubs` in `GODOSTROYER/zenith`. Do not merge to `master`. **Release decision: not ready for customer deployments.** Bringing the dashboard online is a separate milestone from enabling deployments.

## Product scope

The approved private beta is invite-only, end-to-end self-service: connect GitHub, select repos (one source repo per project), review evidence-backed infrastructure recommendations, then explicitly click Deploy. Zenith handles the build and rollout after that click. The experience must include isolated workspaces, environment variables, deployment logs, verified HTTPS, rollback, and cleanup. Both customer-owned AWS and Zenith Managed AWS are required. A guided AWS canary is an internal engineering milestone, not the user-facing beta. Leave non-AWS choices visible but disabled with a single “Coming soon” label.

## Start here: control plane

1. Check out this review branch and pin the intended commit before building. Read the self-hosted installer and env template at that commit. Check architecture, CPU, disk, Docker/Compose availability, existing Caddy config/listeners, and whether resident services will restart after reboot. Require compatible images for the actual architecture. Preserve existing Caddy routes and unrelated workloads. Back up affected config before editing; use an authenticated operator shell and verify host identity through a trusted channel.
2. Use the dedicated Supabase project. Configure the public site URL and exact app callback `/auth/callback`; the GitHub OAuth app must use the Supabase provider callback `/auth/v1/callback` on the Supabase project host. Apply the product/Auth migrations before registering the `public.zenith_before_user_created` hook, then apply the separate platform migrations using the appropriate direct or session connection, with runtime and migrator pointed at the same project. Enable the GitHub provider. On a fresh project, check Auth Users first: if the authorized operator does not exist, use the approved administrative admission path to admit that operator’s exact GitHub sign-in email before their first sign-in. The current Auth hook (Supabase migrations 0028/0033) can establish a waiting GitHub or Google identity. Creating that identity does not grant product access: the AWS private profile requires verified admission before workspace provisioning or project access, regardless of the global-open setting. Once the approved operator signs in, copy the real Auth user UUID into the private installer input as `ZENITH_WAITLIST_ADMIN_IDS`. Setting that variable does not create an Auth user. Keep the hook and app gate enabled; do not open sign-up to bootstrap an operator. Keep service-role and DB credentials server-side. Rebuild the dashboard with the correct public project URL, publishable key, GitHub provider setting, and site URL. Check invited sign-in and that an uninvited account cannot read or create workspaces.
3. Self-host Temporal with its own beta namespace and isolated persistence. Use private connectivity and TLS. For a new production installer preparation, either supply a real `ZENITH_TEMPORAL_API_KEY` over TLS or explicitly select the [self-hosted client-certificate mounts](../INSTALLATION.md#self-hosted-temporal-with-client-certificates). Never re-prepare a running installation to change authentication. Local file checks do not establish a valid handshake, namespace access or worker polling. Do not use dummy credentials or expose Temporal or Postgres publicly. Verify anonymous/wrong-namespace rejection and run a harmless worker job before enabling any real workflow.
4. Serve the dashboard using HTTPS through Caddy. Validate the origin, DNS, cert, API/worker readiness, auth redirects, and rollback of the hosting change. Record exact health checks and the running image digests. Keep AWS deployment disabled.

## Then: source integration

- GitHub sign-in is not private repository access. Configure a separate Zenith GitHub App with read-only Contents and Metadata, scoped to selected repos. New production installer preparations can opt into [scoped API/worker file mounts](GITHUB-APP-SETUP.md#self-hosted-installation-tool). Configure them on the native Linux Docker host and verify private import and revocation with an explicitly authorized test App/repository; local packaging checks are not live evidence. Keep credentials outside the repository and chat. Do not treat a successful OAuth sign-in as a successful App install.
- Create or use explicitly authorized private fixtures. Use two projects only if useful to test per-repo scoping/denial, not as a product requirement. Prove install, selected-repo visibility, import, revocation, and isolation across workspaces. Import pins a source SHA and finds the build context; it is not an automatic full-stack deploy. Show uncertain or missing requirements explicitly and require plan review.
- Start with static detection. Model enrichment is optional and needs separate server/worker configuration, approved access and explicit consent when sending source to a model. Do not block basic repo import on an AI key.

## Remaining release gates

| Gate | Required evidence |
| --- | --- |
| Durable deployment admission | Actual route/worker uses an atomic reservation, durable queue or outbox, and enforces quota, retries, idempotency, cancellation and reconciliation. Migration 0032 and offline fixture coverage alone do not prove this. |
| Build and runtime isolation | Scoped source access, isolated build/runtime identities, restricted egress and secret access; demonstrate that one workspace cannot reach another workspace’s resources. |
| Customer-owned AWS | Verify provider ownership and least-privilege observe/deploy permissions with a per-connection trust constraint. STS identity alone is not a deployment permission check. |
| Zenith Managed AWS | Provide an operated AWS workload account, managed builder/runtime wiring and per-workspace isolation. Legacy Kubernetes/Neon paths and the AWS picker do not prove this mode. |
| Rollout and diagnostics | Actual build and runtime logs, health checks and independently verified serving revision over HTTPS. Do not publish the URL based on rollout intent or a generic 200. |
| Rollback and cleanup | Return from revision B to known-good A, verify revision A over HTTPS, and verify resource teardown. Failed or inconclusive provider readback must not claim success. |
| Cost and incident guardrails | Agree on account, region, workload DNS zone, spend ceiling, expiry/cleanup and stop owner. Enforce admission limits and teardown; billing alerts are not spending caps. |

Run the full internal canary in each authorized ownership mode before enabling invites for deployment. Capture evidence from the exact commit and environment; previous demo canaries and fixture tests do not count as live acceptance.

## For the agent taking over

Use the owner's authorized SSH session and browser contexts. Do not reuse the SSH key previously shared in chat; confirm revocation and use a securely provisioned replacement. Keep host fingerprints, access details, Supabase connection strings, app secrets, API keys and user data outside this public repo. Access to a browser or shell is not authorization for unrelated account changes. Check current host state rather than relying on earlier snapshots. Repo review work may continue on this branch; live AWS access, deployments, spend, and merging require separate approval. Report each check as passed, failed, or not run. Never report an offline check as an end-to-end test.

## Repository map

- `docs/platform/operations/OPTION-B-SELF-SERVICE-BETA.md`: scope, phases and gates.
- `docs/platform/operations/AWS-HOSTING-PREFLIGHT.md`: current preflight and provider status.
- `docs/platform/INSTALLATION.md` and `scripts/deploy/installation.mjs`: packaging, hosted intent and invite-only profile.
- `docs/redesign/GITHUB-GUIDED-IMPORT.md`: source setup and inference limits.
- `docs/platform/operations/LOCAL-DEPLOYMENT-REHEARSAL.md`: offline queue and deployment rehearsals.

The offline update includes source-plan and port confirmation, AWS identity wording and target checks, installer profile parity, and fail-closed reachability and rollback evidence. Nothing in this update turns on production AWS dispatch.

The checked-in UI inventory is in `docs/redesign/STUBS.md` and `docs/redesign/STUB-STATUS.md`. Treat those as the UI triage list, not as evidence for cloud readiness. Start with the release gates above for the beta critical path.
