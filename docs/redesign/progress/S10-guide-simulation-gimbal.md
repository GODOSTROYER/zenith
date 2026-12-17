# S10 takeover: guide, simulation and Gimbal

Reference: **New Update of Zenith Dashboard**, Figma page `0:1` only. Desktop frames are 1440×900 and phone frames 390×844. Each state has a light/dark desktop and a light/dark phone composition. Page 2 was not used.

| Screen, original section | States | Implemented behavior | Evidence still required |
|---|---:|---|---|
| 54 Workspace tour, 4:1638 | 3 | Per-user/workspace progress and audience; visible anchors, restart, skip, and keyboard close; access-only guidance for a viewer with no projects. | Integrated empty workspace/populated/limited-viewer renders |
| 55 Project walkthrough, 4:1652 | 4 | One-shot project name, first service and review estimate tips; replayable multi-step canvas tour. Missing anchors are dormant, not broken overlays. | Integrate S1/S3 anchors and inspect mobile clipping/focus |
| 56 Explain this screen, 4:1670 | 3 | Optional help captures input without calling actions, reads the selected control, supports move/exit/Escape, and handles unknown controls honestly. | Workspace, canvas and review routes under final chrome |
| 60 Simulation setup, 4:1686 | 4 | Scale and three focused subjects; side-effect-free cost preview, replica/traffic or scenario controls, accessible blocked and missing-service/environment states. | Final typographic, desktop and mobile comparisons |
| 61 Simulation canvas, 4:1704 | 4 | Real planning/projection progress; Stop aborts, no invented timer or execution, reduced card over the scale canvas. | Visual graph highlighting, focused/mobile layout under integrated shell |
| 62 Simulation results, 4:1722 | 4 | Plan estimates, separately labeled example CPU/outcome, rule-based note, rerun/edit, real provider blockers, explicit plan-then-stage for working draft only, review return routes. | Final four subject renders, all four viewport/theme variants |
| Gimbal | Opened panel not drawn | Actual existing action planner, risk/approval controls, run history, planner source disclosure, prefilled contextual goal, and full legacy route retained. No goal executes on open. | End-to-end panel staging and focus return on final canvas |

## Contracts / validation

- Shell wraps product children in `GuideProvider` **inside** `ShellProvider`. Product chrome owns theme, help menu and keyboard routes; S1/S3 and canvas supply `data-tour` hooks. Tour and tips are device-local, not written to a user profile.
- Scale: `/p/:slug?env=<id>&panel=simulate&service=<id>`. Focused: `/p/:slug/simulate?env=<id>&subject=first-deploy|draft|release`. Deep links and result reloads re-read the plan; no mutation runs on entry.
- The simulation does not perform a deployment or invent a CPU measurement. Planning uses the live read-only action endpoint; focused simulations also read the existing provider preview. Traffic, CPU, scenario outcome and Gimbal note each identify their example provenance. Writing a working draft is a separate explicit staging step, not the simulation.
- Scoped Vitest: 38/38 tests passed (7 files, Node 22.23.3) before integrated browser QA. Existing planner UI regressions, click/keyboard suppression, tour persistence/skipping, plan-only requests, denied requests, scoped IDs, cancel semantics and pass/timeout are covered. Targeted ESLint passed. The default-heap full-tree tsc exhausted 2 GB; use the orchestrator’s integrated typecheck and browser smoke. Unit tests and a route inventory do **not** establish visual parity across the 88 S10 frames.
