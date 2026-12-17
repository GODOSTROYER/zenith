# S9 · Environments and recovery

Design source: **New Update of Zenith Dashboard** (page 0:1), not Zenith Refined. Panels open on the project canvas by URL.

| Screen | Panel / state | Data and actions |
| --- | --- | --- |
| 25 Create environment | `environment-create` | Real staged `env.create`; copy means a new environment with selected source settings, not duplicating running services or creating infrastructure. |
| 26 Compare and promote | `environment-compare&from=…&to=…` | Compare the two immutable deployed manifests, including empty/identical states. Review the project-scoped whole-revision promotion through the existing action plan and production typing/approval gates. |
| 28 Incident details | `incident&alert=…&service=…` | Environment-scoped alert feed; example charts and fallback assessment clearly distinguished from measured alerts. |
| 29 Review recovery | `recovery&service=…` | Actual target, capacity and eligibility; scaling stages a draft, restart is simulated, rollback uses previously deployed revision evidence. Requires plan/role gates. |
| 51 Backups | `backups&resource=…`; list, schedule, progress | Actual manifest backup request is **not** proof of a completed backup. No claim that a resource is protected. Example times, sizes and progress only. |
| 52 Restore to a copy | same panel; restore, copy, stopped | Choose recent/archived example recovery points; show cost as unknown instead of claiming a free test copy. No provisioning, restore or live data action. |
| 53 Verify and reconnect | same panel; verify, switch, approval, verified | Local walkthrough with explicit “Preview only”, acknowledgement, bound-service requirement and viewer/admin gates. No real check, approval, switch or success claimed. |

**Verification:** `tests/redesign/environments-recovery/` covers routing, isolation, choices and no-live-write behavior. The final integration still requires browser comparison in the project shell before declaring visual parity.
