# Spend guardrails for a beta AWS account

**This is a tripwire, not a hard cap.** AWS updates budget data up to three times a day, usually 8 to 12 hours apart, so spend passes every limit here before anyone is told. Nothing in this module stops a resource that is already running. Set the limits below what you can afford to lose.

It creates two monthly budgets: one for resources tagged `zenith:managed=true`, and one for the whole account, which also catches costs AWS cannot attribute to a tag. For each budget:

| Actual spend | What happens |
| --- | --- |
| 50% (`warn_at_percent`) | Operators get an email. |
| 70% (`pause_at_percent`) | Operators get an email, and Zenith pauses new dispatch until an operator resumes it. |
| 100% | AWS attaches `ZenithSpendStop` to the deploy roles. |

`ZenithSpendStop` denies creating paid resources, starting builds and running new tasks. It leaves deletion, final snapshots, updates to existing services and OpenTofu state alone, so teardown and rollback keep working. Three limits:

- An update to an existing resource is still allowed, because rollback needs it. That includes changing a service's replica count or a database's class.
- A rollback that must recreate a deleted resource is refused, and so is one that replaces EC2 instances.
- IAM allows 10 managed policies on a role by default. A deploy role that already has 10 cannot take this one, so check with `aws iam list-attached-role-policies` first.

## Set up

Run this with your own administrator credentials, never Zenith's roles.

1. Set `account_id`, `deploy_role_names`, `tagged_budget_usd`, `account_budget_usd` and `alert_emails`. Run `tofu init`, `tofu plan` and `tofu apply`.
2. Set `ZENITH_SPEND_ALERT_TOPIC_ARNS` on the Zenith web app to the `spend_alert_topic_arn` output, and restart it.
3. Set `zenith_alert_url` to `https://<your Zenith host>/api/internal/spend-alert` and apply again. Zenith confirms the subscription itself. The apply fails if it cannot.
4. After the first deployment, activate `zenith:managed` as a cost allocation tag (`activate_cost_allocation_tag = true`, or in the Billing console of the management account). **Until it is active, the tagged budget reads zero** and only the account budget works. AWS can take 24 hours.
5. Do the operator drill in `docs/platform/operations/BETA-GUARDRAILS.md`.

## After the limit is reached

1. Review what is running: Zenith's inventory, then Cost Explorer.
2. Tear down what is not needed. This works while the policy is attached.
3. Detach `ZenithSpendStop` from each deploy role. AWS does not detach it for you during the month.
4. Resume dispatch in Zenith.

## Check the module

```sh
tofu init -backend=false && tofu validate && tofu test
```

The tests use a mocked AWS provider. `tests/env-lifetime/spend-stop-policy.test.ts` evaluates the deny policy against the permissions in `deploy/aws`. Neither shows that AWS sends an alert or attaches the policy.
