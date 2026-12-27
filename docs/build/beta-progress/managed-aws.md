# managed-aws

Zenith Managed AWS: a workspace without an AWS account deploys into one Zenith operates. Design: [MANAGED-AWS.md](../../platform/MANAGED-AWS.md).
**Off by default. Never run against AWS. The worker does not send any operation to it yet (Requests 1 and 2).**

## Done

- Operator configuration, target, durable binding and host claims (`src/lib/managed-aws/{config,target,bindings,port}.ts`, platform migration 72).
- Operator sessions: one per step, session policy plus session tag, binding checked again before each (`session.ts`, `policies.ts`).
- `resolveConnection` in `src/lib/execution/context.ts`: a managed environment uses its reviewed binding or refuses; a bound environment that names any other connection refuses too.
- Resources, host rules, deployment sequence, teardown with readback (`environment.ts`, `ingress.ts`, `deploy.ts`, `teardown.ts`).
- Builder: `createManagedAwsBuildPort` behind `BuildPort`, output verification, publishing by digest (`build/`).
- `deploy/managed-aws/`: OpenTofu baseline, policies, builder and proxy images, README.

## Proven locally

| Claim | How |
| --- | --- |
| Two workspaces' sessions cannot touch each other's resources | Modelled account plus IAM evaluator (`tests/managed-aws/_support`), run on the exact session policies and `deploy/managed-aws/policies` files; each limit is also tested alone. A model, not AWS. |
| Refusal on every missing or changed binding, grant, configuration field | `config-and-target`, `isolation`, `context`, `bindings` tests |
| Bindings and host claims, including races | PGlite and PostgreSQL 16 |
| Link signatures | The worked example in the S3 documentation |
| Hostile build output is refused | `build.test.ts`, 32 malformed archives |
| Builder in a container | `tests/managed-aws/container/run.sh`, Docker, unprivileged, internal network: a normal build whose output the publisher's reader accepts; metadata addresses refused through the proxy and directly; an endless build ended by its own timer, and another by an outside stop. Failed builds left no output. Docker, not Fargate |
| Infrastructure code | `tofu fmt -check` and `tofu validate` (OpenTofu 1.10, AWS provider 6.75.0); Go tests of builder and proxy. Never planned or applied |

## Only a live run can prove

The list in the design, first of all: the builder starts on Fargate under its default confinement; AWS evaluates these policies as the model does;
network rules, endpoint policies and the resolver firewall hold from inside a task; certificate, health, rule and deletion timing; cost.

## Requests

1. **Orchestrator, `src/lib/execution/platform.ts`:** compose `managedAws: createManagedAwsPort({ db })` into `ExecutionDeps`, and `createManagedSessions({ config: readManagedAwsConfig, loadBinding: s => loadManagedBinding(db, s), emit })` for the executor. In `src/lib/execution/ports.ts` replace the module augmentation at the end of `src/lib/managed-aws/port.ts` with a plain `managedAws?: ManagedAwsPort`.
2. **Orchestrator, release and destroy activities:** when `isManagedAwsEnvironment(ec)`, call `prepareManagedEnvironment` → `storeManagedSource` → `createManagedAwsBuildPort` → `deployManagedEnvironment`, and for destroy `drainManagedBinding` (at admission) → `teardownEnvironment(op, v => releaseManagedBinding(db, scope, v))`. Until then the OpenTofu path refuses these environments, because their connection has no state bucket and no external id.
3. **aws-connect / queue:** store the reviewed target as `proposal.input.awsTarget` (`reviewedTargetOf(binding)`). `context.ts` reads it from there. Environment creation calls `bindManagedEnvironment` and sets `connectionId` to `managedAwsConnectionId(environmentId)`.
4. **isolation, `src/lib/execution/build-isolation.ts`:** add a provider key for `MANAGED_AWS_BUILD_PROFILE` (`src/lib/managed-aws/build/launch.ts`); admission rejects its attestation until then.
5. **logs:** read managed environments with `op.step("logs.read", …)` and `target.names.appLogGroup`.
6. **UI (`create-form.tsx`, `step-provider.tsx`, `connection-admin.tsx`, `cloud-accounts-screen.tsx`):** keep "Coming soon" unless a server component passes `managedAwsAvailability() === "available"`. No surface was changed here, so all still show "Coming soon".
7. **Orchestrator:** `ZENITH_BETA_AWS_MANAGED_ACCOUNT_ID` and `_TARGET_ID` stay optional, both or neither. Managed AWS refuses to be ready unless all four `ZENITH_BETA_AWS_*` values are set and equal the managed target, because that policy also keeps customer connections out of the workload account. Supabase `0038` is unused.
8. **Orchestrator:** after the last merge, run `node scripts/ops/env-inventory.mjs --write`; `tests/ops/env-inventory.test.ts` fails until the six new names are listed.
9. **Orchestrator, worker schedule:** call `sweepBuildTasks` for environments with a build in the last hour.

10. **Environment lifetime (`src/lib/env-lifetime`):** expiry applies to managed environments, since their provider is `aws`; removal of an expired one works only after Request 2. The inventory check does not cover them: it needs a customer connection. Never point `listTaggedResources` at the workload account for a workspace, because the call returns every workspace's resources. Use `readRemaining(op)` after teardown; an operator-only account inventory is still to be written.

## What separates two workspaces

The shared account is by design. The layers, and the test behind each, are in "Which test proves which layer" in the design. Two gaps no local test closes: packets between two apps, and Fargate's own isolation.

## Open questions for the owner

The eight decisions at the end of the design. None blocks merging while the mode is off.
