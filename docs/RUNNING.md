# Running Zenith

Three ways, in increasing order of setup: **local dev** (no Docker), **local dev
plus LocalStack** (real S3 and SQS), and **everything in containers**.

If anything below does not behave, run `npm run doctor` first — it reports what
is configured, what is reachable, and the fix for each thing that is not.

---

## 1. Local development

```bash
npm install
npm run setup
npm run dev:demo      # no Supabase keys: the auth-off local demo
# or, with Supabase keys in .env.local:
npm run dev
```

Open <http://localhost:3400>.

`npm run setup` is safe to re-run. It checks Node and Docker (reporting, never
requiring), copies `.env.local.example` to `.env.local` if you do not have one,
seeds the "Kepler Labs" demo workspace when the data directory is empty, and
prints the commands that make sense for *your* machine.

### Authentication is required: Supabase keys, or explicit demo mode

Zenith **fails closed** without an identity provider. With no
`NEXT_PUBLIC_SUPABASE_URL` / `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` and no
`ZENITH_DEMO_MODE=1`:

- every page answers **503** "Authentication is not configured", and every
  `/api/*` route answers 503 JSON with the fix;
- a **production** server (`npm start`, the container) **refuses to start**,
  with the reason as the first line of its log.

**Local demo mode** is the explicit opt-in, `ZENITH_DEMO_MODE=1`: one local user
who is admin of everything, no sign-in. That is a complete, working install —
every deployment path works against the built-in sandbox provider. It is for
your own machine. **Every visitor who can reach the port is an admin**, so every
page shows a red "Demo mode — no sign-in, every visitor is an admin. Not for
production." banner, and under `NODE_ENV=production` the server logs a loud
warning at boot. The flag is read at run time and is ignored once Supabase keys
are configured.

Turn it on in any of these ways:

- `npm run dev:demo` / `npm run start:demo` (sets it for that one run);
- `ZENITH_DEMO_MODE=1` in `.env.local` (then plain `npm run dev` works);
- `ZENITH_DEMO_MODE=1 docker compose --profile app up` for the container.

Before this change, a missing key silently meant "everyone is admin", which is
how a production image built without keys became an open admin console.

The flag takes exactly `1` (`true`, `yes` and the like are not an opt-in). One
helper reads it (`demoModeFlag()` in `src/lib/supabase/env.ts`) for the boot
check, the request path, the ephemeral signing key below and the compute
snapshot fallback. A typical full local demo:
`ZENITH_DEMO_MODE=1 ZENITH_STORE=file ZENITH_FAST=1 ZENITH_AGENT_CONTROL=0 ZENITH_PLATFORM_DB=pglite npm run dev`
with every `NEXT_PUBLIC_SUPABASE_*` variable empty.

**Capability-grant signing key in demo mode.** Placement Compare, deploys and
other approved actions sign capability grants with `ZENITH_CONTROL_SIGNING_JWK`.
If that variable (and `ZENITH_CONTROL_KMS_KEY_ID`) is unset, `ZENITH_DEMO_MODE=1`
is set and no Supabase variable is set at all (URL, publishable or anon key),
Zenith generates an **ephemeral Ed25519
key in memory** on first use. It is never written to disk or logged. Limits:

- grants it signed stop verifying after a restart;
- it is per process: a worker or runner started as a separate process gets its
  own key (or none) and rejects grants signed by the web server;
- under `NODE_ENV=production` it prints a `DEMO MODE: …` warning once.

Any Supabase configuration, or a missing demo flag, keeps the old fail-closed
behaviour ("Capability grants cannot be signed …"). For a persistent dev key,
generate one and put it in `.env.local` as `ZENITH_CONTROL_SIGNING_JWK`:

```bash
node -e "const {generateKeyPairSync}=require('crypto');const j=generateKeyPairSync('ed25519').privateKey.export({format:'jwk'});j.kid='local';j.alg='EdDSA';console.log(JSON.stringify(j))"
```

Production must always set `ZENITH_CONTROL_SIGNING_JWK` (or
`ZENITH_CONTROL_KMS_KEY_ID`); see `src/lib/credentials/OPERATIONS.md`.

