# Install Zenith on one Linux host

This runbook installs, checks, upgrades and rolls back a production control plane on one Linux host with Docker, next to
the sites an existing Caddy already serves. Cloud deployments stay off until you turn them on.

Follow the steps in order. The Temporal server that Zenith needs is installed in step 1 and checked in step 5; its backups,
restore, certificate authority and upgrades are in [TEMPORAL-SERVER.md](operations/TEMPORAL-SERVER.md).

Every command was run locally with the real images ([what was proven](#what-was-proven-and-what-was-not)). No live
Supabase project, GitHub App, public DNS name or cloud account was used, and every report says `productionReady: false`.

```mermaid
flowchart LR
  browser[Browser] --> ingress[Operator HTTPS ingress]
  mcp[MCP client with linked credential] --> ingress
  ingress --> api[Zenith API]
  api --> supabase[Supabase Auth + PostgREST product store]
  api --> pooler[Supabase transaction pooler: postgres, verify-full]
  supabase --> database
  pooler --> database[Supabase database: public + hosted + agent + platform]
  api --> temporal[Authenticated durable Temporal]
  worker[Execution workers] --> pooler
  worker --> supabase
  worker --> temporal
  worker --> agents[Customer-owned runner / zenithd agents]
```

This installation is two containers, the API and one execution worker. The API listens only on loopback; the worker publishes
nothing. Supabase and Caddy are outside it. So is Temporal, which normally runs on the same host as a separate Compose project.

## 1. Before you start

| You need | Detail |
|---|---|
| A Linux host | amd64 or arm64, 4 CPUs, 8 GB memory, 20 GB free for images. The Temporal server uses up to 1.3 GB of that memory |
| Docker | Engine 24+, Compose 2.30+, rootful, enabled at boot |
| Node.js | 22.22.2 or later 22.x, to run the installer |
| `root` | Run every command below as root. The installer keeps its files private to the user that runs it |
| A DNS name | It resolves to this host before step 7, so Caddy can get a certificate |
| Supabase | One project with its Auth site URL set to your origin and `<origin>/auth/callback` allowed as a redirect |
| Temporal | The dedicated server below, or an existing namespace elsewhere, reached over TLS. OpenSSL 3 for the dedicated server |
| Three images | API, worker and migration, from one reviewed commit, by digest |

```sh
export ZENITH_DIR=/opt/zenith/installation     # must not exist yet; outside the source checkout
cd /opt/zenith/source                          # a clean checkout of the reviewed commit
npm ci --ignore-scripts
node scripts/deploy/installation.mjs host-check --api-port 36400
```

`host-check` changes nothing. It reports architecture, CPU, memory, disk, Docker, Compose, start on boot, clock
synchronisation, every listening port, and the Caddy it finds. `suitable` means every check passed, `attention` that
something is tight or could not be read, `unsuitable` that something must be fixed. Read `checks.<name>.needs`.

### Prepare Supabase

- A real Supabase project with operator-reviewed committed `supabase/migrations`
  applied in order, existing roles and Auth signup hooks intact, and correct Auth
  redirect/site URLs. Do not use the CI disposable role bootstrap on this project.
  Expose only the intended product API schemas; never expose `platform`, `agent`
  or private authority tables through PostgREST. Confirm service-role isolation.
- `SUPABASE_DB_URL` is the transaction pooler URI on port 6543 with
  `sslmode=verify-full`; the existing driver disables named prepared statements.
  A direct PostgreSQL URI does not replace Supabase Auth/PostgREST.
- Runtime connects as PostgreSQL role `postgres` through the Supabase transaction
  pooler. The installer generates `ZENITH_PLATFORM_DB_URL` exactly equal to
  `SUPABASE_DB_URL`; supplying a different string refuses preparation. The native
  MCP predicate checks opened connection provenance, the actual role and current
  product authority before the permanent start CAS. Separate servers and alternate
  runtime roles are unsupported. Never expose `platform` or `agent` via PostgREST;
  anon/authenticated must have no schema USAGE and every platform table must have RLS.
- `ZENITH_PLATFORM_MIGRATION_URL` targets the same Supabase project and database
  `postgres`, on port 5432 with `sslmode=verify-full`: direct
  `db.<ref>.supabase.co` as `postgres`, or a `*.pooler.supabase.com` session
  endpoint as `postgres.<ref>`. It may use a separately supplied credential but
  cannot select another project, database or role. Disposable preparation derives
  `supabase-db:5432/postgres` as `postgres` from the CLI credentials; only this
  private network's direct connection is non-TLS. Runtime still requires pooler TLS.

Apply every file in `supabase/migrations` in order, as the project's operator. Then download the database certificate
from **Project Settings → Database → SSL Configuration** and save it as a private file. Supabase signs its database
certificates with its own root, and both database URLs must use `sslmode=verify-full`, so set `databaseCaFile` to it.

### Prepare Temporal

Start the dedicated server on this host. It creates its own network, certificates and the namespace `zenith-beta`:

```sh
export ZENITH_TEMPORAL_PRIVATE_DIR=/etc/zenith/temporal   # set it in every shell that runs these scripts
deploy/temporal/temporal.sh init     # once: private directory, database password, certificates
deploy/temporal/temporal.sh up       # schema, server, namespace, search attribute; safe to repeat
```

Copy `/etc/zenith/temporal/ca/ca.key` to encrypted offline storage and delete it from the host. Its checks need the worker, so they
come in step 5.

To use a Temporal server elsewhere instead, its namespace must exist: the installer never creates one. Set either
`ZENITH_TEMPORAL_API_KEY`, or one client certificate for every service with the three `ZENITH_TEMPORAL_TLS_*_FILE` fields. The
installer registers the `ZenithScheduleOwner` search attribute if it is absent. On Temporal Cloud, create it yourself first (type
Keyword); a namespace API key usually cannot.

## 2. Build and publish the images

Build them by hand as below, or with the [image workflow](operations/TEMPORAL-SERVER.md#images), whose `images.json` is the
`images` part of the private input. Run `docker login` on this host first when the registry is private.

The four `NEXT_PUBLIC_*` values are compiled into the API image. They must equal the private input exactly. `start` and
`upgrade` refuse an API image built for another origin, project or key. Never pass a secret as a build argument.

```sh
R=registry.example.com/zenith; T=$(git rev-parse --short HEAD)
docker build -t $R/api:$T \
  --build-arg NEXT_PUBLIC_SITE_URL=https://zenith.example.com \
  --build-arg NEXT_PUBLIC_SUPABASE_URL=https://<ref>.supabase.co \
  --build-arg NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=<publishable key> \
  --build-arg NEXT_PUBLIC_SUPABASE_OAUTH_PROVIDERS=google,github .
docker build -t $R/worker:$T -f docker/worker.Dockerfile --target production .
docker build -t $R/migration:$T -f deploy/self-hosted/migrations.Dockerfile .
for i in api worker migration; do docker push $R/$i:$T; docker buildx imagetools inspect $R/$i:$T --format '{{.Manifest.Digest}}'; done
```

Write each reference as `$R/<name>@sha256:<digest>`. A digest identifies an image; it does not prove what it was built from.

## 3. Write the private input

```sh
install -d -m 0700 /opt/zenith/private
install -m 0600 deploy/self-hosted/production.input.example.json /opt/zenith/private/input.json
```

Replace every placeholder, and delete the optional fields you do not use. Every file the input names must be outside the
checkout, owned by root, mode `0600`, and not a symlink. `temporalClientDirectory` keeps the owners its server gave it.

| Field | Meaning |
|---|---|
| `githubApp` | All five values or none. The API gets the App key, client secret and webhook secret; the worker gets only the App ID and key. See [GitHub App setup](operations/GITHUB-APP-SETUP.md) |
| `temporalNetwork`, `temporalClientDirectory` | For the dedicated server: `zenith-temporal-clients` and `/etc/zenith/temporal/clients`. The API and the worker each mount only their own certificate directory, read-only |
| `ZENITH_TEMPORAL_*` | For the dedicated server: `ADDRESS` is `temporal:7233`, `NAMESPACE` is `zenith-beta`, `TLS` is `true`, `TLS_SERVER_NAME` is `temporal`. Remove `API_KEY` and the three `TLS_*_FILE` fields. Exactly one of client directory, certificate files or API key is accepted |
| `ZENITH_CLOUD_DISPATCH` | `off` by default: nobody can start a cloud write. Only `on` allows it, and only when you decide to |
| `ZENITH_AGENT_CONTROL` | `0` by default: agent and MCP access is off. `1` turns it on |
| `ZENITH_WORKER_RECONCILE_SCHEDULE_MODE` | `provision` by default: the worker creates its durable schedules. `observe` only checks them, and the worker stays not ready until something else creates them |
| `ZENITH_WAITLIST_ADMIN_IDS` | Supabase user UUIDs of the operators, lowercase, comma-separated |

The installer reads these files once and keeps its own copies, so you can remove the originals after step 4. The exception is
`temporalClientDirectory`, which stays in use where it is.

## 4. Prepare

```sh
node scripts/deploy/installation.mjs prepare "$ZENITH_DIR" /opt/zenith/private/input.json
node scripts/deploy/installation.mjs preflight "$ZENITH_DIR"       # the plan again; no secrets in it
node scripts/deploy/installation.mjs stage-linux-binds "$ZENITH_DIR"
node scripts/deploy/installation.mjs compose-check "$ZENITH_DIR"
```

`prepare` generates the encryption and signing keys and starts nothing. `stage-linux-binds` gives the API (uid 1001) and the
worker (uid 10001) their own `0400` copies of the credential files; `start` and `upgrade` repeat it.

**Back up `$ZENITH_DIR` now, encrypted and off this host.** Without its keys, stored secrets cannot be decrypted. The
directory contains secrets: never print or upload it, and never run plain `docker compose config`.

## 5. Start

```sh
node scripts/deploy/installation.mjs start "$ZENITH_DIR"
```

It checks the images, confirms the Temporal namespace and attribute, applies pending platform migrations, then starts the
worker, then the API, waiting for each to be healthy. The first start took about two minutes in the local proof. It is safe to repeat.

`result: "started"` means the API and worker are ready, the schema is current, and each container runs the configured
digest. `images.<service>.running` comes from the container itself, not from the configuration.

With the dedicated server, now run its five checks with the worker image from your input. All five must pass:

```sh
deploy/temporal/temporal.sh check "$R/worker@sha256:<digest>"
```

## 6. Add the site to your existing Caddy

```sh
node scripts/deploy/installation.mjs caddy snippet "$ZENITH_DIR"   # shows the site; changes nothing
node scripts/deploy/installation.mjs caddy apply "$ZENITH_DIR"     # --config <path> if not /etc/caddy/Caddyfile
```

`apply` writes only its own marked block. In order, it: validates your current file; confirms Caddy is running exactly that
file, so nobody's unfinished edit goes live; validates the complete new file; confirms every other route is unchanged;
backs the old file up to `$ZENITH_DIR/proxy`; writes; and reloads. If Caddy refuses the reload, the old file goes back.

| Situation | Command |
|---|---|
| Undo, when nobody edited the file since | `caddy restore "$ZENITH_DIR"` returns the exact earlier file |
| Undo, after other edits | `caddy remove "$ZENITH_DIR"` deletes only the Zenith block |
| Caddy in a container on the host network | add `--container <name> --config <the file's host path>` |
| Caddy in a container on another network | also add `--upstream <address:port>` that reaches the API from there |
| Reload by hand | `caddy validate --config <path> && caddy reload --config <path>` |

Use the same `--config`, `--container` and `--container-config` options for `restore` and `remove`. A container on a Docker
network can use `--upstream <project name>-api-1:3400` after `docker network connect <project name>_installation <caddy container>`;
the project name is in `plan.json`. Repeat that connection whenever the Caddy container is recreated.

Any Caddy reload can reset a rare open connection on any site; browsers retry it.

## 7. Check

```sh
node scripts/deploy/installation.mjs readiness "$ZENITH_DIR"; echo "exit $?"
```

Exit 0 and `ready: true` mean all of these passed:

- on the host: `api-readyz`, `worker-readyz`, `platform-schema`, `running-images`;
- through the public origin: `origin-readyz`, `api-configured`, `browser-login-http`, `login-redirect` and `auth-callback`
  (both must stay on the configured origin), and the MCP boundary, or `not-enabled` when agent access is off.

Then do what no command can: sign in with a real operator account, open **Platform → Repositories**, and confirm that the
GitHub App's **Advanced → Recent deliveries** page shows a successful ping. Reboot the host once and run `readiness` again.

## 8. Upgrade

1. Take a database backup in Supabase and copy its name or time.
2. Check out the new commit and run `npm ci --ignore-scripts`.
3. Read new files in `supabase/migrations`. Confirm they only add, then apply them.
4. Build and publish the new images (step 2).
5. Write `/opt/zenith/private/upgrade.json`, mode `0600`:

```json
{
  "images": { "api": "...@sha256:...", "worker": "...@sha256:...", "migration": "...@sha256:..." },
  "databaseBackupReference": "supabase daily backup 2026-01-31T02:00Z",
  "supabaseMigrationsApplied": "<newest file name in supabase/migrations; needed only when it changed>"
}
```

```sh
node scripts/deploy/installation.mjs upgrade "$ZENITH_DIR" /opt/zenith/private/upgrade.json
```

The keys, volumes, project name and data stay the same. The installer builds and checks the complete new release first and
saves the current one. It then migrates, replaces the worker and the API, and checks both. Running work can take up to 11
minutes to finish before the worker is replaced. The API is briefly unavailable while its container is replaced.

| Result | Meaning |
|---|---|
| `upgraded` | The new digests run and every check passed |
| a refusal such as `installation:image-unavailable` | Nothing changed |
| `installation:upgrade-failed-returned` | The new release failed and the previous one runs again. `failure` and `stage` say why |
| `installation:upgrade-return-failed` | The return also failed. Fix the cause, then run `rollback` |
| `installation:operation-interrupted` | An earlier run was killed. Run `rollback` to restore what was running |

The same file can change settings: `environment` (a value of `null` removes one), `githubApp`, `temporalNetwork`,
`temporalClientDirectory` and `databaseCaFile`. It cannot change the Supabase project or the Temporal namespace; that is a new installation.

The backup reference is recorded, not checked. The installer never reverts the database.

### When a migration cannot be undone

`installation:irreversible-migration` lists the versions. After them the previous release cannot run, so there is no
automatic return and no rollback, only a restore from your backup. To accept, stop any joined workers and add
`"acceptIrreversibleMigrations": [<exactly those versions>]`. `installation:platform-migration-preflight` means the migrator
itself refused, for example because the release does not register the migration as reviewed. Do not work around it.

## 9. Roll back

```sh
node scripts/deploy/installation.mjs rollback "$ZENITH_DIR"
```

This runs the previous release's images and settings on the current database and the current keys. Data written since the
upgrade stays. One previous release is kept, so a second `rollback` returns to the newer one.

## 10. Operate

- **Rotate keys**: `rotate "$ZENITH_DIR"`, then `start "$ZENITH_DIR"`, then `readiness`. Old keys stay for reading existing
  data. Back the directory up again.
- **Renew Temporal certificates** (yearly): [Certificates](operations/TEMPORAL-SERVER.md#certificates).
- **Back up the Temporal server** (daily): [Backup](operations/TEMPORAL-SERVER.md#backup). Its data is not in your Supabase backup.
- **Turn cloud changes on or off**: an upgrade file with `{"environment": {"ZENITH_CLOUD_DISPATCH": "off"}, "databaseBackupReference": "..."}`.
- **Extra worker on this host**: `prepare --join "$ZENITH_DIR/keyring.json" <new directory>`, then
  `stage-linux-binds <new directory>`, then Compose `up` as below for that directory. After an upgrade, rollback or key
  rotation, remove it with Compose `rm --stop --force` for its directory, delete that directory, and join again.
- **Stop, logs, start**: use the exact project through this helper.

```sh
zenith_compose() { node -e 'const r=require("node:child_process").spawnSync("docker",[...JSON.parse(process.argv[1]),...process.argv.slice(2)],{stdio:"inherit"});process.exit(r.status??1)' "$(node scripts/deploy/installation.mjs compose-args "$1")" "${@:2}"; }
zenith_compose "$ZENITH_DIR" ps
zenith_compose "$ZENITH_DIR" logs --tail 100 api execution-worker
zenith_compose "$ZENITH_DIR" stop
zenith_compose <joined worker directory> up --detach
zenith_compose <joined worker directory> ps        # repeat until healthy
```

A starting worker can exit once while Temporal registers it. Docker restarts it, and it is healthy within about a minute.

Never add `--volumes` to `down` on a production installation, and never run a global Docker prune on this host.
`$ZENITH_DIR/receipts` holds one record per start, upgrade and rollback, without secrets.

## What was proven, and what was not

`scripts/deploy/proof/installation-proof.mjs` repeats the local proof. It uses the real API, worker and migration images,
PostgreSQL 16 behind a TLS transaction pooler, PostgREST, the dedicated Temporal server from `deploy/temporal`, and Caddy. It covers steps 4 to
10, the cloud-changes switch in both containers, an upgrade whose API never becomes healthy, a killed upgrade, and a refused irreversible migration. It also runs the
product's own GitHub credential readers on the mounted files as uid 1001 and uid 10001.

A real host differs in these ways:

| Local proof | Real host |
|---|---|
| Private CA and private DNS names for Supabase | Supabase's own root for the database, public certificates elsewhere |
| No Supabase Auth, so nobody signed in or started a deployment from the browser | Sign-in, invitations and OAuth redirects need a person to test them |
| pgbouncer | Supabase's pooler |
| The dedicated Temporal server with no other load | The same server under real load, with backups you schedule; Temporal Cloud was not tried |
| Mock GitHub; a locally signed webhook | A registered App and GitHub's own deliveries |
| Caddy's internal certificates | Public certificates: DNS and ports 80 and 443 must work |
| Later releases were the same application with new digests and test migrations | Real code changes between releases |
| The API and worker had no running jobs | Replacing the worker waits for running work |
| amd64, no reboot, clock sync not readable | Check arm64 images, a reboot and `time-sync` yourself |

# Reference

## Compose and topology

`deploy/self-hosted/compose.yml` runs the API and execution worker; its `maintenance` profile holds the platform migrator and
the Temporal provisioner. API and worker scratch volumes are separate; product, hosted, agent and platform records share
one Supabase database. All services, networks and volumes carry the installation's label and project prefix. The limits are
2 CPUs / 2 GiB for the API and 2 CPUs / 3 GiB for the worker, plus 1 CPU / 1 GiB while the migrator runs; they are not
measured sizing. The helper removes shell overrides of its Compose settings. It refuses a directory whose generated files
were edited; change settings through `upgrade`.

Joined workers have their own scratch volume and the same keys. Do not use Compose `--scale` or an unrelated keyring.
Container environments are visible to Docker administrators, so protect host access.

The supported configuration format is schemaVersion 2. Version 1 directories refuse with
`schema-v1-reprepare-required-no-data-copy`; this helper does not copy or migrate their data.

## Disposable engine fixture

For a disposable engine fixture, add `compose.disposable.yml`. It supplies only
Temporal CLI 1.9.1's development server with a project-owned volume. All database
schemas and real Auth/PostgREST use one isolated Supabase project. The default
local harness starts this project through the Supabase CLI, adds private-CA HTTPS
and pooler TLS, and builds native images into an owned localhost registry. Its
lean profile runs one API and one worker; the default runs two of each. See
[PKG-04's exact commands](../build/production/verify/PKG-04.md). Temporal's
SQLite development server does not establish production HA or recovery. The root
`docker-compose.yml` remains a separate LocalStack development fixture.

- Disposable Temporal is one Temporal Server 1.32.0 on SQLite
  (`deploy/self-hosted/temporal-disposable.yaml`) that accepts only mutual TLS.
  Preparation issues a private CA, a `temporal` server leaf and one client leaf into
  `temporal-tls/`, then deletes the CA key. The API, worker and the one-shot
  `temporal-setup` service (which registers `zenith-disposable`) mount only the client
  files, read-only; a joined worker receives copies of those three. The files are
  0600 for the preparing user: Docker Desktop shares them with container users, a
  native Linux engine needs them owned by the container uids.

For `mode: "disposable"`, use the exact loopback origin `http://127.0.0.1:36400`, `https://supabase.localhost:54321`, the
local verified-TLS transaction pooler, and image digests. Omit platform URLs and Temporal fields. `start`, `upgrade`,
`rollback` and `caddy` accept only production installations. On native Linux, run `stage-linux-binds` before Compose.

## Customer agents

Install customer agents in the customer's trust boundary using the committed
[`zenithd` recipe](../../deploy/zenithd/INSTALL.md) or
[`runner Helm chart values`](../../deploy/helm/zenith-runner/values.yaml). Build and pin the
appropriate customer agent image, create a short-lived registration token through
real authorized browser consent, and use a private token file/Secret. Never ship a
default registration token or fabricate an agent identity. Retain its durable
identity volume; enable only explicitly authorized capabilities/targets. Cloud
purchases, customer registration, provider actions and live TLS fixtures require
their existing external authorization.

Release acceptance still requires clean image builds (including both required
architectures), real Supabase schema/auth and pooler TLS, one shared database authority,
authenticated Temporal polling, worker readiness, browser sign-in, linked MCP
authorization/revocation, concurrent API/workers, a real customer agent execution,
and backup/restore and interrupted-execution recovery. `plan.json` and readiness
receipts keep `productionReady: false` until that independently observed program
has been completed; they never mark unobserved acceptance passed.

## Original-plan custody
Preparation generates an independent `ZENITH_PLAN_ARTIFACT_KEY` in private
configuration and supplies it only to `worker.env`, separately from vault/Temporal
keys. Cooperating workers must share that artifact keyring. Back it up independently
of PostgreSQL; without matching keys, retained originals cannot be authenticated.

Drain existing local-plan workers, apply canonical platform migration 7, and install
the checksum-verified worker image before polling. Startup requires PostgreSQL,
current schema, usable dedicated artifact keys and matching packaged executable
identity. Pending approvals with no authenticated original need new review; neither
legacy files nor newly generated plans can substitute for the reviewed original.

Worker scratch directories remain private and independent. Original ciphertext is
retained in PostgreSQL, so loss of the producing worker directory is recoverable when
source/backend/lock/executable and key context still match. A destroy source review
associates the original with its exact immutable destination before any human decision.
Destination execution requires its own claim, browser human approval and successful
source completion. Dispatch is durable and single-use; a lost reply requires inspection
because provider effects may already have occurred. Fences cannot undo accepted calls.

Maintenance performs logical expiry only, retaining ciphertext and all historical local
files. No backup pruning, physical artifact purge, key retirement, immutable re-encryption
or cross-platform portability policy is introduced. Previous artifact keys are private
`ZENITH_PLAN_ARTIFACT_PREVIOUS_KEYS` JSON values and are decrypt-only; test restore with
the matching keyring and backend context before relying on recovery.
