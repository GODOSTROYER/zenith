# Fix: repo analysis accuracy, Source page, AI safety (analysis-ai)

- Branch: `fix/analysis-ai`, from master `06b9c0f`. Audit: `claude/audit-ai-analysis` → `docs/audit/2026-12-09/ai-analysis.md`.
- All commits are authored by Arnav Bule. The audit's compose fix is cherry-picked with its author kept.

## What was fixed

### 1. Compose fix ported
- Ported from `claude/audit-ai-analysis` (commit `1e5bc53`). Files: `src/lib/analysis/configs.ts` and `tests/analysis/compose-overrides.test.ts`.
- These compose files no longer invent phantom services that receive every root secret:
  - override and dev fragments with no `image`/`build`;
  - profile-gated services;
  - test/CI compose files;
  - same-image duplicates.

### 2. Detector accuracy (`src/lib/analysis`, `src/lib/importers/compose.ts`)

**Ports**
- Debugger ports (9229, 9230, 5005, 5858, 9222) never beat an app port.
  - `DEBUG_PORTS` is at `dockerfile.ts:86`; `primaryExpose` is at `dockerfile.ts:224`; `choosePort` is in `services.ts`.
- `EXPOSE $PORT` / `${PORT:-3000}` resolve from ARG/ENV, per build stage (`dockerfile.ts`, `substitute`).
- JS fallback chains such as `process.env.PORT || process.env.OPENSHIFT_NODEJS_PORT || 8080` resolve to 8080 (`sources.ts:94`, `jsDefaultAt`).
- Effect on the audit repos: node-docker now gets 3000 (was 9229), and hackathon-starter gets 8080 (was 3000).

**Compose `expose:`**
- A service with `expose:` is now `web` on that port; published `ports:` still win when both are set (`importers/compose.ts`, `exposeOf`).
- django-on-docker's gunicorn is now a web service on :8000. Before, it was a worker.
- `image:` next to `build:` no longer creates a duplicate prebuilt-image service.
- A portless compose service whose Dockerfile has no EXPOSE becomes a worker. The voting-app .NET worker is affected.

**Static sites** (new `src/lib/analysis/ssg.ts`)
- Detects Jekyll, Hugo, Astro, Eleventy, Docusaurus, MkDocs and plain `index.html` sites.
- Each detected site gets its build command, following the detected package manager, and its output directory. Config-file overrides are honoured.
- Astro with `output: "server"` stays a web service.
- `snapshot.ts` keeps the SSG config files. Layout and content directories are kept as one content-less marker each, so the size caps are unchanged.

**Credential false positives**
- `isPlaceholderValue` (`text.ts:199`) is applied to example env files only. It ignores:
  - `your-…`, `<…>`, `[…]`, `{{…}}`, `${…}`;
  - `changeme`, `example`, `dummy`, `test`, `xxx`;
  - model ids;
  - placeholder hosts.
- Real formats (`sk_live_`, AKIA, `ghp_`, JWT, PEM) are still flagged.

**Path warnings**
- File names with unusual characters, on files no analyser reads, are no longer counted as security refusals (`snapshot.ts`, `refusalReason`).
- Traversal, absolute paths, backslashes and control characters are still refused.

**Multi-app repos** (`apps.ts`)
- `listApps`, `isMultiAppRepository` (`:74`) and `scopeRequirements` (assigns each item to the deepest app root).
- next-learn-style repos are flagged with an unknown, "…holds N independent apps; choose one to deploy", and proposal confidence is lowered.
- The Source page then offers per-app selection.
- Voting-app style repos, where a compose file wires the apps together, are not affected.

**Dockerfile choice** (`analyze.ts`)
- Test-only Dockerfiles (`.test`, `.playwright`, `.e2e`, `.ci`) are never chosen.
- Preference order is `.prod`/`.production`, then plain, then other variants, then `.dev`.

### 3. Source page (`/platform/source`)

