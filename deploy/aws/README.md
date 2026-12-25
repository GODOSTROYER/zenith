# Connect an AWS account to Zenith (keyless)

Zenith never asks for an access key. It proves who it is with a short-lived
signed token (OpenID Connect) and AWS hands it temporary credentials for one
operation. This folder is everything you run in your account to allow that:

| File | What it is |
|---|---|
| `zenith-connection.cfn.yaml` | CloudFormation template (the reference) |
| `tofu-module/` | Equivalent OpenTofu/Terraform module (policies are generated from the template) |

Both create the same things:

| Resource | Purpose |
|---|---|
| IAM OIDC provider | lets AWS verify Zenith's tokens (client id `sts.amazonaws.com`) |
| `ZenithObserveRole` | **read-only** inspection: describe / list / get. Cannot read Secrets Manager or SSM parameter values, nor the environment variables or user data of Lambda functions, CodeBuild projects and EC2 instances that Zenith did not create (unless you set `AllowAccountDiscovery=yes`). Residual: ECS task definition environment and EC2 launch template user data are readable account-wide, because IAM cannot scope those two calls. |
| `ZenithDeployRole` | changes **only** resources tagged `zenith:managed=true` or named `zenith-*`; creates IAM roles **only** with the permission boundary attached; cannot modify itself |
| Six family boundaries | `ZenithAppBoundary`, `ZenithBuildBoundary`, `ZenithMachineBoundary`, `ZenithSchedulerBoundary`, `ZenithEksClusterBoundary`, `ZenithEksNodeBoundary`; each role carries its own family policy. |
| `ZenithWorkloadBoundary` | legacy policy retained while existing roles migrate; deploy cannot select it for new roles. |
| state bucket `zenith-state-<account>-<region>` | OpenTofu state + build artifacts: versioned, private, encrypted, TLS-only, **kept if you delete the stack** |
| `zenith-codebuild` role | image builds run in *your* account; pushes only to `zenith-*` ECR repositories |

There are no IAM users, no access keys, no passwords and no secrets in any of it.

## Before you start

Zenith shows you two values when you start the connection:

* **issuer host**, e.g. `app.tryzenith.cloud/api/oidc` (no `https://`)
* **subject**, e.g. `zenith:ws:<workspace>:conn:<connection>` — the *exact* token
  subject Zenith will present. Only a token with this subject can assume your roles.

Requirements: the issuer must be reachable on public HTTPS (AWS fetches
`<issuer>/.well-known/openid-configuration` and the key set itself); you need
permission to create IAM roles/policies, an OIDC provider and an S3 bucket.

## Option A — CloudFormation

Fastest: in Zenith, open **Connect AWS**, enter the account ID and region, and
click **Open AWS to create the stack**. When the installation has published
this template to S3 (`ZENITH_AWS_CONNECTION_TEMPLATE_URL`), that opens a
CloudFormation quick-create page with every parameter filled in; tick the IAM
acknowledgement and click **Create stack**. Zenith derives the role ARNs and
checks the connection by itself.

Console: *CloudFormation → Create stack → Upload a template file*, choose
`zenith-connection.cfn.yaml`, fill in the parameters below, tick
"I acknowledge that AWS CloudFormation might create IAM resources with custom
names", create.

CLI: the template is larger than the 51,200-byte limit for a template sent in
the request, so CloudFormation must read it from S3. `--s3-bucket` names any
bucket you own in the same region; the CLI uploads the template there first.

```bash
aws cloudformation deploy \
  --template-file deploy/aws/zenith-connection.cfn.yaml \
  --s3-bucket YOUR_BUCKET_IN_THIS_REGION \
  --stack-name zenith-connection \
  --capabilities CAPABILITY_NAMED_IAM \
  --parameter-overrides \
      ZenithIssuerHost=app.tryzenith.cloud/api/oidc \
      ZenithOidcSubject=zenith:ws:WORKSPACE_ID:conn:CONNECTION_ID

aws cloudformation describe-stacks --stack-name zenith-connection \
  --query 'Stacks[0].Outputs' --output table
```

