# S11 — legacy and quality

Read [`README.md`](README.md) (the session playbook) and [`../PLAN.md`](../PLAN.md) first.

## Scope

Scope: every existing product route the design does not redraw, so the whole app reads as one product under the new chrome; plus the test suites and documents that describe the old shell.
Map: `map/guided-sim-legacy.md` — Part 2 (route inventory, with the list of tests that assert on shell/navigation) and Part 3 (foundation inventory). `PLAN.md` §3a is the route table.

## You own (exclusive)

- `src/app/(product)/p/[slug]/{source,repository,security,activity,settings}/**`
- `src/app/(product)/{platform,apps,account,integrations,invite,agent}/**`
- `src/app/(auth)/**`, `src/components/auth/**`, `src/app/onboarding/**`, `src/components/screens/onboarding*` (re-skin only; these are replaced later — D16)
- `src/components/{apps,cost,placement,platform,security,sources,spatial}/**`
- every test under `tests/**` that no other slice owns (a slice owns tests that import its files, and `tests/redesign/<slice>/`); `tests/redesign/legacy/**`
- `docs/DESIGN.md` (everything except the token/type/AMOLED sections Wave 0 rewrote), `docs/OWNERSHIP.md`, `docs/zenith-app-design-contract.md`, `docs/BRANDING.md` (Navigator → Gimbal naming, retired violet accent), `scripts/screenshots.ts`, `README.md` screenshot references
- No stub domains.
- `tests/redesign/legacy-and-quality/**` and any existing test that imports a file you own
- `docs/redesign/progress/S11-legacy-and-quality.md`

Everything else is read-only (playbook §3).

## Suggested split (at most four workers at a time, all Opus)

| Worker | Scope | Notes |
| --- | --- | --- |
| A | Project legacy: source, security, activity, settings, repository | Correct under the project bar and toolbar (they render as "More" destinations with no view tab selected), new `PageHeader`, kit components, no rail assumptions; project settings: sections that now have a panel (environments, secrets, connections) get a link to it and keep working. |
| B | Platform: all `/platform/**` + `/integrations` | Under the Settings sub-navigation (`SettingsNav` from the shell reads `destinations.ts` — if a destination is missing, file a shared request). |
| C | Apps, account, MFA, invite, agent link, auth, onboarding | Account and hosted apps from the avatar menu; MFA / invite / agent-link / auth as focused flows on the new tokens. |
| D | Tests | Rewrite the tests that assert the old shell (rail, ten project destinations, command palette entries, workspace guide, onboarding, Navigator UI, theme/AMOLED) to assert the new structure Wave 0 shipped. Never delete an assertion's intent: a test that checked "every destination is reachable" now checks it against `destinations.ts`. Get `npm test` green on the Wave 0 base first and report which failures Wave 0 itself introduced. |
| E | Docs + screenshots script | `docs/DESIGN.md`, `OWNERSHIP.md`, the design contract, branding notes; `scripts/screenshots.ts` routes and selectors for the new shell. Do not regenerate committed screenshots. |

## Notes specific to this slice

- "Reskin" is not "redesign": no layout rework beyond what the new chrome and kit require. Report anything that looks broken but is out of this budget.
- Routes marked Replaced in §3a are skipped.
