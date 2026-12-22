# Express + external PostgreSQL

One small Express service, independently authored for Zenith. It reads one constant from an **existing** PostgreSQL database after checking its identity. No business tables, writes, schema changes, background probes or automatic deployment. This is not an import of a Railway template.

## Run it in your own repository

Copy **only this folder** to a new repository you control. Its build context is `.` and its Dockerfile is `./Dockerfile`; do not import the entire Zenith monorepo as the example. There is no public starter repository or one-click deployment here.

Use Node 22 and a reviewed package cache/mirror. The standalone lock pins Express 5.3.0 and Postgres.js 3.4.7 plus transitive package integrity. The [Express support schedule](https://expressjs.com/en/support/) tracks active release lines; re-review dependencies and the image before production. No install scripts are needed.

```sh
npm ci --offline --ignore-scripts --bin-links=false --no-audit --no-fund
npm test
npm start
```

Offline install requires the **whole** locked package closure already in your approved cache. If it is missing, stop and prepare the cache through your normal review process; do not substitute another framework. Start without a database secret to try `GET /healthz`: the process replies `{"status":"ok"}`; `GET /db/sample` replies 503 without attempting a connection.

| Application setting | What to declare in the Zenith draft |
| --- | --- |
| `NODE_ENV` | Nonsecret value: `production`. |
| `PORT` | Nonsecret value: `8080`. Use `/healthz` for process liveness, not database readiness. |
| `DATABASE_URL` | Declare the **key name only**. Do not enter a production credential in the existing project-shared Variables or Secrets pane. |

The Docker defaults do not populate the Zenith draft. To try the database route locally, use an approved **disposable** test credential for a database you control; the included verification harness creates its own. A hosted release would need secure enrollment for this exact environment and service, plus separate verification that the chosen workload receives the intended secret version. Neither is available through the existing project-shared pane. A declaration does not copy or deliver a value.

The application expects a direct PostgreSQL DNS endpoint on port 5432, an explicit database, and a dedicated nonowner reader. Never put the URL in Git, Docker layers, a build argument, chat or an HTTP request. Use an existing recognized hostname/certificate trust chain or the operator-reviewed private CA in the qualified runtime. The driver verifies the certificate against this exact DNS name and trust store (TLS 1.2+); a plaintext or verification-disabling URL is rejected. No IP, multihost list, alternate port, fallback credentials, connection options, or ambient `PG*` overrides. The only optional URL query is `sslmode=verify-full`. Choose a **direct** provider endpoint by reviewing it, not by guessing from port 5432. Session/transaction poolers and 6543 are outside this example.

## What the routes prove

- `GET /`: lists these two routes. `GET /healthz`: this HTTP process answered. Neither opens a database connection.
- `GET /db/sample`: on explicit request only, performs one fixed, parameterized `SELECT` in a `READ ONLY` transaction as the configured identity. It checks the database and effective/login role, read-only mode, and common privileged role flags. Success returns only `{"database":"matched","sample":1}`. The number is a constant, not a customer record. This does **not** certify all inherited/table grants, the schema, write safety of other applications, or platform release eligibility.
- Missing config, wrong identity, TLS/auth/database failure: 503 with a fixed response. A second overlapping or too-frequent request: 429 with `Retry-After: 2`. Query parameters and non-GET methods cannot select hosts or SQL. No database names, account identities, credentials, or driver messages are returned or logged.
- Use **private/dev access or authenticated ingress** for the diagnostic route. It intentionally has no built-in user login. An exposed caller can trigger a bounded database read, and throttling is per process, not a distributed budget. Give the reader only the rights required; do not use a database owner credential.

## Verification boundary

`npm run test:core` checks validation, redacted results, throttle/cleanup and the lock/Dockerfile without installing Express. `npm test` additionally runs actual Express over loopback; it requires both locked packages. No HTTP stand-in is used. From the **Zenith source repository**, a separate opt-in harness checks the same database sampler with the locked driver against its own disposable PostgreSQL 17:

```sh
node scripts/starters/verify-express-postgres.mjs --pg-bin /absolute/path/to/postgresql/17/bin
```

Run as a non-root user with OpenSSL and free loopback port 5432. It never accepts an existing database URL. Only fixture setup creates a temporary test reader; the app runs no migrations. A local test cannot attest a customer's endpoint.

Static analysis of this small source tree can identify one Dockerfile web service, PostgreSQL, port 8080 and `/healthz`. It is **not** proof of a live GitHub App grant, built image or successful deployment. The base digest is reused from Zenith's existing Node acceptance fixture; it is not a commissioned managed-build base. Independent Linux/amd64 base/layer enrollment, sealed package availability in the isolated builder, an authorized exact DB endpoint/role/TLS/egress policy, an approved target, and a verified hosted run are still required. The runtime image has a non-root numeric user and copies only application files and production modules; a Dockerfile alone cannot certify its resulting OCI layers or filesystem.

**Observed locally on Node 22.22.2:** After review, npm installed all 66 integrity-pinned packages from the official registry with install scripts disabled; the lock stayed unchanged. Eight tests passed, including actual Express requests for process liveness, missing configuration, method and parameter handling. In a separate joined loopback check, the unmodified server entry (`node server.mjs`) served `/db/sample` with 200 for the correct database and reader over verified TLS, and 503 for a wrong password or untrusted CA. `/healthz` remained 200 in all three cases. The disposable PostgreSQL 17 server’s audit contained one fixed read-only SELECT and no workload writes. No external database, Docker build/OCI acceptance, hosted deployment or production HTTPS was tested.
