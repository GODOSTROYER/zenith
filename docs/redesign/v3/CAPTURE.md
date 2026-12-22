# Reproduce a desktop review screenshot

A V3 image is a rendering of an actual component in a named, synthetic Vitest journey. It is not a design reconstruction and is not evidence of a real sign-in, live cloud call, or deployed service. Test handlers/interaction are verified by Vitest; the image records layout in Chromium.

From the repository root with the locked dependencies installed and a local Chromium browser:

```sh
out="$(mktemp -d)"
ZENITH_SYNTHETIC_REVIEW_DIR="$out" npx --no-install vitest run tests/redesign/setup/github-journey.test.tsx
node scripts/redesign/capture-review-fragment.mjs --html "$out/github-import.html" --out "$out/import.png"
node scripts/redesign/capture-review-fragment.mjs --html "$out/github-import.html" --out "$out/variables.png" --disclosure "Environment variables"
```

The `github-import` fixture exports the checked first-import state while its three main detail panels are closed. Select another existing native summary by its visible title to capture that state. Pass `--browser /absolute/path/to/chromium` when using a system browser; otherwise Playwright uses its local managed browser. `--theme dark|light|amoled` and `--width 1100 --height 800` are supported. Pass `--document "$out/standalone.html"` to retain the same static, offline-rendered fixture for independent keyboard or layout checks. For CSS Modules, pass the matching **compiled**, not unhashed source, stylesheet with `--css`; when a route requires its live shell, prefer testing that route against an independent local fixture harness rather than guessing the shell.

Ordinary tests do not write files. Only explicitly instrumented synthetic tests can call the helper. Do not use it with a signed-in browser, a customer dataset, actual credentials or non-fixture DOM. Outputs must stay outside the repository. The renderer runs offline; only source-controlled local fonts and images are inlined. It saves a PNG and JSON recording viewport, content height, wrap/asset checks, open panels and the import CTA position (if present). Inspect the PNG as well as the report. This detects layout regressions; it does not measure usability or straight-through production readiness.

When capturing only an isolated component (rather than a complete screen), use `--frame-width 1008` with a viewport such as `--width 1440 --height 400` to match a comparison strip. The optional frame adds only neutral inset around the actual mounted markup, never product controls, headers or state. The geometry receipt records its width. For a long actual route, use `--viewport-only` to match an original fixed desktop viewport. The HTML and JSON still retain the complete page and its measured scroll height; a viewport image does not show lower controls.

## Fixture index

Run the indicated Vitest file with the opt-in output directory above; each named fragment is written as `<name>.html`. The ordinary public UI does not expose this export. Optional second images are different states of the same real component, not additional screens. Modal examples should be rendered narrowly (e.g. `--frame-width 520`), not stretched to a full page.

