# Zenith Managed AWS: account baseline

OpenTofu for the one shared workload account described in [MANAGED-AWS.md](../../docs/platform/MANAGED-AWS.md). **Nobody has
applied it.** Applying it creates billable resources and needs the owner's approval first.

It creates the network (no NAT gateway), private AWS endpoints, resolver firewall, load balancer that refuses unknown hosts,
wildcard certificate and record, build bucket, build proxy, permissions boundaries and the operator role. Environments are created
later by the execution worker, never here.

| Path | What |
| --- | --- |
| `*.tf` | The baseline. State belongs to the operator: configure a private backend before the first apply. |
| `policies/` | Operator role, its trust, and the two boundaries. `tests/managed-aws/isolation.test.ts` evaluates these exact files. |
| `builder/` | One-use builder image: a small wrapper on a pinned Kaniko fork. |
| `proxy/` | Egress proxy: named hosts, port 443, public addresses only. |

## Check without an account

```sh
tofu fmt -check && tofu init -backend=false && tofu validate
(cd builder && go test ./...) && (cd proxy && go test ./...)
../../tests/managed-aws/container/run.sh     # Docker: four benign builds on an internal network
```

## First installation, once approved

1. Delegate the app domain to a Route 53 zone in the workload account.
2. Apply with `builder_image` and `proxy_image` empty. The output stays null, so the product stays on "Coming soon".
3. Build and push both images to `platform_repositories`, then apply again with their digests.
4. Set `ZENITH_MANAGED_AWS_TARGET` to `tofu output -json zenith_managed_target`. Set `ZENITH_BETA_AWS_MANAGED_ACCOUNT_ID`
   and `ZENITH_BETA_AWS_MANAGED_TARGET_ID` to the same account and target. Set `ZENITH_MANAGED_AWS_ENABLED=on` only for the approved test.
5. The control-plane worker's role also needs `sts:AssumeRole` and `sts:TagSession` on the operator role, granted in its own account.

`managed_target_id`, the account, region, network and load balancer are part of every environment's binding. Changing one refuses
all existing environments until they are moved. The images, the proxy and the external id can be rotated freely.

To remove the baseline, remove every environment first, then turn off deletion protection on the load balancer.
