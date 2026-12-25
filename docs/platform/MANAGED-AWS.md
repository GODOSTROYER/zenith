# Zenith Managed AWS: design

A workspace with no AWS account deploys into an AWS account that Zenith operates, isolated from every other workspace.
Scope and gates: [OPTION-B-SELF-SERVICE-BETA.md](operations/OPTION-B-SELF-SERVICE-BETA.md). This page authorizes no AWS access.

**Status:** off. The product shows "Coming soon" until `ZENITH_MANAGED_AWS_ENABLED=on` **and** the target configuration is
complete and agrees with the installation's AWS target policy (`ZENITH_BETA_AWS_*`). Nothing here has run against AWS. Proof so far is a modelled account, policy evaluation and local containers.

**Code:** `src/lib/managed-aws/` (target, sessions, resources, ingress, builder, teardown), `deploy/managed-aws/` (account
baseline, policies, builder and proxy images), `tests/managed-aws/`. The worker does not yet send any operation there.

**Names.** This mode is `zenith-managed` in `src/lib/beta/aws-target.ts`. It is not the `zenith_managed` management mode, which
means *the customer's own cloud*, and not the `zenith` provider, which is Kubernetes. Environments in this mode use connection
ids that start with `zenith-managed-aws:`.

## Assumptions, all reversible

One workload account, separate from the control plane's, shared by all workspaces. One region. Fargate only. One stateless HTTP
service per environment. One shared load balancer. An app domain on a different registrable domain from the control plane.
Changing to one account per workspace later changes the target record, not the callers.

## Components

| Component | Where | Trust |
| --- | --- | --- |
| Control plane worker | control-plane account | Trusted. Holds no long-lived AWS key for the workload account. |
| Operator role | workload account | Trusted. Assumable only by the worker's exact role with an external id and environment session tags. |
| Shared baseline: network, endpoints, load balancer, certificate, zone, boundaries, build bucket | workload account | Created once by OpenTofu in `deploy/managed-aws/`. The operator role cannot change it. |
| Egress proxy | workload account, public subnet | Trusted, holds no credential. Allows named hosts on port 443 only. |
| Environment resources: cluster, service, execution role, security group, log group, repository, secrets, target group, listener rule | workload account | One set per environment, tagged and named by a fixed-width key. |
| Builder task | workload account, build subnets | **Untrusted.** Runs repository code. |
| Publisher | control plane worker | Trusted. Reads the builder's output as hostile data. |
| Running app | workload account, app subnets | **Untrusted.** |

The environment key is `zmt-` plus 20 hexadecimal characters of a SHA-256 over target, workspace and environment. Fixed width
means one environment's name pattern can never be a prefix of another's.

**A deployment:** check the binding → create or confirm environment resources → launch a one-use build → verify and publish by
digest → claim the host and write its rule → register a task definition pinned to the digest → update the service → read
everything back → independent HTTPS check. Each step opens its own session, narrowed to that step and that environment.

## Trust boundaries and what separates two workspaces

| Layer | What isolates A from B | If this layer fails |
| --- | --- | --- |
| Target binding | An active binding row names workspace, project, environment, account, region, target and version. The reviewed target must equal it, and the operator's configuration must equal the digest stored with it. | Refused before any AWS call. No other mode is tried. |
| AWS session | Two independent limits. The session policy, built per step, names only that environment's resources. The operator role's own policy uses the session tag `zenith:key` in resource names, so a session without the tag matches nothing. | Either limit alone still confines the session. Losing both exposes the workload account, not the control plane or any customer account. |
| Roles | Tasks have **no task role**. The execution role is per environment, under a permissions boundary keyed by the role's own tag; containers cannot obtain its credentials on Fargate. | A leaked execution role reads one environment's image, secrets and logs. The boundary stops growth. |
| Compute | Each Fargate task runs in its own virtual environment and shares no kernel, network interface, CPU, memory or disk with other tasks. Capabilities are dropped; no shared volume; no remote shell. | A Fargate escape is AWS's boundary. We have no second one short of separate accounts. |
| Network | One security group per environment. In: only the load balancer, only the app port. Out: only the AWS endpoints. No public address, no internet route. | Environments share app subnets, so an over-wide group rule would let apps reach each other. Read back on every apply; any unexpected rule fails the deployment. |
| DNS | Resolver firewall: only AWS endpoint names in the region resolve. | DNS becomes a slow covert channel out, not a path between workspaces. |
| Ingress | Host names are unique in the database and derived by Zenith. Rules are written only by the ingress step after it reads all rules and finds no other owner. Unmatched hosts get a fixed 404. | IAM **cannot** restrict which host a rule names. Database uniqueness, readback and the audit are the controls. A wrong rule would misroute traffic. |
| Images | One repository per environment, immutable tags, digest pinning. | A cross-push would need a publish session for the other environment, and the deployed digest would not match its receipt. |
| Logs and secrets | One log group and one secret prefix per environment, in ARN-scoped policies. | Limited to one environment by the session policy and again by the boundary. |
| Browser | App domain is a separate registrable domain; platform cookies are host-only. Apps on sibling hosts of one domain can set cookies for the parent domain until it is on the Public Suffix List. | A listed domain is an owner decision below. |

### Which test proves which layer

Customer deployments follow one account per workspace. This mode does not: every workspace shares the workload account, so the
layers above are the whole separation. "Model" means the in-memory account and IAM evaluator in `tests/managed-aws/_support`.

