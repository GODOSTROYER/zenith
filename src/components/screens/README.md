# components/screens — screen-level building blocks

What more than one screen needs and the kit should not own, because it knows
about actions, roles and changesets: `use-run-action.ts` (errorText,
useRunAction, useSafeToasts, Scope), `action-confirm.tsx` (ActionConfirm,
ErrorNote), `role-chip.tsx` (RoleChip, roleShortfall), `badges.tsx`
(SectionTitle, SimulatedChip, envTone, EnvDot, ActorDot, ChangeRow),
`use-async.ts` (the busy/error pair every async button hand-wrote),
`shared.tsx` (a re-export barrel over the four above — import the modules
directly in new code), `project-data.ts` (the one hook screens read the
project through), `download-file.ts`, `editor-boundary.tsx`, `export-panel.tsx`
and `import-report.tsx`. `onboarding-flow.tsx` is the onboarding orchestrator;
its steps live in `onboarding/`.

Do not put a single screen's own row, cell or dialog here — that colocates with
the route under `src/app/**`. Do not put a kit primitive here either.

## Redesign (Wave 0)

Shared by the redesigned screens (`docs/redesign/PLAN.md` §4); frozen after Wave 0:
`page-header.tsx` (PageHeader — back link, sans H1, status, meta line, actions; the old `page-heading.tsx` stays
for existing screens), `member-identity.tsx` (MemberIdentity — avatar, name, "You", email),
`gimbal-note.tsx` (GimbalNote — the one-line note led by the Gimbal mark) and `screen-placeholder.tsx`
(ScreenPlaceholder — what a scaffolded route shows until its slice replaces it). Page layouts live in
`components/flow/`.
