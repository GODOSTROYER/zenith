# S1 workspace-home — progress

Branch `claude/redesign-s1-workspace-home`. Phase 1 (built against the kit, old chrome). Screens are signed off
`verified` only after the F-shell / F-canvas foundation is merged in (playbook §1).

| # | Screen | State(s) | Status | Real data wired | Stubs used | Gaps / notes |
| --- | --- | --- | --- | --- | --- | --- |
| 01 | Projects (`/overview`) | populated, search-empty, list view, loading, viewer | todo | | | |
| 02 | First sign-in (`/overview`, 0 projects) | empty | todo | | | |
| 03 | New project (`/projects/new`) | form, invalid, busy, error, viewer | todo | | | |
| 06 | Usage (`/usage`) | populated, empty | todo | | | |
| 42 s1 | Usage & billing (`/usage/billing`) | billing disabled / managed | todo | | | |
| 42 s2 | Project costs (`/usage/billing/[project]`) | deployed / never deployed | todo | | | |

## Hand-off (save point, usage limit)

- Done and reviewed: shared derivation `src/lib/view/workspace-home-estimate.ts` (deriveWorkspaceHome); 03 New project
  (`projects/new/**`, `lib/view/workspace-home-new-project.ts`, `stubs/projects.ts`, 23 tests) — built, screenshots OK.
- In progress, unreviewed (workers stopped mid-work, both were at the screenshot step):
  - 01/02 Projects home: `overview/{page,projects-home,first-project,new-project-button,rows,loading}.tsx`,
    `components/workspace/{project-card,project-card-row,project-card-thumbnail,recent-deployments}.tsx`,
    `lib/client/workspace-home-view.ts`, rewritten `tests/screens/overview-*`, `project-grid` test.
  - 06/42 Usage & billing: `usage/**` (`_parts/`, `billing/billing-client.tsx`), `lib/view/workspace-home-{usage,billing}.ts`,
    `stubs/{usage,billing}.ts`, `tests/redesign/workspace-home/{usage,billing,estimate}-*`.
- Next: typecheck-paths + vitest on those paths, review screenshots vs reference (1440/390, light/dark), fix, then full
  typecheck/lint/test; after foundation merge, verify under new chrome.
- Possibly broken at this commit: overview and usage files are unreviewed and may not typecheck; old overview tests may fail.
- Demo store holds throwaway projects from 03 testing — reseed.

## Shared requests

- `src/components/shell/project-context.tsx`: tolerate projects with zero environments, so 03 can create with
  `withEnvironment: false` (today every project gets a sandbox environment).
- Shell: hide Share on `/projects/new` (map open question 9).
- Replace `components/workspace/project-card-thumbnail.tsx` with the canvas GraphThumbnail once F-canvas lands.

## Decisions taken (where the map left a choice)

- One pure derivation, `src/lib/view/workspace-home-estimate.ts` (`deriveWorkspaceHome`), feeds 01, 06 and 42: the
  per-environment pricing lifted from the old `overview/page.tsx`, priced with the pure `changesetPricerFor` +
  `costTargetFor`. The `usage.workspaceEstimate` stub is therefore not used — the real figures exist.
- Workspace and project estimates count **deployed** cost only ("Draft changes are excluded until deployed", 42); a
  never-deployed project shows "Not deployed" / $0, never its draft cost as if it ran.
- "Explore sample projects" (02) → `/onboarding?step=3`, the existing blueprint picker, until Wave 2 decides on a
  gallery.

## Verification
