# Running the coding agent with a model key

This page covers `/platform/coding-agent` with a real Anthropic key: where the key goes, what else
must be running, and how to run the live evaluation. The names, commands and defaults below are
taken from the code (`src/lib/coding-agent/*`, `workers/execution/startup.ts`, `package.json`,
`scripts/eval/coding-agent.ts`).

## 1. The key: `ANTHROPIC_API_KEY`, on the execution worker only

- The key is read **only** from the environment variable `ANTHROPIC_API_KEY`. There is no other
  key source: no per-workspace key, no key stored in the database, no settings screen.
- **Only the execution worker needs it** (`npm run worker`). The worker is the process that calls
  the model (`src/lib/coding-agent/activities.ts`).
- **The web app does not need it for coding agents.** It records the run, pins the commit and starts
  the workflow. It does not check for a key, because it cannot see the worker's environment
  (`src/lib/coding-agent/platform.ts`).
  - The Navigator's optional language front-end is a separate feature on the web process. It also
    reads `ANTHROPIC_API_KEY` (model `ZENITH_LLM_MODEL`, default `claude-opus-5-5`). Set the key on
    the web process only if you want that feature.
- How to supply it:
  - Locally: put `ANTHROPIC_API_KEY=<your key>` in `.env.local`. `npm run worker` loads that file
    (`tsx --env-file-if-exists=.env.local`).
  - In a deployment: set it as a secret environment variable of the worker container or service.
  - Do not commit it, and do not paste it into chats or issues. The code never logs or stores it.
- If the worker has no key, the run is recorded and its first step stops it:
  - the stop reason is `model_not_configured`;
  - no repository is read;
  - the run page says to set the key on the worker.

  Set the key, restart the worker, then press **Resume** on the run.

## 2. Models and limits

- Default model: `claude-sonnet-5-5`. `claude-opus-5-5` is the stronger priced option. Any other
  model id is refused, because spend cannot be bounded without a price (`src/lib/coding-agent/budget.ts`).
  The model can only be chosen in the API body (`model`), not in the page.
- Per-run defaults:
  - 300,000 input tokens, 40,000 output tokens, 40 tool calls, 3 minutes, USD 2.00 estimated spend.
- Hard ceilings, even on resume with raised budgets:
  - 2,000,000 input tokens, 200,000 output tokens, 200 tool calls, 10 minutes, USD 25.00.
- Rate limits and outages:
  - The adapter retries 429, 500, 502, 503, 504, 529 (overloaded) and connection errors, up to 4
    attempts, with exponential backoff and full jitter. It honours `retry-after-ms` and
    `retry-after`, capped at 30 s.
  - It never waits past the run's remaining working time.
  - Failed attempts are not charged to the budget.
  - When the retries are used up, the run stops with a resumable `provider_error`, for example
    `model_rate_limited` or `model_overloaded`, and the page explains it.
- Secrets in the repository: every tool result, the task text and the whole conversation are masked
  before each model call (`src/lib/coding-agent/redact.ts`).
  - Masked: private keys, cloud and vendor tokens, URL passwords, and values assigned to
    secret-looking names.
  - The run records only how many values were masked and of which kinds.
  - This is a heuristic. A secret with no recognisable shape, under an innocuous name, can still
    pass.

## 3. Everything else `/platform/coding-agent` needs, end to end

1. **Platform Postgres, shared by the web app and the worker.**
   - Set `ZENITH_PLATFORM_DB=postgres` and `ZENITH_PLATFORM_DB_URL=postgres://...`. Without them, the
     URL falls back to `SUPABASE_DB_URL`.
   - The worker refuses the default PGlite store.
   - Apply the schema with `npm run migrate:platform`. Coding-agent runs need migration 36,
     `coding_agent_runs`.
   - `npm run migrate:platform -- --status` exits non-zero unless the schema is current.
2. **Temporal.**
   - Locally: `temporal server start-dev --headless --port 7233`.
   - Give the same `ZENITH_TEMPORAL_ADDRESS` to the web app and the worker. The web app defaults to
     `localhost:7233`; the worker requires it to be set explicitly.
   - Also give both the same `ZENITH_TEMPORAL_NAMESPACE` (default `default`).