| Command | What it does |
| --- | --- |
| `npm run dev` | Turbopack dev server on 3400 (needs Supabase keys or `ZENITH_DEMO_MODE=1`) |
| `npm run dev:demo` | The same with `ZENITH_DEMO_MODE=1`: the auth-off local demo |
| `npm run dev:webpack` | Original webpack dev server as a compatibility fallback |
| `npm run setup` | First-run setup, idempotent |
| `npm run doctor` | Configuration and reachability report |
| `npm run seed` | Reset to the demo workspace (**wipes the data directory**) |
| `npm run verify` | typecheck + lint + tests + smoke + Gimbal asset verification |
| `npm run build && npm start` | Production build, then serve it on 3400 (refuses to start without Supabase keys or `ZENITH_DEMO_MODE=1`) |
| `npm run build && npm run start:demo` | The production build as the auth-off demo (logs a warning, shows the banner) |

Development routes compile on first use; production builds compile all routes
ahead of time. `npm run dev` uses the stable development Turbopack support in
Next 15.5.24. Production builds continue using webpack. Stop the current server
before switching bundlers or running a production build: both use `.next`.

The provider SDKs load as server-only Node dependencies rather than being
bundled into every route. Tailwind scans `src`, and TypeScript excludes scratch
data/app copies. Fonts are bundled locally with their licenses, so compilation
does not fetch Google Fonts. JSON polling waits for each response to finish,
shares pending reads, and backs off on unchanged data; a slow compile cannot
build up overlapping polls.

Screens import UI primitives directly from `components/ui/<component>` to keep
unrelated client components out of each route's server graph. The action catalog
travels with the existing bootstrap response; the product layout no longer
imports execution handlers. Navigator loads its execution runtime on mutation,
and its model name arrives with the page instead of a second server action.
The 3D character and System Map render only in the browser; map inspectors,
import dialogs and export panels load when requested. Loading boundaries reuse
the existing skeleton primitives while the next route resolves.

These changes reduce compilation work; they do not remove Next's first-use
compilation in development. Compare cold routes with a stopped server and a
fresh build directory, in the same order and with the same data. Warm navigation
and production serving should be measured separately from cold development.

On Windows, run production builds in the actual project directory. Do not build
a scratch app whose `node_modules` is a junction to this project: Next 15.3.3
can reproduce that junction in standalone output, then follow it while cleaning
the output on a later build. Use separate installed dependencies for a scratch
production build. The normal project uses a real `node_modules` directory.

---

## 2. With LocalStack (real S3 and SQS)

LocalStack is optional. It exists so a deployment provisions *something real*
without touching a cloud account.

```bash
npm run localstack:up     # docker compose up -d localstack
npm run dev
```

Then in Zenith, create a connection with the **LocalStack** provider and deploy
to it.

`npm run localstack:down` stops the container (`localstack:up` restarts it in
seconds); `npm run localstack:logs` tails it.

### What LocalStack actually exercises

Be precise about this, because Zenith is:

| Resource kind | On LocalStack |
| --- | --- |
| Object store (S3 bucket) | **Real.** `s3:CreateBucket`, verified with `HeadBucket`, listed back by drift detection. Removing it from the manifest really runs `s3:DeleteBucket` — and refuses if the bucket still holds objects, unless the environment allows stateful deletion |
| Queue (SQS) | **Real.** `sqs:CreateQueue`, real queue URL recorded as an output. Removing it really runs `sqs:DeleteQueue` — and refuses while messages are still in the queue, unless the environment allows stateful deletion |
| Postgres, Redis, containers, load balancers, DNS, email | **Simulated locally.** LocalStack Community has no RDS/ElastiCache/ECS/ALB, so those steps run as *labeled* local simulations — the step title says so, and drift reports them as "not looked at" rather than claiming they are healthy. Removing one is labelled the same way: the step says nothing was created to delete |

The exported Terraform bundle provisions all of it for real on AWS. Switching
targets is one step: delete `providers_override.tf` and supply real credentials.

The compose file enables exactly `SERVICES=s3,sqs`, because those are the only
two the adapter provisions for real.

**LocalStack Community does not persist data across a container restart**
(`PERSISTENCE` is a Pro feature). The named volume is a warm cache, not durable
storage — after `localstack:down && localstack:up`, re-deploy the environment.