**Inspect response** (`src/lib/sources/github/inspect.ts:132`)
- One additive field: `plan: SourcePlan`, built by `summarizeForSource` (`src/lib/analysis/summary.ts:106`).
- `plan` contains:
  - detected apps, and a `needsAppChoice` flag for multi-app repos;
  - services with port, health path, start command and image;
  - datastores;
  - env var **names and classification only**;
  - builds (install/build command, output directory) and migrations;
  - risks and unknowns;
  - the proposed sandbox manifest.
- The manifest has **no env values**: secrets are `vault:` references, and code-default config values are dropped.

**UI** (`src/app/(product)/platform/source/`: `source-panel.tsx`, `inspection-view.tsx`, `apply-plan.tsx`, `labels.ts`)
- Empty state, a loading skeleton, and an error callout with Retry.
- An app picker ("Plan this app") for multi-app repos.
- Sections for services, datastores, env names with Secret/Config chips, builds, migrations, risks and unknowns.
- The proposed plan, with "Decisions left to you" and a collapsible manifest JSON.

**Apply to project**
- The new action is `project.applyAnalysis` (`src/lib/actions/defs/project-analysis.ts:89`).
- Requires the editor role; `mutates: true`; risk medium.
- The manifest is validated strictly with `parseEditableManifest`. That refuses:
  - unknown members;
  - inline credentials;
  - literal values on secret-named keys.
- Plan is a diff with a replace warning. Execute either creates a project plus a sandbox environment, or replaces a project's working copy.
- The origin is recorded as `{type:"import", source:"github-analysis", repository, commitSha, root}`.

**Distinct errors** (`source-errors.ts:110`, `classifySourceError`)
- `error.code` is checked first, then the HTTP status. Each case has its own message:
  - nonexistent repo;
  - MFA required;
  - service unavailable;
  - rate limited;
  - private repo;
  - refused;
  - invalid input;
  - sign in.
- The code contract is documented at the top of the file.
- The client `ApiError` now carries `code` (`src/lib/client/api.ts`, additive).
- **Depends on `fix/github-connect`:** until that branch emits codes (e.g. `repo_not_found`), the server still answers a nonexistent repo with a bare 503. The page therefore shows "unavailable" for it; see shot 08.

### 4. AI safety (PROD-BLOCKER)

**Redaction** (new `src/lib/coding-agent/redact.ts`; `redactSecrets` at `:276`)
- Known formats:
  - AWS key ids and secret keys;
  - GCP service-account private keys and Google API keys;
  - GitHub (`ghp_`/`gho_`/`ghu_`/`ghs_`/`ghr_`/`github_pat_`);
  - Stripe (`sk_`/`rk_`/`whsec_`);
  - Slack tokens and webhooks;
  - PEM private keys;
  - JWTs;
  - `scheme://user:pass@host` (only the password is masked);
  - Anthropic/OpenAI, npm, SendGrid and Twilio keys;
  - `Authorization: Bearer` values.
- High-entropy values assigned to secret-looking names are also masked; placeholders are left alone.
- Linear-time patterns; 1 MB adversarial inputs complete within the test's time bound.

**Where it is applied**
- `tools.ts`: files are masked once per snapshot, so `read_file`/`search_files` can't probe secret characters. A backstop also masks every tool result.
- `runner.ts`: the initial prompt is masked, and so is every text/tool_result block before each model call. This also cleans legacy checkpoints.
- Only counts and kinds are stored (`Checkpoint.redactions`), never values.

**Logs**
- The coding agent logs no content. Provider errors are stored as codes only.
- The SDK `logLevel` is pinned to `warn`, so `ANTHROPIC_LOG=debug` cannot dump request bodies.
- A test captures the logger and stdout during a secret-bearing run and asserts both are clean.

**Retry** (`anthropic.ts`)
- Retried: 429, 500/502/503/504, 529/`overloaded_error`, and connection errors.
- Up to 4 attempts with exponential full-jitter backoff (base 1 s, max 16 s).
- `retry-after-ms` and `retry-after` (seconds or HTTP date) are honoured, capped at 30 s.
- SDK `maxRetries: 0`, so every retry is ours and counted.
- Budget ceilings are intact:
  - a wait that would overrun the run's remaining wall time fails at once (`ModelRetryError("deadline")`);
  - usage is charged only on success;
  - `max_tokens` is never raised.
