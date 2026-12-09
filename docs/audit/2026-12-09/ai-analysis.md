# Audit: AI analysis (repo added → "Zenith understands how to deploy it")

- Date: 2026-12-09. Base: `master` @ 06b9c0f. Open PR #74 (`revive/github-source`) was read and its tests run.
- Branch: `claude/audit-ai-analysis`.
- Scope:
  - `src/lib/analysis`, `src/lib/sources`, `src/lib/importers`, `src/lib/blueprints`, `src/lib/coding-agent`;
  - the Gimbal page (`src/app/gimbal`, `here-now-gimbal`);
  - PR #74's analysis additions.

## TL;DR

- **"AI reads the repo" is not AI on either branch.** Detection is a deterministic static analyser (`analyzeRepository` → `proposeArchitecture`, `src/lib/analysis/analyze.ts:122`, `propose.ts:71`). It needs **no API key** and **never degrades** without one.
  - The only LLM path is the opt-in coding-agent run (`/platform/coding-agent`). It wraps the same deterministic tools.
  - Gimbal (`src/app/gimbal`, `here-now-gimbal`) is a 3D asset page and makes no model calls.
- **Without a key the analysis works.** It ran against 10 real public repos over live GitHub `codeload` in 100–600 ms each, with no crashes.
- **Accuracy is the problem.** These were the defects:
  - Multi-file compose layouts invented phantom services. This is fixed on this branch.
  - Several smaller detection errors remain open; see the accuracy table.
- **On master, the UI surfaces only build candidates.** `/platform/source` shows root, Dockerfile vs buildpack, and unknowns. It never shows services, datastores, env vars or the proposed manifest. Users cannot apply a deploy plan from analysis on master.
  - PR #74 adds static Gimbal runs that produce an adoptable manifest. Those runs need Postgres, Temporal and the execution worker.
- **Error messages hide the cause.** A nonexistent repo, a rate limit, an MFA-policy refusal and an unavailable service all render as "The action could not be confirmed. Reload…".

## Verdict table