### Pointing at a different LocalStack

`ZENITH_LOCALSTACK_ENDPOINT` (default `http://localhost:4566`). Set it in
`.env.local` if you run LocalStack elsewhere or on another port. The app
container gets `http://localstack:4566` automatically over the compose network.

---

## 3. Everything in containers

> `docker-compose.yml` is the **development** topology (LocalStack + one app container). The hosted control topology — one persistent process per `/data` volume, wildcard app domain, backups — is `docs/hosted/RUNBOOK-DEPLOY.md`. The latest GitHub CI run built the image even though the local Docker daemon on the development machine is unavailable.

```bash
cp .env.local .env          # or start from .env.local.example
docker compose --profile app up --build

# No Supabase keys? The container refuses to start unless you opt into the demo:
ZENITH_DEMO_MODE=1 docker compose --profile app up --build
```

Or via npm: `npm run docker:build`, `npm run docker:up`, `npm run docker:down`.

This starts LocalStack **and** Zenith, with the app on
<http://localhost:3400>, wired to LocalStack over the compose network, and its
data directory on a named volume at `/data`. `zenith` sits behind the `app`
profile, which is why a bare `docker compose up` starts only LocalStack.

Four things worth knowing:

- **Fonts are local.** Space Grotesk and JetBrains Mono ship in `public/fonts`
  with their licenses. `next build` does not contact Google Fonts. Installing
  npm dependencies and pulling base images still need network access unless
  those inputs are already cached.

- **`NEXT_PUBLIC_*` values are baked in at build time, and only from `.env`.**
  Next inlines them into the browser bundle when the image is built, so passing
  them at run time does nothing — the image is built without auth, and the
  container then refuses to start (unless run with `ZENITH_DEMO_MODE=1`, the
  auth-off demo). Compose interpolates build
  arguments from your shell or from `.env` **only**; it does not read
  `.env.local` for that. So for a container image with auth on, put
  `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`,
  `NEXT_PUBLIC_SUPABASE_OAUTH_PROVIDERS` and `NEXT_PUBLIC_SITE_URL` in `.env`,
  and rebuild (`npm run docker:build`) after changing any of them. Everything
  else — the `ZENITH_*` variables, `SUPABASE_SERVICE_ROLE_KEY`,
  `ANTHROPIC_API_KEY` — is read at run time from `.env` and `.env.local`, and a
  restart is enough.

- **The container starts with an empty database**, so it opens at
  `/onboarding`. The image contains the server only, not `tsx` or the seed
  scripts, so there is no `npm run seed` inside it. Either build the demo
  workspace through the UI, or seed on the host and bind-mount that directory
  in place of the named volume.

- **One process per data directory.** Never point a second container, or a host
  dev server, at the same `/data` volume: the store keeps the whole database in
  memory and rewrites it on save, so the second writer silently destroys the
  first one's work. Boot refuses to start when it detects this.

`ZENITH_PORT=3500 docker compose --profile app up` moves the host-side port if
3400 is taken.

### Verified vs unverified

`npm run build` with `output: "standalone"` is verified on this machine:
`.next/standalone/server.js` and the traced `node_modules` are produced and the
build exits 0. One caveat, under "A build copies your database" below. The
`Dockerfile` and `docker-compose.yml` are **written against Next's official
standalone example but not yet built here** — Docker Desktop on this machine is
in the stale-socket failure state described under Troubleshooting. Expect to run
`npm run docker:build` once before trusting it; CI's `docker` job builds the
image on every push.

---

## Supabase auth and test accounts

Optional. Without it, Zenith is a single local admin user and every auth surface
says so rather than breaking.

1. Put the project URL and publishable key in `.env.local`:

   ```
   NEXT_PUBLIC_SUPABASE_URL=https://<ref>.supabase.co
   NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=<publishable key>
   SUPABASE_SERVICE_ROLE_KEY=<service role key>     # server-only, for seed:users
   ```

   The legacy `NEXT_PUBLIC_SUPABASE_ANON_KEY` name is accepted too, so
   `supabase start` output can be pasted as-is.

2. Set the project's Site URL and redirect allow-list to `http://localhost:3400`
   (Authentication → URL Configuration).