| Parameter | Default | Notes |
|---|---|---|
| `ZenithIssuerHost` | — | issuer without scheme |
| `ZenithOidcSubject` | — | exact subject from Zenith (wildcards are rejected) |
| `CreateOidcProvider` | `yes` | `no` if the provider for this issuer already exists in the account (one per issuer URL) |
| `EnvironmentTagValue` | `*` | `*` = any Zenith environment; an exact environment id confines the deploy role to `zenith:environment=<id>` |
| `Route53HostedZoneArns` | empty | zones Zenith may change DNS records in, as ARNs. **Empty = no DNS write access at all.** |
| `StateBucketKmsKeyArn` | empty | optional customer-managed key for the state bucket (SSE-KMS); empty = AES256 |
| `NameSuffix` | empty | e.g. `-team-a`, so several Zenith connections can live in one account |
| `ZenithPrincipalArn` + `ExternalId` | empty | only for a Zenith control plane that itself runs on AWS (`sts:AssumeRole` + ExternalId instead of OIDC) |

## Option B — OpenTofu / Terraform

```hcl
module "zenith" {
  source = "./deploy/aws/tofu-module"

  zenith_issuer_host  = "app.tryzenith.cloud/api/oidc"
  zenith_oidc_subject = "zenith:ws:WORKSPACE_ID:conn:CONNECTION_ID"

  # route53_hosted_zone_arns = ["arn:aws:route53:::hostedzone/Z123EXAMPLE"]
  # environment_tag_value    = "env_id"
}

output "zenith" {
  value = {
    observe_role_arn = module.zenith.observe_role_arn
    deploy_role_arn  = module.zenith.deploy_role_arn
    state_bucket     = module.zenith.state_bucket_name
    account_id       = module.zenith.account_id
  }
}
```

Requires OpenTofu/Terraform ≥ 1.6 and the AWS provider ≥ 6.0. Variable names mirror
the CloudFormation parameters (`snake_case`).

## Finish in Zenith