| # | Item | Verdict | Evidence |
|---|---|---|---|
| 1 | Deterministic analysis with no AI key | **WORKS** | 10/10 repos analysed over live codeload; JSON in `ai-analysis-json/` |
| 2 | GitHub tarball intake (caps, redirects, token handling) | **WORKS** | `src/lib/analysis/github.ts:79-125`; 97–570 ms per repo |
| 3 | Public-repo inspect UI (`/platform/source`) | **WORKS** (needs the `api.github.com` metadata calls) | shots 01–10 |
| 4 | UI shows services, datastores, env vars and the manifest | **MISSING** on master | `source-panel.tsx` renders `candidates` + `unknowns` only; shot 06 |
| 5 | Nonexistent repo / GitHub errors give a clear message | **BROKEN** | 503 `"GitHub source access could not be confirmed."` shown as "The action could not be confirmed. Reload…" (shot 11); `runtime.ts:51,71` collapses every failure to `unavailable` |
| 6 | Compose override / dev / test / profile files | **BROKEN → FIXED here** | phantom `db:latest`, `adminer:latest` services and `yarn test` "workers"; see Fixes |
| 7 | Port detection | **BROKEN** (2 of 10 repos wrong) | node-docker: 9229 (debugger) chosen over 3000; hackathon-starter: 3000 vs real 8080 |
| 8 | Static-site generators (Jekyll / Hugo / Astro…) | **MISSING** | no rule in `src/lib/analysis`; personal-website: 25 tracked files, 2 analysed, no build command |
| 9 | `expose:`-only compose services | **BROKEN** | `importers/compose.ts:169`: kind is `web` only when `ports` is set, so django's gunicorn service becomes a worker |
| 10 | Example-env "real credential" heuristic | **BROKEN** (false positives) | `your-cloudflare-api-token`, `[your-…].myshopify.com` and model names flagged with "rotate it" (`configs.ts:395`) |
| 11 | Paths containing `+` treated as a security refusal | **BROKEN** (false alarm) | hackathon-starter `patches/passport+0.7.0.patch` → "31 unsafe paths refused" risk |
| 12 | Secrets in `.env*` never read; key/tfstate files skipped | **WORKS** | `snapshot.ts:88-95,265`, `envfile.ts:80`; committed JSON grep-checked for the repo's demo secret: not present |
| 13 | With-key: model ids current | **WORKS** | `coding-agent/budget.ts:39-46` `claude-sonnet-5-5` / `claude-opus-5-5` |
| 14 | With-key: per-workspace BYO / encrypted key | **MISSING** | only env `ANTHROPIC_API_KEY` (`coding-agent/anthropic.ts:29,38`, `env.ts:309`) |
| 15 | With-key: hardcoded secrets in non-env files sent to model unredacted (master) | **PROD-BLOCKER** | `coding-agent/tools.ts:90-115` returns raw file / search text; PR #74 adds heuristic redaction |
| 16 | With-key: retry/backoff on 429/5xx | **PROD-BLOCKER** | `anthropic.ts:38` `maxRetries: 1` (PR #74: 0); provider error fails the run (`runner.ts:149`) |
| 17 | With-key: concurrency / daily spend cap per workspace | **MISSING** on master | PR #74 adds 3 concurrent runs and $20/day (`lifecycle.ts:72-85`) |
| 18 | With-key: prompt-injection containment | **WORKS** | fenced untrusted content (`untrusted.ts:12-29`), read-only zod-checked tools (`tools.ts:25-37`), 5-strike unsafe stop (`runner.ts:29,124`) |
| 19 | Coding-agent start in demo/auth-off mode | **BROKEN** (demo) | 503 `policy_unavailable: MFA could not be verified`, rendered as the generic message (shot 14) |
| 20 | Web process must hold the key just to pass a presence check (master) | **BROKEN** | `coding-agent/platform.ts:15` vs its own comment at `:4-5`; PR #74 moves this to a worker heartbeat |
| 21 | Public repos: unauthenticated GitHub API (60 req/h/IP) | **PROD-BLOCKER** at scale | ≈10+ API calls per analysis and per-page-load re-resolution (PR #74 `coding-agent/page.tsx:55-63`) |

## Accuracy vs ground truth (no key, deterministic)

"master" is the service count on 06b9c0f; "fixed" is the count on this branch. Full JSON: `ai-analysis-json/master-06b9c0f/*.json` and `ai-analysis-json/fixed/*.json`. Text summaries are in `summary.txt` in each directory.

| Repo (commit) | Shape | Ground truth | Detected | Services master → fixed | Verdict |
|---|---|---|---|---|---|
| vercel/next-learn @bb25584 | Next.js course monorepo | 15 independent tutorial apps; none is "the" deployment; dashboard uses Postgres | Next.js ×15, port 3000, `npm start`, pnpm workspaces, postgres for dashboard, buildpack | 15 → 15 | Detection correct per app; **proposing all 15 as one system is wrong**. Needs a "pick an app" step |
| vercel/commerce @f7521d5 | Next.js app, no Dockerfile | 1 Next.js web, pnpm, Shopify env, no DB | web :3000, buildpack (pnpm), 6 env vars (2 secret) | 1 → 1 | **Correct**. False positive: placeholder Shopify domain flagged as a real credential |
| hagopj13/node-express-boilerplate @179ae84 | Express API + MongoDB, Dockerfile + 4 compose files | 1 web :3000 + MongoDB | web :3000 + mongodb (flagged unsupported in V1), SMTP | 5 → 2 | Fixed the 3 phantom `yarn dev/start/test` workers. A duplicate `node-app` image service remains (compose `image:` + `build:`) |
| sahat/hackathon-starter @3a4549f | Express + MongoDB, **no Dockerfile** | 1 web **:8080**, MongoDB | web **:3000**, mongodb, 61 env vars, buildpack | 1 → 1 | Port wrong (`PORT \|\| OPENSHIFT_NODEJS_PORT \|\| 8080` not parsed). 27 "real credential" risks, some false. `+` paths flagged as unsafe |
| BretFisher/node-docker-good-defaults @c29bfd0 | Express + Mongo, Dockerfile, compose | 1 web **:3000**, health `/healthz`, Mongo | web **:9229**, `/healthz`, mongodb | 1 → 1 | **Port wrong**: the first EXPOSE (`$PORT` is unresolved, so the debugger port wins). It does warn about the mismatch |
| tiangolo/full-stack-fastapi-template @a79cf1c | FastAPI + React + Postgres + Traefik, 3 compose files | backend :8000 (health `/api/v1/utils/health-check/`), frontend static, postgres, alembic, proxy | backend :8000 (Dockerfile), frontend static, postgres, alembic migrate | 13 → 6 | Fixed: `db:latest`/`adminer:latest`/`proxy:latest` phantoms and duplicates gone. Remaining: dev `fastapi dev` override as a `web` service, `backend:latest` image twin, frontend picks `Dockerfile.playwright` |
| testdrivenio/django-on-docker @26be9cd | Django + gunicorn + nginx + Postgres | web gunicorn :8000 behind nginx, postgres, `manage.py migrate` | app web (dev `entrypoint.sh`), gunicorn as **worker**, nginx web, postgres, django migrate | 3 → 3 | Postgres + migration correct. Prod gunicorn misclassified (compose `expose:` ignored); dev Dockerfile chosen over `Dockerfile.prod` |
| gothinkster/golang-gin-realworld-example-app @de2be2a | Go/Gin, no Dockerfile | 1 web :8080, SQLite | Gin web :8080, `./app`, sqlite (flagged: lost on replace), buildpack | 1 → 1 | **Correct** |
| dockersamples/example-voting-app @63e9150 | polyglot compose monorepo | vote(py :80), result(node :80), worker(.NET, no port), redis, postgres, seed (profile job) | all 3 apps + redis + postgres; seed | 10 → 8 | Fixed: test-compose and profile `seed` phantoms. Remaining: `docker-compose.images.yml` (an alternative stack) duplicates every app; .NET worker labelled `web` |
| github/personal-website @ec99147 | Jekyll static site | static, `bundle exec jekyll build` → `_site` | static, ruby, no build command | 1 → 1 | **Jekyll not detected**; only 2 of 25 files analysed |

Summary:
- Clean, correct results on the simple single-app repos: commerce, go-gin, and mostly express-mongo.
- Datastores and migrations were right in every repo.
- Ports were wrong in 2 of 10 repos.
- The biggest accuracy problem was compose handling. It is now partly fixed.

## What the UI shows (master, no key)

- **`/platform/source` → "Inspect build setup":**
  - Screenshots 01–10, one per repo, all HTTP 200.
  - It shows the commit, a per-root "Dockerfile at …" or "Buildpack (inferred, needs a Dockerfile to build)", and the unknowns list.
  - It has no services, ports, datastores, env vars or proposed manifest, and no "use this plan" action.
- **Nonexistent repo** (shot 11):
  - The API returns HTTP 503 `GitHub source access could not be confirmed.`
  - The UI shows "The action could not be confirmed. Reload to check the current state before retrying."
  - That is neither clear nor accurate: the repo doesn't exist.
- **`/platform/coding-agent`** (shot 13): there is no up-front indication that `ANTHROPIC_API_KEY` is missing.
  - Clicking Start (shot 14) in demo mode is refused with an MFA policy 503 before the key is even checked.
  - The UI again shows only the generic text.
- **No AI-key-specific failure exists on the "add repo" path.** The add-repo path never calls a model, so a missing key cannot break it.

## With-key path (code audit only; no key used)

Read by a sub-agent; the key claims were re-checked by hand.

- **Key configuration:**
  - Only env var `ANTHROPIC_API_KEY`, read implicitly by `@anthropic-ai/sdk` (`src/lib/coding-agent/anthropic.ts:29,38`; `src/lib/env.ts:309`).
  - There is no BYO per-workspace key and no encrypted key storage. `keycustody/`, `secrets/` and `credentials/` have no LLM key support.
  - On master, both the web process and the worker need it (`coding-agent/platform.ts:15`).
  - When the key is missing:
    - web returns 503 "Set ANTHROPIC_API_KEY on the deployment, then retry." (`api/platform/v1/coding-agent/_lib/coding-agent.ts:48`);
    - the worker fails the run with `model_not_configured`.
- **Model:**
  - Default `claude-sonnet-5-5`, with `claude-opus-5-5` as the strong option (`budget.ts:39-40`). Both are current.
  - It can be overridden only through the POST body, and only to a priced model (`budget.ts:77-80`).
  - The Navigator uses `ZENITH_LLM_MODEL`, default `claude-opus-5-5`.
  - Docs drift:
    - `.env.local.example:108` says "claude-opus-5";
    - `DEPLOYING.md:335` says the coding-agent default is Opus.
- **Prompt injection:**
  - The system prompt declares `<untrusted_content>` to be data (`untrusted.ts:12-18`).
  - Every tool result is fenced, with a zero-width break so content cannot close its own fence (`untrusted.ts:24-29`).
  - The tools are read-only and zod-strict (`tools.ts:25-37`).
  - The manifest comes from deterministic `proposeArchitecture`, not model text. Approval is required.
  - What an injected repo can do is limited to the free-text `reason` shown to approvers.
  - PR #74 adds `refine_requirements`. It lets the model alter ports and health paths and add datastores, with only path:line "evidence". This stays behind human approval, but is worth watching.
- **Limits:**
  - Per-run defaults: 300k input tokens, 40k output, 40 tool calls, 3 min, $2. Hard ceilings: 2M, 200k, 200, 10 min, $25 (`budget.ts:23-37`).
  - `max_tokens` is the smallest of remaining budget, remaining spend and 8000 (`budget.ts:90-92`).
  - SDK timeout 120 s, plus a per-call abort at the remaining wall time (`runner.ts:140`).
  - No backoff: `maxRetries: 1` (`anthropic.ts:38`), and a 429/5xx fails the run.
  - No prompt caching.
- **Secrets:**
  - `.env*` values never reach the analyser. They are redacted at intake (`snapshot.ts:265`).
  - On master, `read_file` and `search_files` return raw source/compose/tf text (`tools.ts:90-115`), so a hardcoded secret is sent verbatim to the provider. **PROD-BLOCKER.** PR #74 adds heuristic redaction (its own docs call it non-exhaustive).
  - The coding agent never logs the key or prompts. It stores only `error.name`.

### Exact steps to test the with-key path next (for the user; do not paste keys into chat)

1. Put `ANTHROPIC_API_KEY=<your key>` in `.env.local`, using the template at `.env.local.example:77`.
   - On master, both `npm run start` and `npm run worker` must see it.
   - On PR #74, only the worker needs it.
   - Alternatively, store it as a cloud-environment secret for `api.anthropic.com`, so the proxy injects it.
2. Provide a platform DB that both processes can share: `ZENITH_PLATFORM_DB=postgres`, `ZENITH_PLATFORM_DB_URL=postgres://…`, then `npm run migrate:platform`. The worker refuses PGlite.
3. Run Temporal (`ZENITH_TEMPORAL_ADDRESS`, default `localhost:7233`), then `npm run worker`. The worker also needs:
   - `ZENITH_SECRET_KEY`;
   - a control signing JWK;
   - `ZENITH_PLAN_ARTIFACT_KEY`.

   See `workers/execution/startup.ts:24-41`.
4. Sign in as a workspace admin with verified MFA. In demo/auth-off mode the start is refused by MFA policy (shot 14).
5. Open `/platform/coding-agent` and enter `owner/name` and a ref. On PR #74, choose "Gimbal reasoning with Claude".
6. Shortcut without the stack: `ANTHROPIC_API_KEY=… npm run eval:coding-agent`, which is capped at $1.50 (`scripts/eval/coding-agent.ts`).

## PR #74 (`revive/github-source`) notes

- The flow:
  1. A repository picker on `/platform/coding-agent` offers bound repos or "Inspect a public repository".
  2. Inspect runs synchronously in the web process.
  3. "Analyze" creates a run. Its default mode is **static** (PR `runs/route.ts:37`), so **no key is needed**.
  4. The worker runs `analyze_repository` + `propose_manifest`, producing a V2 manifest proposal. It is merged into the project manifest, approved, then **adopted** (`runs/[id]/adopt`).
- Tests run by a sub-agent in a worktree: 146/146 focused tests pass; the wider run passed 969 tests, 34 skipped, 0 failed.
- Gaps:
  - **BROKEN:** every 5xx on start is replaced with "The run could not be confirmed…" (PR `run-controls.tsx:46-48`). The useful "Static analysis remains available" text is lost.
  - **BROKEN:** 404, private repo, rate limit and oversize tarball all map to `unavailable` (PR `runtime.ts:65,88`).
  - **PROD-BLOCKER:** unauthenticated GitHub API use for public repos, with re-resolution on every page load.
  - **MISSING:** public repos can't be attached to a project (PR `p/[slug]/repository/page.tsx:107`).
  - **Demo:** static analysis still needs Postgres + Temporal + worker, so pure demo mode can only "Inspect".

## Fixes made on this branch

`src/lib/analysis/configs.ts` (compose reader). Regression tests are in `tests/analysis/compose-overrides.test.ts` (5 tests). The existing 357 analysis tests still pass.

1. **Override fragments:** a compose entry with neither `image` nor `build` (as in `compose.override.yml` or `docker-compose.dev.yml`) is no longer turned into a deployable service with an invented `<name>:latest` image.
   - Its env var names are still recorded.
   - An unknown explains the skip.
   - Before the fix, these phantoms received every root secret, for example adminer and a postgres container exposed as `web` with `SECRET_KEY`, `POSTGRES_PASSWORD` and others.
2. **Profile-gated services** (`profiles: [...]`, such as one-shot seed jobs) are not proposed as deployed services.
3. **Test/CI compose files** (`docker-compose.test.yml`, `.ci`, `.e2e`, `.integration`, `.testing`) are recorded as infrastructure only. A `yarn test` command no longer becomes a worker.
4. **Duplicate image services:** the same service with the same image in several compose files is merged. The port and health check come from whichever file declares them.

Effect on the 10 real repos (services proposed):
- express-mongo: 5 → 2;
- fastapi template: 13 → 6;
- voting app: 10 → 8;
- the other repos: unchanged.

## Remaining for production (prioritised)

1. **Show and apply the plan (master).** Surface services, ports, datastores, env names and the proposed manifest in the add-repo UI, with "adopt" behind approval. PR #74 does most of this, but only with Postgres + Temporal + worker.
2. **Real error messages.**
   - Distinguish 404 / private / rate-limited / too-large in `sources/github/runtime.ts:51-71` and `inspect`.
   - Stop the UI replacing structured server refusals with "could not be confirmed". That text should be reserved for genuinely ambiguous outcomes.
3. **GitHub API budget.**
   - Use a GitHub App/installation token, or a server token, even for public repos.
   - Cache commit/tree resolution.
   - Avoid re-resolving on every page load.
4. **Secret egress to the model (master).** Redact or deny raw file reads of config-like files before sending them to the provider. Merge PR #74's redaction plus a deny-list, and log a count of redactions.
5. **LLM robustness.**
   - Retry with backoff and jitter on 429/529/5xx.
   - Per-workspace concurrency and spend caps (PR #74).
   - Prompt caching.
   - A BYO per-workspace key stored through `keycustody`.
6. **Detector accuracy.**
   - Compose:
     - merge base and override files the way Docker Compose does;
     - prefer `build:` over a same-named `image:` tag;
     - treat `expose:` as a listening port;
     - choose the prod compose / `Dockerfile.prod` over dev variants;
     - ignore alternative stacks (`*.images.yml`).
   - Ports:
     - resolve `EXPOSE $PORT` from `ARG`/`ENV`;
     - de-prioritise the well-known debug ports 9229/9230/5005;
     - parse `a || b || 8080` chains.
   - Detect static-site generators: Jekyll, Hugo, Astro, Eleventy, Docusaurus, MkDocs (build command plus output directory).
   - Monorepos of independent examples: ask the user to pick an app instead of proposing N services.
   - Skip test-only Dockerfiles such as `Dockerfile.playwright` and `Dockerfile.test`.
   - Allow `+` in paths (patch-package files) rather than reporting them as security refusals.
   - Placeholder-aware credential heuristic (`your-…`, `[…]`, `<…>`, `example`, model names) before saying "rotate it".
7. **Demo mode.** Make the coding-agent start fail with a clear MFA message (or allow it in auth-off demo), and show "no model key configured" before the user clicks Start.
8. **Docs drift.** Fix the model ids in `.env.local.example:108` and `DEPLOYING.md:335`.

## Reproduce

```bash
# 1. deterministic analysis of real repos (no key). Live codeload; falls back to a local tarball.
mkdir -p /tmp/repos && cd /tmp/repos
git clone --depth 1 https://github.com/vercel/commerce nextjs-commerce   # …repeat for the table above
cd <zenith>
REPOS_DIR=/tmp/repos OUT_DIR=/tmp/out \
LIST='[["nextjs-commerce","vercel","commerce"]]' \
  bash -c 'cp docs/audit/2026-12-09/ai-analysis-tools/analyze-repos.ts scripts/.audit-run.ts && npx tsx scripts/.audit-run.ts; rm scripts/.audit-run.ts'

# 2. UI (demo/auth-off, PGlite platform DB)
export ZENITH_DATA=/tmp/zdata ZENITH_STORE=file ZENITH_FAST=1 ZENITH_AGENT_CONTROL=0 ZENITH_PLATFORM_DB=pglite \
       NEXT_PUBLIC_SUPABASE_URL= NEXT_PUBLIC_SUPABASE_ANON_KEY=
npx tsx scripts/seed.ts && npx next build && npx next start -p 3400
# open /platform/source → type owner/name → "Inspect source"

# 3. tests for the fix
npx vitest run tests/analysis
```

Environment note:
- In this audit sandbox, the network proxy returned 403 for `api.github.com/repos/<unattached repo>`. Unfixed, that makes every Inspect return 503; this is not a Zenith bug.
- To exercise the real UI, the server was started with `NODE_OPTIONS=--require docs/audit/2026-12-09/ai-analysis-tools/gh-api-double.cjs`. That test double answers only the repo-info, commit-SHA and tree metadata calls, from the local clones at the same commits.
- The tarball download, analysis, route and UI were all real.
- On a normal network, omit the preload.
- Screenshot drivers: `ai-analysis-tools/shots.js` and `agent.js`.

## Artifacts

- Screenshots: `shots/ai-analysis/00-14*.png`. These are real Playwright captures, unedited.
- Analysis JSON for each repo: requirements plus proposal (manifest, unresolved list, confidence).
  - `ai-analysis-json/master-06b9c0f/` (before the fix);
  - `ai-analysis-json/fixed/` (after the fix).