3. Create the shared test accounts:

   ```bash
   npm run seed:users
   ```

   Idempotent, and it re-syncs passwords so the documented credentials always
   work. Accounts are created pre-confirmed through the admin API, which matters
   because email confirmation is on.

| Email | Password | Role |
| --- | --- | --- |
| `arnav@zenith.test` | `zenith-owner-2026!` | admin |
| `claude@zenith.test` | `zenith-claude-2026!` | editor |
| `sai@zenith.test` | `zenith-sai-2026!` | editor |

Local-only credentials for a local demo. Never point `seed:users` at a project
that has real users.

**OAuth buttons** are configuration, not a guess:
`NEXT_PUBLIC_SUPABASE_OAUTH_PROVIDERS=github,google` renders those buttons, and
only after you enable each provider in the dashboard and register
`<site>/auth/callback` as its redirect URL. Empty (the default) means email and
password only. Restart the dev server after changing it — it is a
`NEXT_PUBLIC_*` value.
See [Google sign-in setup](google-auth.md) for the distinct Google/Supabase
callback URLs, connecting existing accounts, and adding a password to Google-only accounts.

A local Supabase stack via `npm run supabase:start` also works
(`supabase/config.toml` is checked in, API on 54321). It needs Docker.

---

## Running on Vercel with Postgres

Two things change when Zenith runs on a serverless host. The store has to be
Postgres, because an instance's `/tmp` is its own and nothing written there
survives; and the background work has to be driven by requests, because there is
no long-lived process to hold a timer. Both are configuration, and this is all
of it.

### 1. Environment variables on the Vercel project

Set these on **production and preview** (Project → Settings → Environment
Variables). Never paste a value into a shell that is being recorded, and never
into a file that is committed.

| Variable | Value |
| --- | --- |
| `ZENITH_STORE` | `postgres`. Without it the deployment runs on the file store, in a `/tmp` that vanishes |
| `NEXT_PUBLIC_SUPABASE_URL` | the project URL. **Build-time** — changing it needs a redeploy, not a restart |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | the publishable key. **Build-time** |
| `SUPABASE_SERVICE_ROLE_KEY` | server-only; the store reaches PostgREST as the service role, which is the only identity the tables admit |
| `CRON_SECRET` | the bearer the five internal routes demand. Vercel attaches it to its own cron requests automatically once it is set |

`CRON_SECRET` goes in a **third** place as well: a GitHub Actions repository
secret of the same name (Settings → Secrets and variables → Actions), with the
same value, because `.github/workflows/tick.yml` is what actually drives the
ticks. Generate one with `openssl rand -hex 32`.

`ZENITH_SECRET_KEY` is unchanged and still required for secret writes — and is
still the only copy of the key those values were sealed with, so it must be the
same value before and after the migration below.

### 2. Apply the schema, then migrate the data

```bash
# Once, against the project NEXT_PUBLIC_SUPABASE_URL names:
#   apply supabase/migrations/0001_system_of_record.sql
#   (Supabase dashboard → SQL editor, or `supabase db push`)

# Then, from a machine that has the data directory:
ZENITH_DATA=/path/to/.data npm run migrate:postgres

# And to see what landed, per table, without writing anything:
npm run migrate:postgres -- --verify
```

`npm run migrate:postgres` reads `.env.local` for the Supabase keys. It is
idempotent — every insert is an upsert with `ignoreDuplicates` and it never
deletes — so a partial run is finished by running it again. It moves every
registered collection (it iterates the adapter registry, so it needs no edit
when a collection is added) plus the four things that live in the data directory
as files: `events.jsonl` → `deployment_events`, `audit.jsonl` → `audit_events`,
`revisions/<id>.json` → `revision_manifests`, and `secrets.json` → `secrets`.
Secrets are **moved, not decrypted**: the stored
`base64(iv).base64(authTag).base64(ciphertext)` is split into its three columns
and the key is never read.

### 3. What runs in the background, and how often

Three topologies, three answers. Get this wrong and a deployment sits in
`applying` for ever, so it is worth the table:

| Host | Store | What advances deployments, evaluates alerts, drains the outbox |
| --- | --- | --- |
| long-lived (`npm start`, Docker, a VM) | `file` | the engine's **250 ms ticker**, the alert evaluator's 15 s timer, and boot's outbox replay — all in-process, all started by `boot()` |
| long-lived | `postgres` | the **in-process scheduler**: an unref'd 20 s interval that runs the same passes the tick routes run; a pass with nothing to do loads no snapshot. No ticker, no boot catch-up |
| serverless (Vercel) | either | **nothing in-process.** An external schedule must call the tick routes below; `nudge()` covers the gap on the request path |

On `ZENITH_STORE=postgres` the 250 ms ticker is off deliberately: `db()` reads a
snapshot loaded before the caller ran, a timer callback has no caller, and an
unprimed read is a fault rather than a silent answer from somewhere else. So the
work moved into passes that prime a snapshot first — `startCronScheduler()` in
`src/lib/server/cron.ts` on a long-lived host, and the five routes below
anywhere. The scheduler runs the engine, alerts and outbox passes every
tick. Each first asks the database, with one-id queries, whether it has anything
to do, and loads the install-wide snapshot only when it does. It is single-flight (a pass that overruns its period is
never doubled up), and logs a failing pass rather than throwing out of a timer.
Its log line at boot says which scheduler this install has:
`{"msg":"durable catch-up deferred to the scheduler","scheduler":"in-process"}`
— `"external"` there means this process starts no timer and something must call
the routes.

There is no ticker on Vercel, and none on a long-lived Postgres host either.
Five internal routes each run one bounded pass:

| Route | What one call does |
| --- | --- |
| `POST /api/internal/tick/engine` | advances every in-flight deployment for up to ~20 s |
| `POST /api/internal/tick/alerts` | one alert evaluation pass |
| `POST /api/internal/tick/outbox` | drains the alert delivery outbox once |
| `POST /api/internal/tick/jobs` | one pass of the hosted publish-job runner |
| `GET /api/internal/keepalive` | one authenticated read, so a free Supabase project is not paused for inactivity |

**Vercel Cron on the Hobby plan runs at most once per day**, so it cannot tick.
`vercel.json` gives it the one job it can do — the daily keepalive — and
`.github/workflows/tick.yml` curls the four tick routes every five minutes
(GitHub's own floor), on `schedule` plus `workflow_dispatch` for a manual run.
Note that GitHub disables a schedule after 60 days without repository activity:
if ticks stop, look there first.

**Self-hosting on Postgres?** That schedule is pointed at the Vercel origin, so
it is not yours. You do not need a replacement: the in-process scheduler covers
the engine, alerts and outbox passes on a long-lived host, and the hosted
publish-job pass is not in it because it does not need to be — `ensureHosted()`
starts the job runner's own ticker on that host (it reads the hosted authority,
not the product snapshot, so it never lost its timer): 250 ms while anything is
queued, 15 s while the queue is empty. A job the same process admits wakes it. Pointing cron
at your own `/api/internal/tick/*` as well is safe: the passes are the same and
the in-process one is single-flight. Run one process, though — two copies means
two schedulers, and the coordination that would make that correct (leases across
instances) is not built.

### 4. Triggering a tick by hand

Put the secret in an environment variable — never on the command line, where it
is visible to every process on the machine and lands in your shell history:

```bash
read -rs CRON_SECRET && export CRON_SECRET      # paste, press enter; nothing echoes
curl -sS --fail-with-body -X POST \
  -H "Authorization: Bearer $CRON_SECRET" \
  https://tryzenith.cloud/api/internal/tick/engine
```

The reply is JSON counts — `{"pass":"engine","ok":true,"ms":…,"deployments":…,
"ticks":…,"remaining":…,"timedOut":…}` — so a tick always says what it did.
**401** means the bearer did not match; **503** means `CRON_SECRET` is not set on
the deployment at all, which is deliberate: these routes run nothing rather than
running unauthenticated.

---

## Environment variables

Everything is optional. `npm run doctor` tells you which are set and what each
one turns on. Invalid values fail at boot with the variable name, what it
received and what it accepts — never a silent default.