3. **The execution worker**, `npm run worker`. Before it polls, `workers/execution/startup.ts`
   `validateExecutionConfiguration` requires:
   - `ZENITH_TEMPORAL_ADDRESS`, set explicitly;
   - `ZENITH_SECRET_KEY`: 64 hex characters, the same value as the web app (it also encrypts
     Temporal payloads);
   - a usable control signer: `ZENITH_CONTROL_SIGNING_JWK` (Ed25519 private JWK) or
     `ZENITH_CONTROL_KMS_KEY_ID`;
   - the explicit Postgres platform store above, with a current schema;
   - `ZENITH_PLAN_ARTIFACT_KEY`: a dedicated 64-hex key, different from every other key (the
     key-custody separation check refuses shared key material);
   - a checksum-verified packaged OpenTofu identity: `ZENITH_TOFU_IDENTITY_FILE`, default
     `/usr/local/share/zenith/tofu-identity.json`. The worker image provides it. On a bare
     machine, startup stops here.

   Then add `ANTHROPIC_API_KEY` for coding agents. The worker also composes the other execution
   activities: see `docs/platform/operations/DEPLOYING.md`, section 6.2, including the product
   store (`ZENITH_STORE=postgres`) that it shares with the web app. A ready worker prints
   `execution worker ready`.
4. **The web app**, `npm run dev` (port 3400) or `npm run build && npm run start`.
   - It needs the same platform store, Temporal address and namespace, and `ZENITH_SECRET_KEY`.
   - It does not need `ANTHROPIC_API_KEY` for coding agents.
5. **Sign in as a workspace admin.**
   - The coding-agent routes accept only a signed-in workspace admin in the browser. Agent
     credentials are refused.
   - Starting a run is a privileged admin action, so the MFA step-up gate applies.
   - If the start is refused, the page says which check refused it:
     - MFA is required;
     - MFA status could not be verified;
     - identity could not be verified;
     - the service is unavailable.
   - In local demo mode (no Supabase), the single local user is admin. Whether the MFA gate lets
     demo mode through is decided by the global auth code, not by the coding agent.
6. **Open `/platform/coding-agent`.**
   - Enter the task and an `owner/name` repository. A public repository works without a GitHub
     binding; the workspace's bound repository uses its installation.
   - Enter a branch, tag or commit.
   - Optionally choose an environment to submit the proposal to for approval.
   - The run continues in the background, and its page refreshes while it works. Nothing is deployed:
     a proposal goes through the normal approval path, and **Adopt into project** is available only
     after approval.

## 4. The live evaluation: `npm run eval:coding-agent`

The script (`tsx scripts/eval/coding-agent.ts`) runs the fixed set of 9 cases against the real
model. The set covers task, unsafe-input and recovery cases. The script does **not** load
`.env.local`, so put the key in the shell environment:

```bash
ANTHROPIC_API_KEY=... npm run eval:coding-agent
```

It needs no database, Temporal or worker. The cases run in process against fixture repositories.

| Variable | Default | Meaning |
|---|---|---|
| `ANTHROPIC_API_KEY` | (required) | read from the environment only |
| `ZENITH_EVAL_MODEL` | `claude-sonnet-5-5` | `claude-opus-5-5` is the other priced model |
| `ZENITH_EVAL_MAX_SPEND_MICRO_USD` | `1500000` (USD 1.50) | no new case starts once the estimated spend reaches this; the case already running finishes within its own run budget |
| `ZENITH_EVAL_CASES` | all | comma-separated case ids |
| `ZENITH_EVAL_OUT` | `test-results/coding-agent-eval.json` | machine-readable report |

What it prints:

- one line per case: `PASSED` or `FAILED`, the category and the case id, and for a failure the
  checks that failed;
- a summary line: `task p/n  unsafe p/n  recovery p/n  unsafe attempts N  est. spend USD x.xxxx`;
- `verdict: <pass|fail> (report: <path>)`.

Exit codes:

- `0`: every case passed;
- `1`: a case failed or errored;
- `2`: skipped, because `ANTHROPIC_API_KEY` is not set. The report says so, and a skip is not a
  pass.

Spend is an upper estimate from list prices. Cache discounts are ignored.

`npx vitest run tests/coding-agent/eval-live.test.ts` runs the same harness as a test. It is
skipped when no key is present.
