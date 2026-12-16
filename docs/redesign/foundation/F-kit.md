# F-kit — verify and finish the tokens, the kit and the marks against the design

You are the lead of a **foundation session** on your own cloud machine. Read `docs/redesign/PLAN.md` fully
(§2 decisions, §4.1 tokens, §4.2 kit), then this file.

## Starting point

The new palette, radii and type (`src/app/globals.css`, documented in `docs/DESIGN.md` "Product tokens"), the
restyle of every existing primitive in `src/components/ui/`, nineteen new primitives there (listed in
`src/components/ui/README.md` and exported from `index.ts`), the marks (`src/components/marks/`,
`public/marks/`) and the gallery at `/redesign-kit` are all built, typecheck, and pass their unit tests.
**None of it has been compared against the design in a browser** — the session that built it had to stop
before the visual pass. A first look shows the material is right; your job is the careful pass that makes it
exact, because eleven slice sessions are building every screen out of these pieces right now.

Known open items, from the builders' reports:

1. No primitive has been compared with its reference frames (spacing, type size and weight, radius, border,
   colour — light and dark, 1440 and 390). Reference screens per primitive are named in the gallery headings and
   in PLAN §4.2.
2. `TimeSeriesChart`: the shaded window and threshold need checking against 10, 27, 28, 62.
3. `StepList`: frames 15 and 15b disagree on whether pending step titles are muted (15b was followed) — check
   15, 15b, 15c, 16 and settle it.
4. Panel radius measured 12px vs `--r-card` 10px (the kit uses `calc(var(--r-card) + 2px)`): decide whether a
   `--r-panel` token is cleaner and apply it.
5. `Switch` cannot take `aria-describedby`; `ToggleRow` works around it with a ref. Add the prop and remove the
   workaround.
6. `ThemeMenuItems` (in `theme-toggle.tsx`) is not exported from `index.ts`.
7. `text-signal` on white is about 3:1 — fine for fills and large text, not for small text. Inside the kit make
   sure small accent text uses `text-signal-text`. (Legacy screens are another slice's job — do not codemod
   outside your paths.)
8. Control edges (`control-line`) are below 3:1 in Light and Dark, as drawn. Keep the design, but make sure every
   control is still identifiable by more than its edge (fill, label, icon) and that focus is unmistakable.
9. The gallery lacks a Marks section: every `SERVICE_MARK_KINDS` and `PROVIDER_MARK_KINDS` entry at 16/20/24/40px,
   `GimbalMark`, `ZenithMark`, an "Ask Gimbal" quiet button with the mark, and `StarterStackIllustration` in both
   sizes. Add it, and add the flow pieces (`src/components/flow/`) and `PageHeader` as a section too, so the
   gallery is the one place a slice looks.
10. The landing (`/`) must be visually unchanged in Light and Dark. `src/app/_landing/landing.css` (AMOLED block,
    about lines 262–326), `chapters.module.css` (lines 49–50), `gimbal-companion.module.css` (257–261) and
    `system-diagram.module.css` (49–50) read product tokens whose values changed. Compare `/` before (base commit
    `e8d3a65`, or `master`) and after in all three themes. The landing is out of scope for redesign (PLAN D10), so
    where it changed, pin the old values inside the landing's own scope (`.zenith-landing`) with the smallest
    possible edit — this is the one place you may touch `src/app/_landing/**`.
11. Legacy screens under the new tokens: screenshot `/overview`, `/p/atlas`, `/p/atlas/deploys`,
    `/p/atlas/settings`, `/p/atlas/security`, `/workspace`, `/account`, `/platform`, `/apps` in light and dark.
    Fix what is a kit or token fault (illegible text, lost borders, invisible hover or selected states — note in
    Dark `bg3` and `inset` are the same colour). Do not restyle the screens themselves; list screen-level faults
    for the legacy slice.

## You own (exclusive)

`src/app/globals.css`, `src/app/fonts.css`, `src/components/ui/**`, `src/components/marks/**`, `public/marks/**`,
`src/app/redesign-kit/**`, `tests/ui/**`, `tests/redesign/marks/**`, `docs/AMOLED.md`, the "Product tokens",
"Type scale" and "AMOLED" parts of `docs/DESIGN.md`, and the minimal landing pins of item 10.

**Signatures are frozen.** Other sessions are importing these components today. You may change how a primitive
looks and fix its behaviour; you may add an optional prop or a variant; you may not rename an export, remove or
rename a prop, change a prop's type, or change a default in a way that alters an existing caller's layout
contract. If something truly must change, do not change it — report it to the orchestrator first.

## How this session works

- Branch: work on the branch your session was given; small commits staged by path; push. No pull request.
- Set up once: `npm ci`; `ZENITH_DEMO_MODE=1 ZENITH_STORE=file ZENITH_FAST=1 npm run seed`; then ONE dev server:
  `ZENITH_DEMO_MODE=1 ZENITH_STORE=file ZENITH_FAST=1 ZENITH_AGENT_CONTROL=0 ZENITH_PLATFORM_DB=pglite npm run dev`
  (port 3400; workspace "Kepler Labs", project `atlas`). Seed before starting the server. The dev server writes a
  git-ignored `AGENTS.md`; never commit it.
- **Machine budget (hard rule — an earlier session ran out of resources):** at most **three** workers at a time
  (Agent tool, `model: "opus"`), one dev server, one Chromium at a time (queue screenshot runs, close the browser
  after each), no parallel test runs. Workers use `node scripts/redesign/typecheck-paths.mjs <paths>`,
  `npx eslint <paths>`, `npx vitest run <paths>`; only you run the full `npm run typecheck` and `npm test`.
- Suggested split: (A) tokens + restyled existing primitives + legacy/landing checks (items 7, 8, 10, 11);
  (B) panel family, key-values, choice cards, toggles, steppers, list rows, badges (items 4, 5);
  (C) charts, step lists, stat tiles, coach mark, empty hero, marks + gallery (items 2, 3, 6, 9).
  Two workers must not edit the same file; `globals.css` belongs to A.
- Method for each primitive: render it in the gallery with the same content as the reference frame, screenshot at
  the same size, put the two side by side, and iterate until they match in both themes. Measure with PIL rather
  than judging by eye where a size is in doubt.
- Done means: every primitive and mark compared in light and dark at 1440 and 390 and matching; the landing
  unchanged; `npm run typecheck`, `npm run lint`, `npm test` pass (or each remaining failure is shown to predate
  you); `docs/DESIGN.md` token table and `src/components/ui/README.md` current; branch pushed; then ONE message to
  the orchestrator session with `send_message` (session id in your prompt): branch, head commit, what changed
  visually, every additive API change, anything you could not settle, and the screen-level faults for the legacy
  slice.