| Variable | Default | Effect |
| --- | --- | --- |
| `ZENITH_DATA` | `./.data` | Data directory: snapshot, revisions, event and audit logs. One process per directory. The container sets `/data` |
| `ZENITH_FAST` | `0` | `1` collapses simulated step durations; a deploy finishes in seconds. Used by tests and smoke |
| `ZENITH_LOCALSTACK_ENDPOINT` | `http://localhost:4566` | LocalStack edge endpoint. The container gets `http://localstack:4566` |
| `ZENITH_LOG_LEVEL` | `info` | `debug` \| `info` \| `warn` \| `error` |
| `ZENITH_LLM_MODEL` | `claude-opus-5-5` | Model for the Navigator's language front-end. Only used when `ANTHROPIC_API_KEY` is set |
| `ZENITH_SECRET_KEY` | *(unset)* | 32 bytes, base64 or hex (`openssl rand -base64 32`). Encrypts the secret store. Unset means every secret write is refused, saying so. **Keep the same key** — values written under an old one cannot be read back, and there is no recovery |
| `ZENITH_SMTP_URL` | *(unset)* | `smtp://user:pass@host:port` (`smtps://` for implicit TLS). Email alert delivery. Webhook and Slack channels need neither this nor the next |
| `ZENITH_ALERT_FROM` | *(unset)* | From address on alert email, e.g. `Zenith <zenith@example.com>`. Required alongside `ZENITH_SMTP_URL` |
| `ZENITH_DEMO_MODE` | *(unset)* | `1` runs the auth-off local demo when no Supabase keys are set: no sign-in, every visitor is an admin, a banner on every page and a boot warning in production. Unset (or `0`) with no keys, the server fails closed: 503 everywhere, and a production server refuses to start. Ignored when Supabase is configured. **Run-time** |
| `NEXT_PUBLIC_SUPABASE_URL` | *(unset)* | Supabase project URL. **Build-time** |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | *(unset)* | Publishable key; `NEXT_PUBLIC_SUPABASE_ANON_KEY` also accepted. **Build-time** |
| `NEXT_PUBLIC_SUPABASE_OAUTH_PROVIDERS` | *(empty)* | Comma-separated: `github`, `google`. Unknown names are dropped with a console warning. **Build-time** |
| `NEXT_PUBLIC_SITE_URL` | `http://localhost:3400` | Absolute origin for OpenGraph and share-card URLs. **Build-time** |
| `SUPABASE_SERVICE_ROLE_KEY` | *(unset)* | Server-only. Used by `npm run seed:users`. Never exposed to the browser |
| `ANTHROPIC_API_KEY` | *(unset)* | Enables Claude language parsing in the Navigator. Without it the deterministic planner handles goals |
| `ZENITH_SEED_FORCE` | *(unset)* | `1` lets `npm run seed` wipe a data directory holding workspaces it did not create |
| `ZENITH_PORT` | `3400` | Read by `docker-compose.yml` only, for the host-side port. Not an application variable |
| `ZENITH_STORE` | `file` | `postgres` puts product A's store in Supabase Postgres. Required on any serverless deployment — see "Running on Vercel with Postgres" above |
| `CRON_SECRET` | *(unset)* | Bearer token for `/api/internal/tick/*` and `/api/internal/keepalive`. Vercel's own name, so Vercel Cron sends it automatically. Unset, those routes answer **503** and run nothing. Set the same value as a GitHub Actions secret, which `.github/workflows/tick.yml` uses |
| `ZENITH_SERVERLESS` | *(unset)* | `1` says "this is a serverless instance" anywhere that is not Vercel (`VERCEL` says it there). Turns off the pid lock and the timers, and turns on the per-request flush and `nudge()` |

**Build-time** means Next inlines the value into the browser bundle during
`next build`. Changing one requires a rebuild (`npm run docker:build`), not a
restart.

### The `ZENITH_AGENT_*` family

These turn on the agent surfaces — the read-only v1 reader, the reviewed-write
v2 control plane, and the browser link flow that mints a credential for a
coding agent. Everything here is off unless you set it, and every refusal names
the variable to set.