After the stack completes, select **Verify connection** (or **Check now** in the
quick setup). Zenith assumes the observe and deploy roles in turn and checks that
`sts:GetCallerIdentity` returns your account ID for both. It then checks that the
roles refuse other connections
([details](../../docs/platform/operations/AWS-SETUP.md#your-roles-must-refuse-everyone-else)).
Last, it reads the deploy role's policies and compares them with what a deploy needs
([details](../../docs/platform/operations/AWS-SETUP.md#the-deploy-role-must-have-the-right-permissions)).
A new connection is not usable until verified. The check does not cover worker
health, and it does not deploy an app.

## Conventions Zenith relies on

Everything Zenith creates is named `zenith-<environment>-…` and tagged
`zenith:managed=true` and `zenith:environment=<environment>`. The deploy role and
the per-operation session policies both key off those. A resource that does not
follow the convention is simply outside Zenith's reach — which is the safe
failure. (Name patterns end in a `-` or `/`; environment ids that are
hyphen-delimited prefixes of one another, like `prod` and `prod-eu`, overlap in
name-based patterns. Fixed-width ids cannot. The exact-match `zenith:environment`
tag is the precise boundary where the AWS service supports it.)

## What each permission is for

Permissions are split across managed policies because IAM caps one managed policy
at 6,144 characters. Read-only actions are unconditioned (most Describe/List APIs
have no resource-level permissions); **every mutating action is conditioned on the
`zenith:managed` tag or a `zenith-*` name**, except the two documented exceptions
below.

| Policy | Attached to | Grants |
|---|---|---|
| `ZenithObservePolicy` | observe + deploy | Describe/List/Get across ec2, ecs, ecr, elbv2, rds, elasticache, sqs, route53, acm, cloudwatch, logs, ssm (Describe only), secretsmanager (`DescribeSecret`/`ListSecrets` only), codebuild and lambda (configuration of `zenith-*` functions and projects only, no code), events, autoscaling; `tag:GetResources`; read of `zenith-*` buckets, `zenith-*` IAM roles/policies and image manifests in `zenith-*` ECR repositories (`ecr:BatchGetImage`, no layer download); read of the state bucket (OpenTofu plans read state). **Explicitly denies** `secretsmanager:GetSecretValue` and `ssm:GetParameter*`, and `ec2:DescribeInstanceAttribute` (user data) on instances not tagged `zenith:managed=true`. With `AllowAccountDiscovery=yes` (default `no`; OpenTofu `allow_account_discovery`) one more statement lets Zenith list every Lambda function and read non-Zenith functions and CodeBuild projects so you can import them, which also exposes their plain-text environment variables. |
| `ZenithDeployNetwork` | deploy | VPC, subnets, route tables, gateways, security groups, endpoints, launch templates, instances: create only **with** `zenith:managed=true` in the request; change/delete only resources already carrying it. Denies creating children in an untagged VPC. |
| `ZenithDeployBalancing` | deploy | ALB/NLB, target groups, listeners, rules, auto scaling groups named `zenith-*` |
| `ZenithDeployCompute` | deploy | ECS clusters/services/tasks, ECR repositories, Lambda functions, EventBridge rules, CodeBuild projects — all `zenith-*` |
| `ZenithDeployData` | deploy | RDS, ElastiCache, S3 buckets, SQS queues, Secrets Manager **containers** (create/update/delete/tag — **never** values) named `zenith-*` |
| `ZenithDeployEdge` | deploy | log groups and alarms named `zenith-*`, ACM certificates tagged `zenith:managed`, DNS record changes **only in zones you list** |
| `ZenithDeployState` | deploy | read/write objects in the state bucket; **denies** deleting or reconfiguring the bucket and deleting object versions |
| `ZenithDeployIam` | deploy | `iam:CreateRole` / `Put|Attach|Detach|DeleteRolePolicy` / `DeleteRole` on `role/zenith-*` **only with one of the six exact family boundary ARNs attached**; attach only `zenith-*` policies plus the enumerated AWS task/Lambda/EKS/SSM managed policies; `iam:PassRole` only to `zenith-*` roles for `ecs-tasks`, `codebuild`, `lambda`, `eks`, `ec2`; service-linked roles for ecs/elbv2/autoscaling/rds/elasticache/eks/eks-nodegroup. **Denies**: changing `ZenithDeploy*`/`ZenithObserve*`/`zenith-codebuild*` roles and policies or the boundary, removing any permission boundary, creating users/access keys/login profiles, touching OIDC/SAML providers, Organizations, Account. |
| `ZenithAppBoundary` | identities, ECS/Lambda execution, flow logs | exact driver-policy intersections for logs/read streams, ECR pull, S3 (including multipart), queues, SNS and service-mediated KMS, secret reads (`zenith/*` secrets, and RDS-managed `rds!db-*` master secrets only when RDS tags them with a `zenith-*` DB instance ARN), database IAM users (`rds-db:connect` only to DB instances tagged `zenith:managed=true`; the `dbuser` ARN holds an opaque resource id, so the parent instance tag is the only available filter) and cache IAM resource pairs. |
| `ZenithBuildBoundary` | CodeBuild service roles | log writes, scoped ECR pull/push, own-account source/version reads and site publish, tagged CloudFront invalidations. |
| `ZenithMachineBoundary` | EC2 agent roles | scoped SSM managed core v2 and agent message channels; parameter reads stay under `/zenith/`. |
| `ZenithSchedulerBoundary` | EventBridge invocation roles | scoped ECS `RunTask` and exact-role `PassRole` to ECS tasks. |
| `ZenithEksClusterBoundary` | EKS cluster roles | cluster-policy v10 actions at same-account EC2/KMS/ELB resources, EKS auto-scaling groups and ELB service-linked-role creation. |
| `ZenithEksNodeBoundary` | EKS node roles | worker v3, CNI v6, registry read-only v3 intersections; tagged node instances, CNI ENIs, Zenith clusters/repositories and AWS EKS/CNI image repositories. |
| `ZenithWorkloadBoundary` | existing roles during migration | legacy grants; deliberately retains the former identity/EKS gaps. Never selected by current drivers. |

Every family policy explicitly denies foreign/missing family principals,
Organizations, Account and the state bucket. IAM administration is denied;
only the scheduler's scoped PassRole and EKS cluster's ELB service-linked-role
creation are exceptions. Boundary policy documents are immutable to deploy.
The deploy policy still requires the exact six ARNs, never an ARN wildcard.
Optional Allow statement Sids are omitted to fit the IAM managed-policy quota;
actions, resources and conditions are preserved.

Build-only statements require `aws:PrincipalArn` to match
`arn:<partition>:iam::<account>:role/zenith-*-build`. The CodeBuild driver
reserves the `-build` suffix after shortening/hashing the name to 64 characters;
application roles use other suffixes and do not match. The shared naming
constant in `src/lib/credentials/aws/naming.ts` is checked by the policy
generator and bootstrap tests. Long or rewritten build-role names can change
from earlier compiler output; review the resulting role replacement plan.

ECR writes are limited to this account's `repository/zenith-*`; S3
`GetObjectVersion` is limited to `zenith-*/*` objects in this account.
CloudFront invalidations require this account's distribution ARN and
`zenith:managed=true` ([supported by AWS for CreateInvalidation](https://docs.aws.amazon.com/service-authorization/latest/reference/list_cloudfront.html)).
The build role's own policy further restricts each grant to its exact repository,
source prefix and site distribution. CodeBuild project names must start with
`zenith-`, keeping `/aws/codebuild/<project>` inside the existing log boundary.
The deploy role still cannot modify the boundary, and state-bucket access
remains explicitly denied to every boundary-carrying role.

Scheduled-job roles require `aws:PrincipalArn` matching this account's
`role/zenith-*-events`. [RunTask](https://docs.aws.amazon.com/service-authorization/latest/reference/list_amazonelasticcontainerservice.html)
is limited to `task-definition/zenith-*` and requires `ecs:cluster` matching
this account's `cluster/zenith-*`. `PassRole` is limited to `role/zenith-*` with
`iam:PassedToService=ecs-tasks.amazonaws.com`. The driver further restricts
these to the job's exact task revision, cluster and execution/task roles.
The explicit IAM denies exempt only this invocation path: other principals,
missing/wrong destination services and all IAM administration remain denied.

EC2 agent grants require this account's `role/zenith-*-ec2` principal.
Both drivers append their reserved suffix **after** shortening/hashing the
base name; short names remain stable, while previously truncated roles can
be replaced. Application identities, execution/function/build roles and
services named `web-events` or `web-ec2` cannot acquire these grants.
The generator checks all three role-family patterns against `naming.ts`.

The [SSM Service Authorization Reference](https://docs.aws.amazon.com/service-authorization/latest/reference/list_awssystemsmanager.html)
defines the following resource/condition support for the
[managed core policy v2](https://docs.aws.amazon.com/aws-managed-policy/latest/reference/AmazonSSMManagedInstanceCore.html).
Instance types inherit resource-tag conditions; source-instance keys are
available for selected reporting calls, but are not required by this boundary.

| Core actions | AWS support; boundary scope |
|---|---|
| `UpdateInstanceInformation`, `PutComplianceItems` | Instance/managed-instance; source-instance keys. This account's EC2 `instance/*`, `zenith:managed=true`. |
| `ListInstanceAssociations` | Instance/managed-instance, resource tags. Same tagged EC2 scope. |
| `DescribeAssociation` | Association/document/instance/managed-instance, resource tags. This account's associations, allowed documents and tagged EC2 instances. |
| `GetDocument`, `DescribeDocument` | Document, document type/categories and resource tags. AWS-owned documents (empty account), this account's `document/Zenith-*`. |
| `UpdateAssociationStatus` | Document required; instance/managed-instance optional; source-instance and tag keys. Allowed documents and tagged EC2 instances. |
| `UpdateInstanceAssociationStatus` | Association required; instance/managed-instance optional; source-instance and tag keys. This account's associations and tagged EC2 instances. |
| `ListAssociations`, `GetManifest`, `PutConfigurePackageResult`, `GetDeployablePatchSnapshotForInstance` | No resource scope or service condition; `Resource: "*"`, EC2 principal required. |
| `PutInventory` | No resource scope; optional `ssm:InventoryTypeName`. `Resource: "*"`, EC2 principal required. |
| `GetParameter`, `GetParameters` | Parameter/resource tags. Existing `parameter/zenith/*` scope only. |

All four [ssmmessages channel actions](https://docs.aws.amazon.com/service-authorization/latest/reference/list_amazonmessagegatewayservice.html)
and six [ec2messages agent actions](https://docs.aws.amazon.com/service-authorization/latest/reference/list_amazonmessagedeliveryservice.html)
require `Resource: "*"`. Source-instance conditions apply to
`CreateControlChannel`, `GetMessages` and `SendReply`; these grants instead
require the EC2 principal. `ssm:SourceInstanceARN` is absent for EC2 instance
profile authentication. Hybrid managed-instance resources are excluded.
Parameter reads outside `/zenith/` are unnecessary for Zenith's core command
transport and remain blocked. The AMI parameter lookup is performed by the
deploy session, not the EC2 agent. This does not enable `ssm:SendCommand` or
`ecs:ExecuteCommand` on the control-plane roles.

The generator checks every boundary and deploy policy in `aws`, `aws-cn`
and `aws-us-gov`, using maximum supported environment-id and connection-suffix
lengths, with optional KMS and 20 maximum-length hosted zone ARNs enabled
(`npx tsx deploy/aws/tools/generate-tofu-policies.ts --report` prints every policy's size and headroom).
**Hosted zone limits.** The CloudFormation template carries at most 20 zones in `ZenithDeployEdge`
(IAM refuses a larger stack update; it is not split there). The OpenTofu module accepts up to 100
zones: the first 20 stay in `ZenithDeployEdge` and further zones are split automatically into
`ZenithDeployEdgeDns1` and `ZenithDeployEdgeDns2` (40 each), attached to the deploy role, which
keeps it within IAM's default quota of 10 managed policies (8 + 2). More than 100 zones, or a
duplicate, fails variable validation. A permissions boundary is one managed policy per role and
is never split. New family boundaries have a 5,800-character budget; legacy has a
6,144-character migration budget; all managed policies stay below IAM's 6,144
non-whitespace-character limit. Run
`npx tsx deploy/aws/tools/generate-tofu-policies.ts --check` before stack updates.

Local tests compile every role-creating AWS driver and evaluate every inline
action/resource and every action in the attached SSM/EKS policy inventories.
They check all resources needed by the modeled multi-resource requests, every
identity grant (both database engines, multipart/log/cache/SNS/KMS), and all
other-family principals against the role's own boundary in all three partitions.
Shared permissions remain honest: ECR login/pull, log writes and some EC2 reads
are needed by multiple families. Another family's own boundary may permit those
same actions; it cannot use this family's boundary. Unique build push, scheduling
and machine-agent grants remain isolated. Managed policy `Resource: "*"` is
intentionally narrowed to these supported requests, rather than copied wholesale.

AWS-managed policy fixtures are frozen versions checked against published
[cluster v10](https://docs.aws.amazon.com/aws-managed-policy/latest/reference/AmazonEKSClusterPolicy.html),
[worker v3](https://docs.aws.amazon.com/aws-managed-policy/latest/reference/AmazonEKSWorkerNodePolicy.html),
[CNI v6](https://docs.aws.amazon.com/aws-managed-policy/latest/reference/AmazonEKS_CNI_Policy.html), and
[registry read-only v3](https://docs.aws.amazon.com/aws-managed-policy/latest/reference/AmazonEC2ContainerRegistryReadOnly.html).
AWS can change defaults: re-survey attachment actions and resource support when
upgrading. EKS cluster EC2/ELB mutation resources cannot consistently inherit
Zenith tags; those grants rely on the same-account scope and reserved cluster
principal. CNI-generated ENIs similarly use same-account scope and the exact
four native tag keys, while instance operations still require Zenith tags.
The legacy IAM principal/service denies are preserved. Its state-bucket deny
uses one `${StateBucket.Arn}*` pattern covering the bucket and contents; this
also denies bucket-name prefix collisions, strengthening protection without
adding a grant. With maximal parameters its GovCloud rendering is 6,136
characters (8 characters of headroom); the legacy budget is an explicit migration
exception to the new families' 5,800 target.

Foreign/non-Zenith referenced identity targets, other image repositories,
non-Zenith SSM parameters, cross-account EC2/KMS/ELB resources and EBS snapshot
restore outside the modeled volume-creation request remain blocked. No live
AWS authorization, build or cluster acceptance is claimed.

### Migrating an existing connection

1. Update the customer's CloudFormation stack or apply the bootstrap OpenTofu
   module first, using the same parameters. This creates all six family policies
   and updates deploy's exact ARN allowlist; the old policy and output remain.
2. Plan and apply the environment with the current drivers. Each existing role
   moves to its family boundary on this next apply. Review any role replacement
   caused by previously truncated names and the flow-log role's new `-flow` suffix;
   new suffixes are preserved after hashing.
3. Keep the old boundary during migration. Do not detach a boundary as an interim
   step: deploy cannot remove one or substitute a foreign ARN. Only a customer
   administrator can retire the legacy policy after no role uses it.

Current compilation and verification derive all six family ARNs from the saved
connection account and exact `bootstrapNameSuffix`. Save the same
`NameSuffix`/`name_suffix` used by the owning stack or module, including the empty
default. Runtime connections currently support the registered commercial AWS
regions and partition; rendering policy fixtures for China or GovCloud does not
enable runtime connections there. The retained legacy `permissionsBoundaryArn`
does not override the family map.

The internal `preflightAwsBootstrap` helper performs read-only IAM inspection
through an existing scoped `AwsSession`. It checks all six exact policy ARNs,
their default-version readback and family principal discriminator, then checks
at most 32 native inventory roles against their exact workspace/environment tags
and family or retained legacy boundary. Missing family policies report
`needs_stack_upgrade`; legacy roles report `migration_required`. Conflicting
identity, version, document, size or role ownership reports `conflict`, and
denied or failed reads report `unavailable`. The helper writes nothing and does
not attach or detach a boundary.

Connection verification calls this helper for the six boundaries. The bootstrap observe
policy includes `GetPolicy` and `GetPolicyVersion` on the exact six
family boundaries and retained legacy boundary. An existing customer stack needs
that reviewed stack update before those reads are available. The dedicated
`awsBootstrapPreflightSessionPolicy` factory derives a narrower policy for the
existing broker request API, with those exact seven policy ARNs and the native
inventory's exact role ARNs. It refuses inventories whose compact policy exceeds
the 2,048-character session limit. The role inventory part has no caller yet. An unavailable read is not a migration waiver; keep the stack-first
sequence above and resolve those prerequisites before workload migration.

IAM returns policy metadata separately from its version document; the document
may require one RFC 3986 decode. The helper checks the captured default again
after reading its document and enforces the 6,144-character managed-policy
ceiling. This is bounded readback, with no account-wide legacy-disuse claim and
no full permission-document equivalence or effective authorization claim.
Independent IAM acceptance remains required. See the AWS
[GetPolicy](https://docs.aws.amazon.com/IAM/latest/APIReference/API_GetPolicy.html),
[GetPolicyVersion](https://docs.aws.amazon.com/IAM/latest/APIReference/API_GetPolicyVersion.html),
[IAM quotas](https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_iam-quotas.html)
and [permissions boundary](https://docs.aws.amazon.com/IAM/latest/UserGuide/access_policies_boundaries.html)
references, and the source-only [preflight handoff](../../docs/build/handoffs/AWS-BOUNDARY-PREFLIGHT-20261004.md).

### Known limits (not hidden)

* `ecs:RegisterTaskDefinition` / `DeregisterTaskDefinition` accept only `Resource: "*"`
  in IAM. Zenith can add revisions to task-definition families it can name but cannot
  change a running service of yours (`UpdateService` is name- and boundary-scoped).
* `ec2:RunInstances` on public AMIs has no tag to condition on; the call still fails
  unless the instance, volumes and network interfaces are tagged `zenith:managed=true`.
* `logs:GetQueryResults` / `StopQuery` / `DescribeQueries` accept only `Resource: "*"`
  (they are read-only and need an unguessable query id).
* EC2 instance profiles, application auto scaling and SSM Parameter Store writes are
  **not** enabled. Add them deliberately if you need them (see "Extending").
* Session-time narrowing per capability (`src/lib/credentials/aws/session-policy.ts`)
  can only remove permissions from these roles, never add any.

## Revoke Zenith

Fastest to slowest; all take effect for *new* sessions immediately (a session
Zenith already holds lasts at most 15 minutes–1 hour):

1. **Delete the OIDC provider** (`IAM → Identity providers`, or
   `aws iam delete-open-id-connect-provider --open-id-connect-provider-arn …`).
   Nothing can federate in any more. If other Zenith connections in this account
   share the provider, they stop too.
2. **Delete the stack** (`aws cloudformation delete-stack --stack-name zenith-connection`)
   or `tofu destroy`. Roles, policies and (if the stack created it) the OIDC provider
   go. The state bucket is **retained**: your infrastructure state is not deleted
   implicitly. Empty and delete it yourself when you are done with it.
3. **Narrow instead of revoke:** redeploy with `EnvironmentTagValue=<one environment>`
   and an empty `Route53HostedZoneArns`.
4. Resources Zenith created (tagged `zenith:managed=true`) are yours and keep running
   after revocation; find them with the Resource Groups Tagging API
   (`aws resourcegroupstaggingapi get-resources --tag-filters Key=zenith:managed,Values=true`).

## Troubleshooting `AccessDenied` on assume

Check, in order: the OIDC provider exists for **exactly** the issuer URL
(`https://<ZenithIssuerHost>`); the subject you pasted equals what Zenith shows
(the trust policy compares it exactly); the audience is `sts.amazonaws.com`;
`https://<issuer>/.well-known/openid-configuration` and `…/jwks` return JSON without
a login redirect; the role trust policy still contains `sts:TagSession` (Zenith adds
session tags to the token); CloudTrail's `AssumeRoleWithWebIdentity` event shows the
reason.

## Residual risk: role trust updates

The deploy role holds `iam:UpdateAssumeRolePolicy` on `role/zenith-*` resources
tagged `zenith:managed=true`. IAM has no condition key for the content of a trust
policy, so this permission, like `iam:CreateRole`, cannot stop a compromised or
misused deploy session from making a Zenith workload role trust an outside account
or principal. The permission is kept because OpenTofu updates `assume_role_policy`
in place (it is not a replace-on-change attribute): an EKS workload role's trust
embeds the cluster OIDC provider ARN and the service-account subject, and both
change when the cluster is rebuilt or the workload's namespace or service account is
edited. Without the permission those applies would fail.

Mitigations in place: the permission is limited to tagged `zenith-*` roles; the
bootstrap roles (`ZenithDeploy*`, `ZenithObserve*`, `zenith-codebuild*`) are
denied it explicitly; new roles must carry the permissions boundary, so a role with
a rewritten trust still cannot exceed the workload boundary; and Zenith's own
trust guard (`src/lib/providers/aws/trust-guard.ts`) refuses any plan whose
`assume_role_policy` is not on the service-principal / EKS OIDC allow-list. The
guard protects Zenith-originated changes only; it does not constrain a caller who
holds the deploy role's credentials directly. Review CloudTrail
`UpdateAssumeRolePolicy` events on `zenith-*` roles if that matters for your
threat model.

## Extending

Add statements to the relevant `Deploy*` policy in `zenith-connection.cfn.yaml`
(the OpenTofu policy templates are regenerated from it:
`npx tsx deploy/aws/tools/generate-tofu-policies.ts --write`), keep every mutating
action tag- or name-conditioned, and run `npx vitest run tests/credentials` — the
static checks fail if a mutation is unconditioned, a policy passes IAM size limits, or
the two artifacts drift.

## What was verified, and what was not

Verified here, without an AWS account:

* the template parses and passes `cfn-lint` with no findings (including IAM action-name
  validation), and the static tests evaluate it for three parameter sets (OIDC only,
  everything on, AssumeRole only);
* the tests assert: no `Action: "*"` on `Resource: "*"`, every mutating deploy action
  is tag/name-conditioned, IAM role creation requires the boundary, self-modification
  is denied, secrets values are unreadable, size limits hold (each managed policy ≤ 6,144
  characters, trust ≤ 2,048), and the broker's per-capability session policies stay
  inside what these roles grant;
* the OpenTofu module passes `tofu validate` and `tofu test` against a **mocked** AWS
  provider (plan-level: renders every policy, checks trust conditions and options).

**Not verified: a real deployment.** Nothing here has been applied to a real AWS
account or exchanged with real STS. IAM condition-key behaviour (for example
`iam:PermissionsBoundary` on `AttachRolePolicy`, tag conditions on individual
services) is written from the AWS documentation and needs the first real connection
to confirm. Expect that a first `tofu apply` by Zenith may hit an `AccessDenied` that
needs one more statement; the deny-by-default posture makes that the safe direction.
