# AWS hosting check: what the result means

In the **AWS private-beta** profile, a workspace admin can open **Platform → Environments → select an environment → AWS hosting check**. Click **Check ownership**. Nothing runs automatically. The button compares stored facts, does not contact AWS, and never creates a release.

**Endpoint:** signed-in browser admin, `GET /api/platform/v1/environments/:id/aws-target-preflight`, no body. The server derives workspace/project/environment and connection IDs, ownership and region. Query strings cannot supply evidence. Non-admins cannot read it; foreign and absent environments look the same. The result contains only `ownership`, `identity`, `reason` and `dispatchEnabled: false`. It never returns account numbers, roles, credentials, or a URL.

| Result | What to do |
| --- | --- |
| Hosting mode or region not selected | Explicitly choose the owner, AWS, and an enabled region. Manual mode is not an automatic deployment. |
| Legacy managed runtime | Do not relabel the Kubernetes-backed Zenith connection as Managed AWS. Bind a separately approved AWS workload target when that substrate exists. |
| Verified AWS connection required | Check the selected connection, workspace, region and verification status. An observed identity is not permission to deploy. |
| Ownership evidence unavailable or expired | Leave dispatch closed. The default install has no authoritative per-scope AWS ownership review source. The existing held intent lacks that full snapshot. |
| Both records match | The stored identity agrees, **not** the IAM permissions, runtime, isolated build, live HTTPS or rollback. There is no “Deploy” action in this check. |

## Optional read-side integration, not a migration or staging approval

The service can read an operator-owned PostgreSQL reporting view named `platform.aws_beta_target_preflight_v1`. Neither the application nor the installer creates this view. A normal installation without it returns **unconfirmed**. Do not introduce manually copied “matching” rows to turn the check green.

The view must expose `workspace_id, project_id, environment_id, platform_connection_id, valid_until`, and the JSON objects `policy, reviewed_target, current_binding` in the shapes defined in [aws-target.ts](../../../src/lib/beta/aws-target.ts). The reviewed half must come from an immutable, approved review; the current half must come independently from unrevoked customer connection authority or an operator-owned workload binding. Rebinding must advance the binding version. Unknown/expired, duplicate, malformed, different-region or wrong-scope witnesses cannot match. The server also re-reads the corresponding provider connection from the platform store and checks its account, region, verification, mode and revocation. Untrusted tenants must not be able to write the source records or the view. This is an optional projection for **diagnostics**; never consume the endpoint as write admission.

## Offline acceptance

Run in the repository with its supported Node version and installed dependencies:

```sh
npm exec -- vitest run --maxWorkers=1 tests/beta/aws-target.test.ts tests/beta/aws-target-preflight.test.ts tests/beta/aws-ownership-panel.test.tsx tests/execution/aws-private-two-mode-source.test.ts tests/execution/aws-private-beta-rehearsal.test.ts
```

One synthetic private GitHub repository is statically inspected in two independent workspace grants. Both produce the same pinned commit, Dockerfile and context digest, but they cannot reuse one another’s authorization or AWS target. Revocation denies new source reads and invalidates the previously valid context proof; the other workspace remains independent. A real workspace quota override in disposable PGlite blocks one workspace without blocking another. This is not an atomic fleet or spending reservation. A separate existing queue rehearsal covers a synthetic handoff; it has no provider.

Before inviting users, obtain separate authorized evidence for **both** the customer account **and** a dedicated Zenith-owned workload account: actual private GitHub installation and revocation; narrowly scoped observe/build/deploy identities; isolated builds with immutable provenance; enforced workload quotas and cost limits; redacted real logs; a healthy, TLS-verified A → B → A rollback for the same authorized repo; and teardown/resource reconciliation. A passed identity check cannot substitute for either run. See [the beta release plan](./OPTION-B-SELF-SERVICE-BETA.md).