| Variable | Default | Effect |
| --- | --- | --- |
| `ZENITH_AGENT_READER` | *(unset)* | `1` enables the read-only `/api/agent/v1/mcp` endpoint. It also needs a credential authority that reports itself ready: the POSIX file below, or the Postgres one when `ZENITH_STORE=postgres`. See [AGENT-READER.md](AGENT-READER.md) |
| `ZENITH_AGENT_CONTROL` | *(unset)* | `1` enables the reviewed-change surface at `/api/agent/v2/*` and the link endpoints. Required on every topology — nothing turns on by upgrading. Without a durable journal (file store on a long-lived host, or `agent` schema v1 on Postgres) it still answers `503 control_disabled` |
| `ZENITH_AGENT_WRITES` | *(unset)* | `1` allows dispatch of an already-approved proposal **on the file store only**. On Postgres, writes follow the scopes on the credential the browser approved, and this variable is not read. Strict `=== "1"`: `true` disables writes |
| `ZENITH_AGENT_ORIGIN` | *(unset)* | The one origin agent requests may arrive on: an exact HTTPS origin (`https://tryzenith.cloud`) or a literal loopback origin (`http://127.0.0.1:3400`). Anything with a path, query, fragment or credentials is refused at boot. Also the origin the verification URL is built from |
| `ZENITH_AGENT_CREDENTIAL_FILE` | *(unset)* | Absolute path to the private version-1 credential file, mode 0600 in a 0700 directory you own. The **file** authority only — do not set it on a serverless host, where it would name a `/tmp` path no other instance can see. Refused on Windows by design |
| `ZENITH_SECRET_KEY` | *(unset)* | Not agent-specific, but the link flow needs it: the issued token is held encrypted between approval and the terminal's poll. Unset, every link answers `503 link_unavailable` rather than storing a token in the clear |
| `ZENITH_AGENT_OAUTH_ISSUER` / `_JWKS` / `_CLIENT_CLAIM` / `_SUBJECT_CLAIM` | *(unset)* | The OAuth resource-server path, unchanged by the link feature and independent of it. Unset, a non-`za_` bearer answers `503 oauth_unavailable` |

On a hosted deployment the two to set are `ZENITH_AGENT_CONTROL=1` and
`ZENITH_AGENT_ORIGIN=https://tryzenith.cloud`, after applying migrations `0006`
and `0007` — the full order is [HOSTED-POSTGRES.md](HOSTED-POSTGRES.md) §9.
`zenith_get_capabilities` reports which journal and which coordination are
actually in force, and it is required to be truthful: a tool that cannot run is
not advertised.

---

## Troubleshooting

### Docker Desktop crashes on Windows with a stale socket

The symptom is Docker Desktop failing to start, or `docker version` hanging
forever, with an error naming `sailor-ingest.sock` — "the file cannot be
accessed by the system". Every `docker compose` command hangs after that.

Fix:

1. Quit Docker Desktop and kill any leftover `Docker Desktop.exe` /
   `com.docker.backend.exe` processes.
2. Rename the stale runtime directory (do not delete it, in case you need it):

   ```powershell
   Rename-Item "$env:LOCALAPPDATA\Docker\run" "run.stale.$(Get-Date -Format yyyyMMddHHmmss)"
   ```

3. Relaunch Docker Desktop. It recreates `run/` cleanly.

`npm run doctor` detects this: a `docker version` that does not answer within
six seconds is reported as a wedged daemon with this fix attached, rather than
hanging the way the CLI does. Nothing except LocalStack and the container run
needs Docker — `npm run dev` is unaffected.

### "Another Zenith process is already using the data directory"

Exactly what it says: something else holds `<ZENITH_DATA>/.zenith.lock`. Zenith
keeps the whole database in memory and rewrites it on save, so a second process
would silently overwrite the first one's writes — hence the refusal instead of a
corrupt database.

- **A dev server is already running.** Stop it, or give this process its own
  directory: `ZENITH_DATA=.data-scratch npm run dev`.
- **The pid named in the error is gone** (a hard kill or a power cut leaves the
  file behind). Boot reclaims a dead holder's lock automatically; if something
  still complains, delete `<ZENITH_DATA>/.zenith.lock`.
- **The error says the two processes ran from different directories.**
  `ZENITH_DATA` is resolved relative to the working directory when it is not
  absolute, so the same relative path from two places is two different
  databases. Use an absolute path.

`npm run doctor` prints the data directory and its current lock holder.

### Port already in use

Zenith uses **3400**. `npm run dev`, `npm start` and the container all bind it.

- Host: `next dev -p 3401` (or change the `dev` script). Note that this repo's
  screenshot tooling parks a production server on **3401**, so pick another port
  if that one is busy.
