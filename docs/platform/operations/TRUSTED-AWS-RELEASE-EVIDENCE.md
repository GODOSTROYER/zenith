# AWS beta release, observation and recovery

A deployment request, a build result, a healthy target and an HTTPS response answer four different questions. The dashboard displays a public URL only after this immutable revision is tied to a request served by its own running tasks. The private control plane, customer-owned account and Zenith-managed workload account are separate.

## Before enabling an isolated canary

1. Enroll one specific workspace/project/environment/ownership mode and native account/region, build policy, task network, ECS service, route, receiver and storage policy. No migration enables a request, a schedule, an AWS account or expenditure. A held rehearsal is not a deployment or provider observation.
2. Give the worker a separately scoped, read-only observer identity. The gate is `ZENITH_EXECUTION_OBSERVER_BROKER=oidc-v1` and a short-lived web-identity token at `/run/secrets/zenith/observation-web-identity`. Check the STS account and immutable role ID against operator enrollment. Never put credentials in a chat, fixture or URL; never reuse the deploy role.
3. Enroll the exact public hostname, path, target port, ALB/listener/rule/certificate, target group and protected S3 access-log bucket/prefix/owner. The exact delivery prefix denies writes except from the AWS load-balancer logging service. The application is not a trusted producer of this record. Validate the bucket policy, real delivery, regional availability and DNS in an approved canary.
4. Grant only required reads: scoped ECS service/task/task-definition reads; ELBv2 describes for the enrolled route and targets; S3 bucket-policy/read and bounded prefix list; CloudWatch Logs FilterLogEvents for the enrolled task streams. Retention checks need ECR BatchGetImage and BatchCheckLayerAvailability on the retained repository and Secrets Manager DescribeSecret for the pinned references. Some AWS describe APIs cannot be resource-scoped: use a separately approved read profile in an isolated account or keep the gate closed. No secret values, cloud mutations, DNS writes or general deployment privileges belong to the observer.
5. Approve a named operator, separate data-compatibility reviewer, budget, alert threshold and stop/teardown owner. AWS budget alarms are not a spending cap. Live access, changes, spend and branch merge require separate owner approval.

## What earns “last verified”

The worker matches the release digest to the primary rollout, immutable task definition and every running container. The target membership, health, port, HTTPS listener and forwarding rule must match. It then connects to the public, certificate-validated host on an address shared with the enrolled ALB and issues a unique trace ID. Only one AWS-delivered access-log entry for that trace, route, certificate, tenant target IP and successful result binds the request to the intended task. The worker rereads the native task set and release fence before settlement. An arbitrary 200, redirect, application header or log line is not a serving proof.

ALB delivery can lag or be incomplete. A reachable service can legitimately remain unverified. A restarted worker observes the same pending action rather than rerunning it. One transaction publishes the new revision and verified origin, retains its predecessor, and settles the exact workflow stage. “Last verified” is dated evidence, not continuous uptime.

## Log and observation coverage

The Zenith orchestration journal is not provider stdout. Build output is accepted only from independently sealed private job bytes matching their agreed digest and length. Runtime logs require the enrolled log group and prefix plus the actual container and task ID. Disabled, declined, missing or partial collection is shown as such. Stored excerpts are visible only within the actual release and a currently authorized workspace. Redaction suppresses recognizable credentials, not arbitrary application secrets; operators must prevent applications from logging secrets.

Capture limits: 1 MiB and 4,096 entries per source and release, 4 KiB per message, up to 16 task streams per pass, 50 entries per UI page. A task window is at most 24 hours. Stored excerpts and app task samples have a seven-day display horizon. Task count is a scoped native sample, not CPU/memory telemetry, current HTTPS, billing or an uptime SLA.

No scheduled monitor is installed. Only after separate approval for read traffic and costs, configure the independently federated worker, `ZENITH_EXECUTION_OBSERVER_MONITOR=enabled` and its enrolled `ZENITH_EXECUTION_MONITOR_IDENTITY`. Each invocation checks up to eight eligible current releases:

    node_modules/.bin/tsx scripts/ops/monitor-verified-aws.ts --once

A separate bounded retention pass removes *only* already expired operational telemetry, not release, attempt, capsule or serving evidence:

    node_modules/.bin/tsx scripts/ops/monitor-verified-aws.ts --prune-expired

## Recovery and charges

A previous revision ID is not enough. The controller retains the exact previous successful operation and private capsule. An operator's expiring compatibility review must match current and prior operations, target and digests. Independent verification requires retained ECR manifest bytes and layer availability, an active immutable task definition, pinned secret-version metadata, original configuration, still-valid source/target/egress grants and exact workspace membership. This command performs read-only AWS inspection and **records its finite result** locally:

    node_modules/.bin/tsx scripts/ops/review-retained-aws.ts ACTOR WORKSPACE PROJECT ENV CURRENT_DEPLOYMENT CURRENT_REVISION CURRENT_OPERATION

For ongoing self-service, an operator may separately enable `ZENITH_EXECUTION_RETAINED_PREFLIGHT=enabled` on the existing monitor scheduler. Only already data-approved current/prior pairs are eligible for these read-only provider checks. The web UI cannot delegate its own approval, assume a cloud role or start a scheduled task.

Each retained-input read claims a database generation before contacting AWS. An unfinished read holds recovery. A slower earlier result cannot undo a newer failure; after a withdrawal, only a new successful read can support a new approval. Observation sessions use the exact enrolled role and claim-specific STS session at fixed AWS regional endpoints. A deleted image, inaccessible secret version or outdated grant holds recovery. A positive check admits **a new, separately reviewed rollback operation**, not an immediate traffic change. It adopts the prior qualified artifact rather than rebuilding, then needs fresh provisioning, rollout and independent HTTPS proof for its new revision. No database rollback or schema repair is implied. The original deployment's previous URL/output never counts as fresh success.

Resource inventory and final charges require separate trusted feeds. A failed run, empty partial list, timeout or budget alert is not evidence of zero resources, zero spend or released quota. Inventory is dated; exact-operation finalized billing comes from a different producer. This migration does not install a provider inventory/billing importer, and neither observation automatically refunds quota.

## Live acceptance

With two separately authorized disposable targets, one per ownership mode: verify GitHub grant/revocation, a private image build, rollout and actual public origin, then a deliberately controlled replacement and separately reviewed rollback. Confirm real build + runtime output, tenant separation, actual role denials, TLS renewal, spending alerts, teardown inventory and eventual finalized charges. Stop on an ambiguous paid operation; local PG/Temporal/SDK tests alone do not authorize a merge or establish readiness on AWS.