- Never retried: 400/401/403/404/413 and aborts.
- Exhausted retries map to `provider_error` with a reason: `model_rate_limited`, `model_overloaded`, and so on.

### 5. With-key readiness
- **The web process no longer needs `ANTHROPIC_API_KEY`.**
  - `src/lib/coding-agent/platform.ts` no longer passes `modelConfigured`.
  - The worker fails a keyless run with `model_not_configured`. The run is resumable after the key is set.
  - The page states that the key lives on the worker.
- The key is read only from the `ANTHROPIC_API_KEY` env var. No other source was added, and no credential was requested.
- Model ids are current: default `claude-sonnet-5-5`, strong option `claude-opus-5-5` (`budget.ts`).
- Docs drift fixed in `.env.local.example` (`claude-opus-5` → `claude-opus-5-5`) and `docs/platform/operations/DEPLOYING.md:335`.
- **How to supply the key and run** `/platform/coding-agent` and `npm run eval:coding-agent`: see `docs/coding-agent-with-key.md`.
- The coding-agent page now shows distinct messages for: MFA required, MFA unverifiable, identity unverifiable, no model key, and service unavailable (`labels.ts`, `run-controls.tsx`).

## Tests added
| File | What |
|---|---|
| `tests/analysis/compose-overrides.test.ts` | 5: compose phantoms (ported) |
| `tests/analysis/golden/repos.test.ts` (+ `load.ts`, 12 fixture trees) | 21 golden tests: next-learn, nextjs-commerce, node-docker, hackathon-starter, django-on-docker, voting-app, fastapi-template, jekyll, hugo, astro, eleventy, plain-static |
| `tests/analysis/detector-accuracy.test.ts` | 28: each detector fix, both directions |
| `tests/analysis/summary.test.ts` | 5, including no-value-leak of `.env` / hard-coded secrets / code defaults |
| `tests/actions/apply-analysis.test.ts` | 4: create, replace, strict refusals with no audit write, role/tenant |
| `tests/platform-ui/source-errors.test.ts` | 6: classifier code/status/MFA, client `ApiError.code` |
| `tests/platform-ui/source-panel.test.tsx` | 5 (jsdom): sections render, plan → apply → link, app picker, errors, admin gating |
| `tests/coding-agent/redact.test.ts` | 31 declarations (~98 cases): every format, placeholders, structure, idempotence, 1 MB adversarial timing, tool + runner integration (captured model bodies contain no secret), logs clean |
| `tests/coding-agent/anthropic-retry.test.ts` | 19 declarations (33 cases): retryable vs not, retry-after, jitter bounds, give-up mapping, deadline, abort, budget only on success |
| `tests/coding-agent/routes.test.ts`, `service.test.ts` | Web holds no key reference; keyless worker → `model_not_configured` → resume; distinct messages |

Golden fixture sources are stored as `*.src` so that tsc and eslint skip them. The loader strips the suffix.

## Verify
```bash
npx tsc --noEmit -p .
npx eslint src/lib/analysis src/lib/importers src/lib/coding-agent src/lib/actions/defs "src/app/(product)/platform" src/lib/client/api.ts tests/analysis tests/coding-agent tests/actions tests/platform-ui
npx vitest run tests/analysis tests/importers tests/coding-agent tests/actions tests/platform-ui tests/docs
npx vitest run   # full suite
```

## Full-suite result
`npx vitest run`: 1337 files; 25,955 passed and 1,996 skipped.

- **Our one failure is fixed.** `tests/capabilities/action-bridge.test.ts` requires every new mutating action to be mapped. `project.applyAnalysis` is now mapped as `local(MANIFEST_EDIT)`, like `project.importCompose` (`src/lib/capabilities/action-bridge.ts`).
- **10 failures are env-only and fail the same way on untouched master `06b9c0f`:**
  - `tests/acceptance/default-stack-shutdown-diagnostics.test.ts` (4)
  - `tests/deploy/default-stack-j4.test.ts` (3)
  - `tests/ci/guest-file-write-gate.test.ts` (1)
  - `tests/machines/ssm-documents.test.ts` (1, getent)
  - `tests/hosted/build/recipe-worker-child-compatibility.test.ts` (1, pins Node 22.23.3; the sandbox has 22.23.5)
