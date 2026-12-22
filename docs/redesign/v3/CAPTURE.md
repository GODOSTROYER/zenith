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

When capturing only an isolated component (rather than a complete screen), use `--frame-width 1008` with a viewport such as `--width 1440 --height 400` to match a comparison strip. The optional frame adds only neutral inset around the actual mounted markup, never product controls, headers or state. The geometry receipt records its width.
