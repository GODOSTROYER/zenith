# S10 — guide simulation gimbal

Read [`README.md`](README.md) (the session playbook) and [`../PLAN.md`](../PLAN.md) first.

## Scope

Screens: **54 Workspace tour** (3 states), **55 Project walkthrough** (4 states), **56 Explain this screen** (3 states), **60 Simulation setup** (4 states), **61 Simulation canvas** (4 states), **62 Simulation results** (4 states), and **Gimbal** wherever the design shows it.
Map: `map/guided-sim-legacy.md` — Part 1.

## You own (exclusive)

- `src/components/guide/**` (rewrite: tour provider, tours registry, explain mode — built on the kit's `CoachMark`), `src/app/(product)/guide/**`
- `src/components/panels/{simulate,gimbal}/**`
- `src/components/gimbal/**` (new: `AskGimbal` button/link, `GimbalNote`, the panel content) — Wave 0 ships a minimal `GimbalPill` and `AskGimbal` in `components/canvas`/`components/shell` that only open `?panel=gimbal`; the panel itself is yours
- `src/components/navigator/**` and `src/app/(product)/p/[slug]/navigator/**` (the existing Navigator; its screen becomes the panel content; leave the route working — D16)
- `src/lib/view/guide-sim-*.ts`, `src/lib/client/guide-sim-*.ts`
- Stub domains: `tour`, `simulation`, `gimbal`
- `tests/redesign/guide-simulation-gimbal/**` and any existing test that imports a file you own
- `docs/redesign/progress/S10-guide-simulation-gimbal.md`

Everything else is read-only (playbook §3).

## Suggested split (at most four workers at a time, all Opus)

| Worker | Screens | Notes |
| --- | --- | --- |
| A | 54, 56 + guide infrastructure | Tour provider anchored by `data-tour` attributes, step registry, persistence in localStorage behind the `tour` stub contract, "Skip tour" / "Show me around", explain mode (click a control to read what it does; the project is not changed). Copy for steps the design does not draw: write it in the product's voice (calm, concrete, one or two sentences) and list it in your progress file for the owner's review. |
| B | 55 | Tips on New project, first service and the canvas. Those screens belong to S1, S3 and Wave 0: you add no files there. Anchors use `data-tour` hooks; the ones that exist after Wave 0 are listed in `src/components/guide/README.md` — for any missing hook, file a shared request with the exact element, and ship the tip registered but dormant. |
| C | Gimbal | The `gimbal` panel: the existing typed-action planner (goal bar, plan steps, approvals, autonomy dial) restyled as a panel, opened from Ask Gimbal, the canvas pill (`/`), and contextual links ("Why did it stop?", "Explain", "Gimbal's assessment") with `ask`/`context` prefilled. It is not a chat assistant (D13). Rename Navigator → Gimbal in visible copy only. |
| D | 60, 61, 62 | `simulate` panel and the canvas simulation mode (Live / Simulation toggle, "Production unchanged", Exit simulation via the top-bar slot). Cost is real: run the action in plan mode (`src/lib/actions/core.ts` plan mode changes nothing). Traffic presets, the CPU projection and pass/fail outcomes are example data and labelled (D15). "Review changes" stages the edit and opens the `review` panel (S7). No artificial progress delay. |

## Notes specific to this slice

- Do not edit other slices' screens to add tour hooks; request them.
