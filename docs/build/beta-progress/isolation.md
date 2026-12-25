# isolation

Branch `claude/beta-isolation`. Done; nothing in progress.

## Done

- **Build egress guard** covers static-site builds as well as Dockerfile builds. Repository code runs in an unprivileged child
  container without the build role. It reaches TCP 443 on allowlisted hosts, and TCP 80 on the official Debian, Ubuntu and
  Alpine mirrors only. Metadata, the credentials endpoint, private
  ranges, the build container and DNS are refused; allowlisted names are pinned to addresses before the build starts. The build
  aborts if the guard is not first in its chains.
- **Runtime egress** is TCP 443 to public addresses, plus groups of the same environment. Security groups cannot deny, so the
  rule lists the public ranges. One group per workload, one network per environment, no path between environments.
- **Role trust**: a build role serves its own project in its own account. Roles for ECS tasks, EventBridge and the EKS cluster
  serve their own account. EC2 and Lambda document no such condition, so their roles have none; the table is in
  `compute/support/tf.ts`.
- **Pinned images** may name a `zenith-*` repository only when it is a registry of the same environment.
- **EKS nodes** use the same public HTTPS ranges as workloads. An interface VPC endpoint needs its own rule.
- **Secrets kept in the customer's cloud account** are refused for AWS services at review, apply and rollback, in plain words,
  before a revision is written.
- **CI**: the `build-guard` job runs the container test of the build guard and requires every scenario by name.
- **Policy harness** (`tests/adversarial/isolation`): two workspaces and two environments in one account, from the real compiler
  output and the shipped CloudFormation template.
- **Adversarial suite**: routes that take a tenant id in the query or body, attacked by a signed-in caller with a second factor;
  secret references; build output that imitates Zenith's markers.
- **Live test for the owner**: `tests/adversarial/live/two-workspaces.ts`. Usage, expected refusals and teardown are in its
  header. It has never been run against AWS.

## Decisions to know

- Deployed apps may reach the internet over HTTPS. Plain HTTP and other ports are refused.
- `apt` and `apk` work with the plain-HTTP mirrors stock images use, because those tools check package signatures. Nothing else
  fetched over port 80 is checked. The rule is by address, so other sites on a mirror's address are reachable on port 80 too.
  Hosts an operator adds are HTTPS only.
- Runtime DNS uses the VPC resolver. Security groups do not filter it.
- The build allowlist is by address, so other names served from an allowlisted address are reachable too.
- Each workload has 46 egress rules (the default quota is 60 per group).
- Use one AWS account per workspace.

## Requests

- **aws-connect**, `src/lib/credentials/aws/session-policy.ts`, `logGroupPrefixes`: add `` `/zenith/${name}-` ``. The runtime log
  group is `/zenith/zenith-<env>-<service>` (`logGroupNameFor`), so a `logs.read` session is refused its own runtime logs.
- **aws-connect**, same file, `ecsServicePolicy`: clusters are named `zenith-<env>-<service>`. Use `service/${cluster}-*/*` and
  `cluster/${cluster}-*`; `service.restart` and `service.scale` sessions are refused their own service today.
- **import**, the deployment review in `src/app/(product)/p/[slug]/setup/**`: tell the user "Your app can reach the internet over
  HTTPS. Other outbound traffic is blocked, except to this environment's own services." No screen says it yet.

## Proven, and how

| Claim | Evidence |
| --- | --- |
| The guard refuses everything listed above, and allowlisted HTTPS works | Local container run, `node scripts/ci/run-gate.mjs build-guard --run`, 7 of 7, with a control run without the guard. Local, not AWS |
| An unmodified `RUN apt-get update` works through the pins, and fails when an index is altered | Same run. The mirror is a local container that serves Debian's real signed indexes on port 80 |
| App, build, execution, events and flow-log roles of one environment are refused on everything of another | Offline policy evaluation of generated documents, 6 pairs, positive and negative controls. `iam-evaluator.ts` lists what it does not model |
| Routes, vault and secret delivery refuse another workspace | Tests on the real request layer, vault and compiler, with the identity provider and AWS mocked |
| The live script starts only when confirmed, never counts an unknown answer as a refusal, and removes what it made | Offline tests with mocked clients; its shell probes also ran in both container images without a network |

## Only a live run can prove

- AWS enforces these policies, boundaries and trust documents, including the build role's `aws:SourceArn` condition when
  CodeBuild creates and starts the project.
- The guard works inside CodeBuild's own container, and does not disturb its agent or log delivery.
- Real metadata and credentials endpoints, resolver addresses and Fargate's link-local behaviour.
- ECS, EventBridge and EKS send `aws:SourceAccount` for these roles. AWS documents it for the ECS task role; the page for the
  execution role, which has the same principal, does not mention it.
- Image pulls, logs and secrets work over the listed public ranges, and other traffic is dropped.
- The build images can be pulled from the public registry in the customer's account.