- Container: `ZENITH_PORT=3500 docker compose --profile app up`.
- **LocalStack on 4566**: `docker ps` shows what holds it. If it is something
  other than LocalStack, point `ZENITH_LOCALSTACK_ENDPOINT` elsewhere — the
  adapter detects a non-LocalStack service on that port and says so specifically
  rather than telling you to start Docker.

### Sign in returns to the login page

Password sign-in happens in the browser, but the Next.js server must also verify
the resulting session with Supabase. The browser can succeed while the server's
outbound network access is blocked. Server logs then show `[auth] Session
verification failed` with `AuthRetryableFetchError` and status `0`; the login page
explains that verification is unavailable.

Check connectivity to the configured Supabase host **from the process running
Next.js**, including its sandbox, firewall and proxy permissions. Restart that
server in a terminal with the required network access, then reload the page. A
still-valid browser session can open the workspace without another password
submission. Stop the existing server first so two processes never share the
data directory. Keep authentication configured; removing its keys does not fix
session verification.

### The dev server is slow to compile

It is, on this machine — first paint of a route can take tens of seconds while
the dev compiler works, and the Navigator and graph screens are the worst of
them. That is `next dev`, not Zenith.

**For a demo, use the production build:**

```bash
npm run build && npm run start:demo   # or `npm start` with Supabase keys configured
```

Roughly three minutes to build, then every route is instant. Do this before any
recorded walkthrough or screenshot run.

`npm start` now prints `"next start" does not work with "output: standalone"
configuration`. **That is a warning, not an error** — Next serves normally after
it (only `output: "export"` actually refuses). It is Next suggesting the leaner
`node .next/standalone/server.js`, which also works. If you run the standalone
server directly, set `ZENITH_DATA` explicitly: it runs with
`.next/standalone/` as its working directory, so the default would resolve to
`.next/standalone/.data` rather than your real one.

### A build copies your database into `.next/standalone/.data` (Windows)

`src/lib/env.ts` defaults `ZENITH_DATA` to `path.join(process.cwd(), ".data")`.
Next's file tracer resolves that to a real directory, so 32 route traces list
the data directory and `next build` copies all of it — `state.json`,
`events.jsonl`, `audit.jsonl` — into `.next/standalone/.data`.

`next.config.ts` sets `outputFileTracingExcludes` to stop this, and it works on
Linux. **On Windows it silently does nothing** in Next 15.3.3:
`collect-build-traces.js` builds the exclude glob with `path.join(dir, exclude)`,
which produces backslashes that picomatch cannot match — the includes branch on
the adjacent line normalises with `.replace(/\\/g, "/")` and the excludes branch
does not. Confirmed across three builds here.

Consequences, all contained:

- **The Docker image is unaffected.** `.dockerignore` excludes `.data`, so the
  builder stage never has a data directory to trace. Docker also builds on
  Linux, where the exclude works anyway.
- `.next/` is gitignored, so nothing is committed.
- The real trap is running `node .next/standalone/server.js` **without**
  `ZENITH_DATA` set: its working directory is `.next/standalone/`, so it reads
  that frozen build-time copy instead of your live database. Always set
  `ZENITH_DATA` explicitly when running the standalone server directly, or use
  `npm start`.
- `rm -rf .next` between builds if the duplicated copy bothers you.

### Older builds fail fetching fonts

The current app serves its fonts from `public/fonts` using `src/app/fonts.css`.
If a build still reports a Google Fonts fetch error, check that it is building
the current checkout. CI treats verification, Next production build and Docker
image assembly failures as blocking workflow failures; font downloads are no
longer part of compilation. Repository rules must separately require these
checks before merging. See `hosted/CHECKPOINT.md` for current local evidence.

### Deployments fail at "Check LocalStack health"

LocalStack is not running, or not where Zenith is looking. `npm run doctor`
reports the endpoint it checked and whether `s3` and `sqs` are available.
`npm run localstack:up` starts it; `npm run localstack:logs` shows why it is
unhealthy if it started but is not answering.

Run the live contract suite with `npm run test:contract` (it passes `--no-file-parallelism`): every contract file talks to the one real project, so they run one at a time.
