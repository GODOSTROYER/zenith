# S10 guide-simulation-gimbal — progress

Branch `claude/redesign-s10-guide-simulation-gimbal`. Phase 1 (before the foundation merge): built against the
kit, stubs, panel contract and the promised hook names. Nothing is signed off `verified` until the F-shell /
F-canvas merge (playbook §1).

| # | Screen | State(s) | Status | Real data wired | Stubs used | Gaps / notes |
| --- | --- | --- | --- | --- | --- | --- |
| 54 | Workspace tour | s1 empty, s2 populated, s3 viewer | in progress | — | — | — |
| 55 | Project walkthrough | s1–s4 | in progress | — | — | — |
| 56 | Explain this screen | s1–s3 | in progress | — | — | — |
| 60 | Simulation setup | s1–s4 | in progress | — | — | — |
| 61 | Simulation canvas | s1–s4 | in progress | — | — | — |
| 62 | Simulation results | s1–s4 | in progress | — | — | — |
| — | Gimbal panel + entry points | — | in progress | — | — | — |

## Hand-off note (save point, usage limit)

Workers were stopped mid-task; nothing below has been reviewed, typechecked or tested.
- Done and committed earlier: `src/components/guide/types.ts`, `guide-context.ts` (`useGuide()`), `src/components/gimbal/gimbal-note-card.tsx`.
- In progress, Worker A (guide engine, 54/56): `src/components/guide/guide-storage.ts`, `guide-engine.ts` exist; still missing: `guide-provider.tsx`, tour scrim, phone dock, `explain-mode.tsx`, `/guide` page rewrite, guide README, tests.
- In progress, Worker B (content): `src/components/guide/content/` (tours/tips/explain partly written; `hooks.ts`, README and tests next).
- In progress, Worker C (Gimbal): restyle edits in `src/components/navigator/{autonomy-dial,command-bar,run-history,run-panel,step-card}.tsx` (glyph → GimbalMark, copy Navigator → Gimbal); not started: `panels/gimbal/index.tsx`, `gimbal-link.tsx`, `ask-gimbal.tsx`, workbench refactor, README, tests. Existing `tests/navigator/**` may fail at this commit.
- Worker D (Simulation 60–62): had not written files yet; `panels/simulate/index.tsx` is still the placeholder.
- Worker briefs: the lead's session transcript (common rules were in the scratchpad, not committed). Next: re-brief workers from the files above, then review, full typecheck/lint/test, shared requests, report.

## Shared requests

## Decisions taken (where the map left a choice)

## Verification
