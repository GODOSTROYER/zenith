# F-kit — hand-off note (save point, work paused for usage limit)

Branch `claude/redesign-f-kit`. Gallery split into `src/app/redesign-kit/sections-{a,b,c}.tsx` + `kit-parts.tsx`.

Done (committed, not yet re-verified by the lead):
- Landing AMOLED palette pinned inside `.zenith-landing` (46e71c8).
- Tokens checked against reference; Dark/AMOLED raised surface above `inset`; stronger control focus (b52aec0).
- Panel family matched to 11, 14, 21, 28, 40 (27f345d).
- Coach mark positioned in document coordinates; step list and marks vs frames (6b1a8c8).
- Restyled-primitives gallery; buttons, segments, menus, tables vs reference (3764f00).
- TimeSeriesChart shading/line/labels vs 10, 27, 28, 62 (f0942a1).

In progress (uncommitted at pause, included in the save commit, unchecked):
- Worker B: choice-card, choice-list, search-field, stepper, switch (`aria-describedby` prop) + toggle-row
  (workaround removal), `tests/ui/redesign/b-switch.test.tsx`. Was comparing ChoiceCard against 19, 29, 41.
- Worker A: segmented-control; next was 390px checks, then legacy screens (item 11).
- Worker C: stat-tile; next StatTile vs 07, 10, 11, 27, then Marks/Flow gallery sections (item 9), ThemeMenuItems export (item 6).

Next: finish items above; item 3 decision recorded; `--r-panel` decision (item 4); README/DESIGN.md token table;
full typecheck, lint, tests; message orchestrator. Broken at this commit: unknown — typecheck/tests not run.
