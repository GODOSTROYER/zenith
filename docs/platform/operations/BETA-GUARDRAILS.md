# Beta guardrails: expiry, limits, inventory and spend

Written against branch `claude/beta-guardrails`, guide input at `3e550cf911ba53757fbf543d862521f552d29c69`. Not rehearsed against a real AWS account.

These controls apply when `ZENITH_BETA_PROFILE=aws-private`. None of them deletes anything. A person approves every teardown.

**Not connected yet.** Two behaviours below need the deployment queue to call these checks: refusing a deployment to an expired environment or without a current inventory, and checking size limits again when a deployment starts. The exact changes are in [the guardrails progress note](../../build/beta-progress/guardrails.md). Remove this paragraph when they are in.

## Environment expiry

- A new AWS environment lasts 7 days unless its creator chooses 24 or 72 hours. The date is shown before it is created.
- An admin can extend it by up to 14 days at a time in Settings → Environments. The change is in the audit log.
- Zenith records a warning 48 hours and 12 hours before the date. These are audit entries; nothing is emailed.
- Platform → Environments lists expired environments first, with the open teardown review and what to do. Each environment's own page links to teardown and to the extension.
- After the date, new deployments to that environment are refused and a teardown review opens. Rollback and teardown still work. Extending closes the review.
- An AWS environment without a date gets the default one from the next housekeeping pass.

## Size limits

`src/lib/env-lifetime/ceilings.ts` holds the limits: `nano` and `small` sizes, 2 replicas per service and 4 in total, 2 managed resources, 20 GB of storage, small T3 and T4g instance classes, one NAT gateway, and no multi-zone databases. An edit that adds or enlarges an excess is refused. A draft that was already too large can still be reduced.

## AWS inventory

Housekeeping lists every resource tagged `zenith:managed=true` through the observe role, in the environment regions and `us-east-1`, about every 15 minutes.

| Result | Meaning |
| --- | --- |
| Owned | Matches a recorded resource in a current environment. |
| Expired | Its environment has expired. |
| Orphaned | Its environment is gone, or Zenith recorded it as deleted. |
| Unknown | Zenith's records do not settle it: no record, a missing tag, or another workspace or connection. |

A denied, partial or failed read is stored as unreadable. New deployments through a connection need a complete reading from the last hour.

The inventory is not a full account audit. AWS's tagging API lists tagged resources only, leaves some services out, and can lag by minutes, so a resource deleted a moment ago can still appear. Check the account itself before you say nothing is left.

## Daily check

```sh
SUPABASE_DB_URL=postgres://... node scripts/ops/beta-guardrails-status.mjs
```

It lists expiring and expired environments, open teardown reviews, and inventory that needs a person. It exits 1 when something needs attention and 2 when it could not check. Run it from a scheduler that tells you about both.

## Spend

`deploy/aws-guardrails` sets up the budgets and explains each step. **It is a tripwire, not a hard cap:** AWS billing data is hours old, and nothing here stops a resource that is already running.

A signed alert pauses new dispatch once. It does not resume by itself, and a repeated delivery does not pause again after you resume. Work that already started finishes.

## Operator drill

Do this before the first invite, after each upgrade, and whenever the operator changes. Use a disposable environment with one deployed service and a previous revision to roll back to.

| Step | Do | Expect |
| --- | --- | --- |
| 1 | `PUT /api/admin/ops/maintenance` with `{"mode":"dispatch_paused","reason":"Drill"}` | `effective.mode` is `dispatch_paused`. |
| 2 | Start a deployment | Refused with `maintenance_dispatch_paused`. No operation is claimed. |
| 3 | Cancel a deployment that is waiting | It is cancelled. |
| 4 | Roll back to the previous revision | It starts, and the site serves that revision. |
| 5 | Tear the environment down through its review | It starts after approval, and the resources are gone from AWS. |
| 6 | `GET /api/admin/ops/maintenance` | `drain.drained` is `true`. |
| 7 | `PUT` the same address with `{"mode":"off"}` | A new deployment starts. |
| 8 | Publish a test message to the spend topic from the AWS console | Zenith pauses. Resume it as in step 7. |

If step 3, 4 or 5 is refused because of the pause, stop and report it: a pause must not trap running resources. Read-only maintenance is different and refuses all three. Record who did the drill, when, the build, and each result. `tests/env-lifetime/pause-drill.test.ts` rehearses these steps against the real code with a fake workflow engine; it does not replace this drill.
