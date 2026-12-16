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

## Shared requests

## Decisions taken (where the map left a choice)

- One pure derivation, `src/lib/view/workspace-home-estimate.ts` (`deriveWorkspaceHome`), feeds 01, 06 and 42: the
  per-environment pricing lifted from the old `overview/page.tsx`, priced with the pure `changesetPricerFor` +
  `costTargetFor`. The `usage.workspaceEstimate` stub is therefore not used — the real figures exist.
- Workspace and project estimates count **deployed** cost only ("Draft changes are excluded until deployed", 42); a
  never-deployed project shows "Not deployed" / $0, never its draft cost as if it ran.
- "Explore sample projects" (02) → `/onboarding?step=3`, the existing blueprint picker, until Wave 2 decides on a
  gallery.

## Verification