| Screen | Mounted test file | Fragment / state |
| --- | --- | --- |
| 01–04 · GitHub import | `tests/redesign/setup/github-journey.test.tsx` | `github-import` closed; for 02, 03 and 04 open `Environment variables`, `Before deployment`, and `Runtime & dependencies` respectively. |
| 05 · Workspace account overview | `tests/redesign/setup/workspace-accounts-journey-v3.test.tsx`; `tests/screens/settings/workspace-accounts-copy-v3.test.tsx` | `workspace-cloud-overview` (empty); `workspace-cloud-mixed` (several records). |
| 06 · AWS ownership | `tests/redesign/settings/cloud-ownership-journey-v3.test.tsx` | `workspace-aws-ownership` (workspace setup); `project-aws-ownership` (project selection). |
| 07 · Account read recovery | `tests/redesign/setup/workspace-accounts-journey-v3.test.tsx` | `workspace-accounts-read-failure` (first read); `workspace-accounts-read-stale` (previous result separately attributed). |
| 08 · Environment evidence | `tests/redesign/settings/environment-settings-journey-v3.test.tsx` | `environment-settings-evidence` (no dated connection check); `environment-settings-warning` (failed attempt and configured warnings). |
| 09 · Create environment | `tests/redesign/settings/environment-create-journey-v3.test.tsx` | `environment-create-unavailable` (selection withdrawn); `environment-create-review` (record-only confirmation). |
| 10 · Change next deploy target | `tests/redesign/settings/environment-target-change-v3.test.tsx` | `environment-target-change-unavailable` (alternate revoked); `environment-target-change-review` (reviewed reassignment). This is the inline compatibility path; the private AWS beta uses the separate project account chooser. |
| 11 · Variables and secret references | `tests/redesign/settings/service-manifest-comparison-journey-v3.test.tsx` | `service-manifest-comparison` (named added/changed/removed rows already opened by a real interaction); `service-manifest-recovery` (scoped comparison unavailable). Capture the full mounted 468px desktop service panel; the edit list and the named diff have different purposes. |
| 12 · AWS hosting ownership | `tests/redesign/settings/ownership-page-journey-v3.test.tsx` | `aws-hosting-ownership-review` (missing current review); `aws-hosting-ownership-recorded` (stored identity match with finite expiry). Actual environment page, including separately read resource records; not an AWS permission or deployment test. |
| 13 · Deployment recovery overview | `tests/redesign/project-views/overview-recovery-journey-v3.test.tsx` | `recovery-overview-failed` (previous recorded release); `recovery-overview-first-failure` (first failed attempt, no released revision). The incident, alert, resource and serving signals are independently recorded facts. |
| 14 · Selected deployment attempt | `tests/redesign/deploys/deployment-history-journey-v3.test.tsx` | `recovery-detail-attempt` (selected historical failure, requested vs current targets); `recovery-detail-unknown` (no verified failed stage or historical target). Real history navigation; recorded journal is not session or runtime output. |
| 15 · Recovery options for a stopped attempt | `tests/redesign/deploys/stopped-deployment-journey-v3.test.tsx` | `recovery-stopped-aws` (no exact cloud retry); `recovery-stopped-sandbox` (eligible local Sandbox review). Read-only fixture views, not a live retry, IAM check or cleanup. |
| 16 · Recorded run journal | `tests/redesign/deploys/recorded-journal-journey-v3.test.tsx` | `recorded-journal-incident` (redacted recorded workflow events, including a line from the failed step); `recorded-journal-empty` (skipped/finished build with no recorded notes). Search covers loaded entries only; this is not live provider or application output. |
| 17 · First project and import recovery | `tests/redesign/setup/workspace-first-project-journey-v3.test.tsx` | `workspace-onboarding-start` (first project); `workspace-onboarding-resume` (return to its repository import); `workspace-onboarding-unavailable` (recover an access read). The linked `/samples` catalog is read-only. |

For a rendered Vitest CSS-module class (e.g. the workspace entry hero), add
`--module-css 'src/app/(product)/overview/workspace-entry.module.css'`.
This uses the installed Next scope processor + Vitest’s stable class identifiers and
refuses a module with no matching class in the captured DOM. Do not pass an
uncompiled CSS module via `--css`: global selectors won't match the fixture.

**18 · Optional workspace tour.** The GitHub, viewer and Usage fixtures are recorded from the actual top-level app shell, after someone explicitly requests the tour; native portals are included. The screenshot tool's `--coach-layout` is restricted to these fixtures. It measures the visible target/card in offline Chromium, applies the same exported production placement helper and restores the focus verified by the mounted test. DOM and product state come from the original React entry; jsdom-provided geometry is never presented as a browser measurement. Include `--module-css src/components/guide/guide.module.css` and the workspace entry module if present. No credentials, cloud or external navigation.

The definitive screen-17 quiet first-project capture is emitted by the screen-18
real-workspace tour fixture *before* opening it, so “Workspace tour” is present
without an unsolicited overlay. Returning/failure states still come from the
screen-17 suite. To replay native desktop/zoom checks run
`node scripts/redesign/check-review-tour.mjs --document /tmp/18-compiled.html`
with the same offline Chromium install.
