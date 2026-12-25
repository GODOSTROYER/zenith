# isolation

Branch `claude/beta-isolation`. Done; nothing in progress.

## Done

- **Build egress guard** covers static-site builds as well as Dockerfile builds. Repository code runs in an unprivileged child
  container without the build role. It reaches TCP 443 on allowlisted hosts only. Metadata, the credentials endpoint, private
  ranges, the build container and DNS are refused; allowlisted names are pinned to addresses before the build starts. The build
  aborts if the guard is not first in its chains.
- **Runtime egress** is TCP 443 to public addresses, plus groups of the same environment. Security groups cannot deny, so the
  rule lists the public ranges. One group per workload, one network per environment, no path between environments.
- **Build role trust** is limited to its own project in its own account.
- **Policy harness** (`tests/adversarial/isolation`): two workspaces and two environments in one account, from the real compiler
  output and the shipped CloudFormation template.
- **Adversarial suite**: routes that take a tenant id in the query or body, attacked by a signed-in caller with a second factor;
  secret references; build output that imitates Zenith's markers.
- **Live test for the owner**: `tests/adversarial/live/two-workspaces.ts`. Usage, expected refusals and teardown are in its
  header. It has never been run against AWS.

## Decisions to know

- Deployed apps may reach the internet over HTTPS. Plain HTTP and other ports are refused.
- A Dockerfile that installs packages from plain-HTTP mirrors (`apt` on Debian and Ubuntu images by default) fails behind the
  guard. Switch the mirror to HTTPS in the Dockerfile.
- Runtime DNS uses the VPC resolver. Security groups do not filter it.
- The build allowlist is by address, so other names served from an allowlisted address are reachable too.
- Each workload has 46 egress rules (the default quota is 60 per group).
- Use one AWS account per workspace.

## Requests

- **aws-connect**, `src/lib/credentials/aws/session-policy.ts`, `logGroupPrefixes`: add `` `/zenith/${name}-` ``. The runtime log
  group is `/zenith/zenith-<env>-<service>` (`logGroupNameFor`), so a `logs.read` session is refused its own runtime logs.
- **aws-connect**, same file, `ecsServicePolicy`: clusters are named `zenith-<env>-<service>`. Use `service/${cluster}-*/*` and
  `cluster/${cluster}-*`; `service.restart` and `service.scale` sessions are refused their own service today.
- **orchestrator**, `src/lib/providers/aws/drivers/compute/support/tf.ts`, `assumeRoleJson`: add an `aws:SourceAccount` condition,
  as `buildTrustJson` in `codebuild-project.ts` does.
- **orchestrator**, `src/lib/providers/aws/drivers/eks/eks-cluster.ts:78`: replace `0.0.0.0/0` with `PUBLIC_HTTPS_RANGES` from
  `drivers/shared/security-group.ts`.
- **import**, the deployment review in `src/app/(product)/p/[slug]/setup/**`: tell the user "Your app can reach the internet over
  HTTPS. Other outbound traffic is blocked, except to this environment's own services." No screen says it yet.
- **orchestrator**: a secret named by provider ARN (not `vault:`) is refused at compile time for ECS services. Either support it or
  say so in the setup form.
- **orchestrator**, `.github/workflows/ci.yml`: no CI job runs the container test of the build guard; it is skipped there. To run it
  on a Linux runner with Docker (about three minutes):
  `ZENITH_TEST_BUILD_GUARD=1 npx vitest run tests/execution/build-guard-container.test.ts`.

## Proven, and how

| Claim | Evidence |
| --- | --- |
| The guard refuses everything listed above, and allowlisted HTTPS works | Local container run, `ZENITH_TEST_BUILD_GUARD=1` with `tests/execution/build-guard-container.test.ts`, 6 of 6, with a control run without the guard. Local, not AWS |
| App, build, execution, events and flow-log roles of one environment are refused on everything of another | Offline policy evaluation of generated documents, 6 pairs, positive and negative controls. `iam-evaluator.ts` lists what it does not model |
| Routes, vault and secret delivery refuse another workspace | Tests on the real request layer, vault and compiler, with the identity provider and AWS mocked |
| The live script starts only when confirmed, never counts an unknown answer as a refusal, and removes what it made | Offline tests with mocked clients; its shell probes also ran in both container images without a network |

## Only a live run can prove

- AWS enforces these policies, boundaries and trust documents, including the build role's `aws:SourceArn` condition when
  CodeBuild creates and starts the project.
- The guard works inside CodeBuild's own container, and does not disturb its agent or log delivery.
- Real metadata and credentials endpoints, resolver addresses and Fargate's link-local behaviour.
- Image pulls, logs and secrets work over the listed public ranges, and other traffic is dropped.
- The build images can be pulled from the public registry in the customer's account.
