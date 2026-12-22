# Existing Redis / Valkey: a named-identity check, not a cache service

This runner foundation is **off by default**. There is no user-triggerable network route, generic command, application dependency change, provisioning, release admission or dashboard status promotion. A catalog item or saved request does not authorize a socket. A result only confirms an authenticated protocol response and an exact named ACL identity at one time. It does not identify a server's brand, topology, replicas, keyspace, persistence, backup, workload permissions or uptime. Redis and Valkey are separate operator profiles; a PONG cannot distinguish them.

## Exact envelope

- Single independently qualified standalone server, private RFC1918 IPv4, enrolled port 6379 or 6380, DNS identity pinned to an explicit CA bundle, TLS **1.3**. No default account, URL, DNS lookup, redirects, alternate IP, reconnect, Sentinel, clustered topology, public address or automatic connection pool. This protocol uses an explicitly versioned **static password for a named ACL identity**. It does not support Upstash REST, IAM/rotating short-lived authentication tokens, proxies, a managed service inferred from its DNS suffix, or live customer/production binding.
- A distinct operator-signed, short-lived cache grant binds the exact tenant, owning account, project/environment/service, request/runner/lease generation, source commit/digest, target, configuration, secret versions, operator-observed engine/topology, reviewed driver digest, egress and TLS policy. The independent reader must reject absent or stale qualification. PostgreSQL reviews/credentials cannot be used here.
- The egress broker supplies an **already-connected** TCP descriptor for the one approved attempt. No generic dialer is present in the module. Node forwards at most 64 KiB of inbound ciphertext over a standard Duplex bound to that one descriptor. The measured node-redis client wraps this stream, not the kernel handle; the OS peer/port and verified TLS hostname/CA are checked before receiving a scoped credential. After a fresh entitlement read: exactly named `AUTH`, `PING`, and `ACL WHOAMI`, in that order. No key commands, sampling, writes, discovery, SELECT, HELLO, CLIENT SETINFO/SETNAME, retries or QUIT. The connection is closed and the grant is checked again before a timestamp and opaque observation digest can be reported.
- Separate workload and observer signing identities, limited credentials, OS/process CPU/memory/byte/hard-stop controls, atomic once-only lease consumption, safe recovery on uncertain delivery and persistent evidence validation must still be commissioned. Internal deadlines are an additional safeguard. Authenticating to an ordinary broadly privileged user is **not** enough; the operator must independently qualify a dedicated, narrowly scoped ACL user. No real account/hostname/secret was commissioned or tested here.

## Reproduce with isolated native fixtures

With Node 22 and the application dependencies already installed, the network-free contracts run without any cache package:

```sh
npx --no-install vitest run --maxWorkers=1 --pool=threads tests/beta/external-connections/redis-probe.test.ts
```

For the native check, use an owned non-root disposable Linux fixture. The exact artifacts live in `tests/beta/external-connections/redis-probe-fixture-packages.json`: official Debian trixie Release, package-index checksum, package versions/bytes and SHA-256. Verify Debian's signed InRelease against a trusted archive keyring, then the hash of `main/binary-amd64/Packages.xz`, and each package's hash and size against that index before extracting locally with `dpkg-deb -x`. **Never install or ship these server packages as a product prerequisite.** Existing system libc, libc++/libstdc++, libatomic, OpenSSL, libsystemd and libjemalloc are used by the test binaries. No Docker, account, user-supplied DSN, global install or npm install is necessary.

The optional native test rejects unexpected engine binaries, native library SHA, module resolution outside the fixture, or a changed 374-file client-and-dependencies hash. It uses the public standalone API from Debian's node-redis 4.5.1 package, `@redis/client` 1.4.2. The application has **no runtime import or package-lock change** for this client. The operator must measure and qualify its runner image; giving an arbitrary factory the expected digest does not prove the software was measured.

```sh
export ZENITH_CACHE_NATIVE_TEST_STAGE=/absolute/private/verified-stage
node tests/beta/external-connections/run-native-cache-probe.mjs
```

The native suites start Redis and Valkey **sequentially**, each with a fresh synthetic CA/leaf, named ACL, TLS-only loopback on a random port, no cluster and no persistence. The independent parent launcher uses one forked worker per engine and tears down its own temporary server even on an interrupted run. Their local observer checks command names and server counters; no key reads or raw credentials are retained. They then terminate each owned process and delete the fixture. This exercises the genuine native transport primitive; production still prohibits loopback/dynamic ports. No physical customer/managed private egress, externally issued identity or installed native broker is implied.

## Verified locally (2026-12-22)

Redis 8.0.2 and Valkey 8.1.1 passed **five native cases each** against separate ephemeral TLS servers. The separately authenticated trace reader found only `AUTH → PING → ACL WHOAMI` for each approved identity operation. Command-stat deltas were exactly one each; the trace reader's own `INFO` call was accounted for. A repeated read on the same consumed channel was refused. Both engines rejected a wrong CA/hostname before AUTH, an unexpected kernel peer/port, an incorrect password, an unknown ACL username and a default username. No key was queried. Native login denial verifies a password attempt, not secret-version custody; stale/revoked versions and changed source/owner are tested separately at the signed orchestration boundary. The supervising process removed both servers, temporary certs and ACL files.

The module's conclusion is limited to liveness and authenticated ACL identity at the time of the observation. It does **not** prove an application can read or write data, prove ACL least privilege, detect server family/topology by probing, qualify a restored dataset, or verify durability/failover. No route or worker automatically invokes it; both real custody/egress modes remain uncommissioned.

## Dependency and commissioning gate

The maintained client's distribution metadata, transitive packages and exact checksums are recorded; upstream code is not copied into this repository. See Debian's [node-redis security tracker](https://security-tracker.debian.org/tracker/source-package/node-redis), [Redis security tracker](https://security-tracker.debian.org/tracker/source-package/redis) and [Valkey security tracker](https://security-tracker.debian.org/tracker/source-package/valkey). At the review date, Debian did not list an open issue for the selected node-redis source; the signed stable **server fixture** versions had open advisories and are not recommendations for customer or production deployment. Redis server has separate licensing choices; Valkey is principally BSD-3-Clause. Rereview current server, driver, transitive code/license/patches, byte limits and actual account ownership before any pilot. A later client version must be remeasured and its actual wire behavior retested; conservative refusal is preferable to sending unexpected commands.