- The sandbox runs as root (uid 0).

## Screenshots
Files are in `shots/analysis-ai/`. They are real Playwright captures of a local **production build** (`next build && next start`), unedited.

**Server setup**
- Run in demo/auth-off mode on a PGlite platform DB.
- Preload `analysis-ai-tools/gh-fixture-double.cjs`. It serves GitHub repo info, commit, tree and the codeload tarball from the golden fixture trees, and refuses every other GitHub request.
- The browser also aborts every request to github.com.
- The driver is `analysis-ai-tools/shots.cjs`.

| Shot | Shape |
|---|---|
| `00-empty-state` | before any inspect |
| `01-single-app`, `02-…-apply-review`, `03-…-applied` | Next.js single app (commerce-shaped): plan, Apply review diff, project created |
| `04-multi-app`, `05-multi-app-app-chosen` | next-learn-shaped course repo: app picker, then one app planned |
| `06-compose-django` | django-on-docker: gunicorn web :8000 via `expose:`, nginx, postgres, migrate |
| `07-static-jekyll` | Jekyll: static site, `bundle exec jekyll build` → `_site` |
| `08-error-missing-repo-real-server` | real server answer today (503 → "unavailable"), pending `fix/github-connect` codes |
| `09-loading` | loading skeleton (request held 4 s in the browser) |
| `10/11/12-error-*-stubbed` | inspect response **stubbed in the browser** with `repo_not_found` 404 / `mfa_required` 403 / `github_unavailable` 503, showing the distinct messages |

## Still open
- **Monorepo build context.** Proposed services for a subdirectory app don't carry `contextDir`/`contextDigest`. A subdirectory Dockerfile build would therefore use the repo root as context.
- **Compose merging.** Base and override files are not merged the way Docker Compose does it. Alternative stacks such as `*.images.yml` are not ignored.
- **Start command.** A compose `command:` still loses to the Dockerfile CMD when there is no prod compose file and no ENTRYPOINT.
- **Multi-app heuristic side effect.** A turborepo of 3+ apps that all use the same framework is also treated as multi-app. The user then picks an app, which is safe but sometimes unnecessary.
- **Applied manifests drop code defaults.** Config values that only had a default in code are dropped from the applied manifest; the app falls back to that default.
- **Redaction is heuristic.** A secret with no recognisable shape under an innocuous name can still pass. It is documented as such.
- **Task text is stored as typed.** The coding-agent run's task text is stored unmasked; only the model copy is masked.
- **Demo-mode MFA.** Whether the coding-agent start is refused by the step-up gate in demo mode (D2) is global auth code, owned by the auth session. The page now shows the distinct MFA message.
- **Error codes for missing / private / rate-limited repos.** These must come from `fix/github-connect`. The UI already consumes them; the contract is in `source-errors.ts`.
- **Not covered here:** a per-workspace BYO key, per-workspace spend/concurrency caps (PR #74), and prompt caching.

## Credentials / user actions needed
- To exercise the with-key path: set `ANTHROPIC_API_KEY` on the **execution worker** process only. Then follow `docs/coding-agent-with-key.md`: platform Postgres, `npm run migrate:platform`, Temporal, `npm run worker`, and an admin with MFA.
- Shortcut: `ANTHROPIC_API_KEY=… npm run eval:coding-agent`, capped at USD 1.50.
- No key was used in this session.

## Shared files touched
- `src/lib/client/api.ts`: additive `ApiError.code`.
- `src/lib/domain/types.ts`: additive `Project["origin"]` member `github-analysis`.
- `src/lib/actions/defs/index.ts`: one registration line.
- `src/lib/capabilities/action-bridge.ts`: one mapping line (`project.applyAnalysis` → local manifest edit).
- `src/lib/sources/github/inspect.ts`: one import and the additive `plan` field. This file is near `fix/github-connect`'s area, but no fetching changed.
- `.env.local.example` and `docs/platform/operations/DEPLOYING.md`: model id / key docs.
- **Not touched:** `next.config.ts`, `middleware.ts`, `package.json`, migrations, tsconfig and the eslint config.