| Separation | Test in `tests/managed-aws/` | Not proven until a live run |
| --- | --- | --- |
| Binding, review and configuration must agree | `config-and-target`, `bindings` (real PostgreSQL), `context` | — |
| A session policy for A allows nothing on B's resources, for every step | `isolation`: "cannot act on any resource of another workspace" | AWS evaluating it |
| The operator role alone, tagged for A, allows nothing on B's; untagged, nothing at all | `isolation`: "the operator role alone…" | AWS evaluating it |
| A's deploy, update and removal leave B's resources unchanged; direct calls on B are denied | `isolation`: "two environments in one account" | Real service behaviour |
| A task of A cannot be given B's execution role or secret | `isolation`: "denies direct calls…", "accepts only its own pinned image…" | AWS evaluating it |
| An execution role's boundary stops at its own image, log and secrets | `isolation`: "an execution role inside its boundary…" | AWS evaluating it |
| Host names: unique, never handed over, no foreign rule accepted | `bindings`, `isolation`: "host names" | Rule propagation and TLS |
| Build links reach only A's source and this build's output; the publisher writes only A's repository | `build`: "gives the builder no identity…", "builds, verifies and publishes…" | S3 honouring them |
| Network rules are exactly one way in and two ways out | `isolation`: "refuses an object that carries our name…" checks the read-back only | **Packets. No local test shows that two apps cannot reach each other.** |
| Compute: kernel, memory, disk | None. This is Fargate's own isolation | AWS's boundary; not ours to prove |

**Known limits, stated.** Several AWS `Describe`/`List` calls and `ecs:DeregisterTaskDefinition` accept no resource scope. Sessions
can therefore read non-secret metadata across the workload account; code filters by exact name and never returns foreign entries.
Task definitions hold secret *references*, never values. Deregistering is confined to the teardown step.

## Builder

The Dockerfile is hostile. The current CodeBuild driver runs privileged and was designed for the customer's own account, so it is
not used here.

| Option | Finding |
| --- | --- |
| Rootless BuildKit on Fargate | Needs user namespaces, which normally means relaxed seccomp settings that Fargate does not expose. Not expected to start. The Kubernetes builder in `deploy/zenith-managed/build` has the same prerequisites. |
| **Kaniko-style on Fargate (recommended)** | Runs unprivileged with default confinement. The build shares its container with the tool, so the tool must hold nothing worth stealing. The original project is archived; the image is pinned by digest to a maintained fork. |
| One-use EC2 virtual machine | Strong boundary and full BuildKit. Slower to start, and Zenith must patch the image, reap machines and block the metadata service. Fallback if compatibility is poor. |
| Privileged or shared host | Rejected by the scope document. |

**Decision: one unprivileged Fargate task per build.** The whole task is treated as compromised from the first instruction:

1. It has no task role, so the credentials endpoint has nothing to serve. It gets one short-lived link to read its own source
   archive and one to write one output object. It holds no registry credential.
2. Its security group reaches only the S3 endpoint and the egress proxy. The proxy refuses private, link-local and metadata
   addresses after resolving the name itself. Plain `http://` package requests are sent on over TLS.
3. It has fixed CPU, memory and disk. The tool's own timer is a courtesy; the control plane stops the task at the deadline, and a
   sweep stops any build task that has outlived it.
4. No cache is shared between builds.

**The publisher** downloads the output with a size cap and accepts only an OCI layout with one Linux/amd64 image. It recomputes every
digest and size, refuses unknown entries, and uploads to that environment's repository with a session that can write nowhere else.
It then reads the manifest back and compares digests. The build result carries the builder image digest, isolation profile, task
and output digest; the source digest is on the task and in the image tag. **What this does not prove:** that the image is an honest result of the Dockerfile. A hostile Dockerfile can forge
its own output, which harms only its own workspace.

The task metadata address stays reachable inside any Fargate task and cannot be blocked by a security group. It exposes the task's
own ARNs and the account number, and no credential.

## Cost floor

Illustrative, Mumbai, on-demand, 730 hours, from the reference prices in the scope document. Not a quote.

| Item | Monthly USD |
| --- | --- |
| Load balancer and two public addresses, before capacity units | ~25 |
| Endpoints: ECR API, ECR Docker, Logs, Secrets Manager, two zones (one zone: ~38) | ~76 |
| Egress proxy, 0.25 vCPU / 0.5 GB with one public address | ~13 |
| **Fixed floor with no apps** | **~114** |
| Each running app, 0.25 vCPU / 0.5 GB | ~9.5 |
| 100 builds of 8 minutes at 2 vCPU / 4 GB | ~1.5 |

Logs, storage, transfer, DNS queries and tax are extra. There is no NAT gateway. Five apps cost about $163 a month before those.

## What only a live run can prove

- Fargate really starts the builder under its default confinement, and the build tool handles real repositories there.
- AWS evaluates the session policies, session tags and boundaries as our local evaluator does.
- The credentials endpoint returns nothing to a task without a role, and execution-role credentials are unreachable.
- Security groups, endpoint policies and the resolver firewall block what they should, tested from inside a task.
- Certificate issue, delegation, rule propagation, target health and deletion order.
- Two workspaces cannot reach each other over the network, and an unmatched host is refused over TLS.
- Real cost, quotas (rules and target groups per load balancer) and start times.

## Owner decisions

1. The workload account number, who can sign in to it, and a spend ceiling with a cleanup deadline.
2. Region. Mumbai is priced here, not selected.
3. App domain, and whether to list it on the Public Suffix List before inviting anyone.
4. Accept the builder above, including the pinned maintained fork, or choose the EC2 fallback.
5. Package hosts the build proxy allows.
6. Whether running apps may reach the internet. Default here: no. Apps in a customer's own account may, over HTTPS.
7. One or two zones for endpoints.
8. Approval of a time-limited live test. Until then the mode stays off.
