# S2 team-access — progress (WIP save point; usage-limit stop)

All four workers were stopped mid-task. Nothing below is verified; typecheck/lint/tests not run at this commit.

| # | Screen | Status | Files |
| --- | --- | --- | --- |
| 30/31/32 | Team & access, Invite, Manage access | in progress (worker A: table + invite sheet started; manage-access sheet not started; page.tsx still the placeholder) | `workspace/team/*`, `components/workspace/{invite-*,team-*}.tsx` |
| Share | Share project sheet | in progress (worker B) | `components/workspace/share-project-{sheet,body}.tsx` |
| — | Settings index + General | in progress (worker B); old `workspace-access-page.tsx`, `workspace-api-keys.tsx` and `tests/screens/workspace-access-page.test.tsx` deleted/moved — check `general/` | `workspace/{page,settings-index,settings-rows}.tsx`, `workspace/general/**` |
| 43 | Production approvals s1/s2 | in progress (worker C1; typecheck of its paths passed, eslint not run) | `workspace/approvals/**`, `api/workspace/approvals/route.ts`, `lib/{client,view}/team-access-approvals.ts` |
| 44 | Audit log s1/s2 | in progress (worker C2; route being written, page not wired) | `api/workspace/audit/route.ts`, `components/audit/**`, `lib/{client,view}/team-access-audit.ts` |

Done and tested: `src/lib/view/team-access-members.ts`, `src/lib/client/team-access-sharing.ts`, `tests/redesign/team-access/members-view.test.ts` (commit 76b430c).

## Next
Resume each worker's area, review against references, typecheck/lint/test, then progress table + verification after the foundation merge.

## Shared requests
- `SETTINGS_NAV` (`src/components/shell/destinations.ts`) has no "General" (`/workspace/general`) row; the index adds it locally.

## Possibly broken at this commit
Half-written files in every area above; a deleted test (`tests/screens/workspace-access-page.test.tsx`) may not have a replacement yet.
