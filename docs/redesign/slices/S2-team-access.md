# S2 — team access

Read [`README.md`](README.md) (the session playbook) and [`../PLAN.md`](../PLAN.md) first.

## Scope

Screens: **30 Team & access**, **31 Invite teammates** (sheet), **32 Manage access** (sheet), **43 Production approvals** (2 states), **44 Audit log** (2 states), the **Share project** sheet (`reference/sheets/project-sharing-header-and-invitations.webp`), and the **Settings index** at `/workspace` (not drawn — derive it from the Settings sub-navigation in `src/components/shell/destinations.ts`).
Map: `map/workspace.md` — sections 30, 31, 32, 43, 44, "Sheet — Share project", "Settings tab — index".

## You own (exclusive)

- `src/app/(product)/workspace/page.tsx` and its colocated files, `src/app/(product)/workspace/{team,approvals,audit,general}/**`
- `src/components/workspace/**` except the files S1 owns (`project-card*`, `recent-deployments.tsx`)
- `src/components/audit/**` (new; the audit table lifted so project activity can reuse it later)
- `src/lib/view/team-access-*.ts`, `src/lib/client/team-access-*.ts`
- Stub domains: `access`, `members`, `approvals`, `audit`
- Allowed new read-only routes: `src/app/api/workspace/audit/route.ts` (the store filter already supports `workspaceId`; mirror the auth and paging of `src/app/api/projects/[id]/audit`), `src/app/api/workspace/approvals/route.ts` (pending approvals across the workspace's environments, composed from existing queries).
- `tests/redesign/team-access/**` and any existing test that imports a file you own
- `docs/redesign/progress/S2-team-access.md`

Everything else is read-only (playbook §3).

## Suggested split (at most five workers at a time, all Opus)

| Worker | Screens | Notes |
| --- | --- | --- |
| A | 30, 31, 32 | Members table (real members, roles shown as Owner/Admin/Developer/Viewer via `roleLabel`), pending invitations (real), invite sheet (real invite API + the copy-link step, because invitations are not emailed), manage-access sheet. Per-project scope and per-environment deploy toggles are read-only, derived (`canDeployLabel`), with edits on stubs (D5). |
| B | Share sheet + Settings index | The Share button lives in the project top bar (Wave 0 leaves a slot: `ShareProject` is rendered by the shell from `components/workspace/share-project.tsx` — you own that file). Settings index page. |
| C | 43, 44 | Approvals: requests list (real, via the allowed route), "Who can deploy" roster, "Preview as <member>" on a stub. Audit: workspace feed (real, via the allowed route), search, filters, detail state; `?project=<slug>` filter so project activity can link here. |

## Notes specific to this slice

- "Send invitation" must end in the existing copy-link step.
- Role changes use the existing member-role API; nothing new on the server.
