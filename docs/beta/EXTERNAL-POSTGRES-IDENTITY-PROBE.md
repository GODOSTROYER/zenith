# Checking the identity of an existing PostgreSQL connection

**Runner foundation, not an enabled integration.** A preview, the Railway catalog and normal execution admission neither schedule this check nor confer access. No database is created. No hosted AWS, Railway, GitHub or customer connection was used to validate this work.

The private runner accepts only a job reference. Through the independently supplied authority reader it requires the existing lease and an operator-signed, time-bounded authorization, compares them with current independent owner, project, environment, service, source commit/digest, destination account/region, configuration, versioned secret and egress/qualification records. A fresh invocation challenge and separate enrolled observer key bind the TLS and identity observations to one job/session. It rechecks before requesting the credential and again after closing the socket before returning a timestamp and opaque evidence digest. Errors, names, database addresses, credentials and private evidence do not enter the result.

Only a **direct PostgreSQL 17+** server explicitly qualified for TLS ALPN `postgresql` over private unicast IPv4 port 5432 is considered. The isolated egress broker must supply the exact kernel-connected peer; this code has no DNS resolver, TCP dialer, URL/DSN input, generic SQL executor, retry, secret store or default accounts. Node validates the pinned CA, DNS server identity and TLS 1.2+ before the exact version of a credential may be requested. Postgres.js uses this already authenticated TLS socket once. Its ancillary type query is disabled, server notices are not logged and inherited PG options are refused. The single fixed statement reads the actual database, effective role, login role and transaction read-only setting. Identity observed means **only** those values matched, not that table permissions, schema, backup/recovery, HA or production availability were verified. A login owning data or with privileged role membership is not a suitable test credential; the independent operator qualification must verify that separately.

**Deliberately held:** public IPv4/IPv6, dynamic discovery/failover, poolers, unknown addresses, an unrecognized CA/role/secret version, and PostgreSQL servers without direct TLS/ALPN. This is not a blanket Supabase connector. Use the [PostgreSQL direct TLS documentation](https://www.postgresql.org/docs/17/protocol-flow.html#PROTOCOL-FLOW-SSL) and [Postgres.js custom socket contract](https://github.com/porsager/postgres#custom-socket).

## What a hosted pilot must still commission

- A separately authenticated, bounded isolated runner. Protected native authority and grant readers must verify ownership, current source, destination custody and signed physical egress/least-privilege qualification. Never derive an authority from a preview receipt or the ranked catalog.
- Atomic one-attempt consumption + durable reconciliation on uncertain delivery. A fresh challenge prevents replayed evidence, **not** a duplicate fresh socket on redelivery. No password, grant, socket or retry for a caller merely claiming a lease.
- A scoped egress broker that independently authorizes IP/port and denies control-plane/metadata routes; verifies target ownership, narrow network mapping and fixed CA. No DNS after qualification. Separate exact-version credential broker and observer signer. No raw credentials, PG options, plaintext fallback or proxy in the controller.
- Independently enforced runner CPU/memory, wall-clock kill and disposal, including stalled secret delivery, TLS authentication and blocked driver execution. Application deadlines/abort provide an additional bound, not OS isolation. No open socket or raw database logs should survive a failed probe.
- A real, separately authorized test for each customer-owned/managed deployment, wrong-target and revoked-secret denial, redaction, network teardown and operator accounting. Subject to those results, attach **only** scoped, signed, expiring diagnostic evidence (never public host/user values). Nothing here marks a deployment ready, provisions a resource, promotes a release or restores a database.

## Reproduce locally

Use the repository's Node 22 toolchain. Run the network-free contract tests with:

```sh
npx --no-install vitest run --maxWorkers=1 --pool=threads tests/beta/external-connections/postgres-probe.test.ts
```

The native suite is opt-in. Use a **non-root** disposable Linux environment with OpenSSL and a verified PostgreSQL 17 native distribution containing `postgres`, `initdb`, `pg_ctl`, `psql` and the matching PostgreSQL shared data. Supply the absolute binary directory only, never a database URL:

```sh
ZENITH_EXTERNAL_PG17_TEST_BIN=/absolute/test-distribution/usr/lib/postgresql/17/bin \
  npx --no-install vitest run --maxWorkers=1 --pool=threads \
  tests/beta/external-connections/postgres-probe.test.ts \
  tests/beta/external-connections/postgres-probe-native.test.ts
```

The test selects a free kernel loopback port on `127.0.0.1`, creates a new private cluster, local CA and leaf certificate for a synthetic DNS SAN, and authenticates a fresh nonowner role. The database's own statement log for that role must contain exactly the identity query. The fixture stops the cluster and deletes its directory including generated keys even on failure. In ordinary runs without the explicit binary directory, the native cases are skipped, never represented as a pass.

The loopback proof tests the exact native PostgreSQL/TLS primitive, **not** an invented hosted peer: the real outer eligibility policy still rejects loopback and dynamic ports. Native success proves a scoped local query and rejection of wrong host/CA/peer/password. It does not prove any customer, cloud account, table privileges, availability over an actual private route, secret vault, persistent broker, or service-readiness/rollout permission.
