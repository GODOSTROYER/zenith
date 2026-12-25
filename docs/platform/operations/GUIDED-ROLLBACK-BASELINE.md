# Guided AWS: release evidence and rollback

Written against branch `claude/beta-evidence`, guide input at `2c16e5c27d117888236ab627e6daa439f2a22c84`. Source documentation only; deployment and recovery acceptance remain separately recorded.

What Zenith records about a release, what it needs before it calls a revision live, and when it goes back to an earlier
one. Everything here is proven with mocked AWS clients and a local TLS server. No live AWS run has been made; the last
section lists what only that can show.

## When a URL is published

An answer over HTTPS does not say which revision gave it, so it never publishes a URL. After a release, each hostname is
tied to the approved image digest:

1. The Route 53 record is an alias of this environment's load balancer, and the zone lists no other address record (such as
   AAAA) for the hostname.
2. The load balancer is active and has one HTTPS listener on 443 with issued certificates.
3. The first listener rule that can match the hostname and path forwards to one target group.
4. The ECS service has one completed deployment, and all its running tasks report the approved digest.
5. The service registers this container in that target group. At least one target is healthy, and every target that is
   not draining is one of those tasks.
6. An independent HTTPS request reaches an address of that load balancer, gets a certificate attached to that listener,
   and gets a success or a redirect that stays on the same hostname. Every address the hostname resolves to, IPv4 or IPv6,
   belongs to that load balancer.

The chain is read before and after the request and must be the same both times. The exact claim, with what it does not
prove, is stored with the evidence (`PROOF_STATEMENT` in `src/lib/release-safety/serving.ts`).

| Result | Step | URL |
| --- | --- | --- |
| Every link holds | passed | published |
| A link says something else is served, or the hostname answers wrongly | failed | none |
| A link could not be read, or changed during the check | unknown | none |
| The provider has no way to establish it | reachability result only | none |

A web service on a DNS record you manage yourself, with TLS off, or with no public route stays unverified. The deployment
says that the app may be running, why Zenith could not confirm it, and which setting would let it. The product shows an
address as a link only when a `url` output exists for exactly that address.

Each check writes one row for every address it covers, so a later check that did not prove an address replaces the link an
earlier one published, and a later proof replaces the note.

A configured known response is extra evidence: a different one withdraws the proof, a matching one never supplies it.

## What is recorded when a release is verified

`readback.effective` on the release run holds the task definition ARN, a digest of its configuration, the container and
ports, environment variable names, each secret reference with the exact version the tasks started with, and the
hostnames. It holds no secret value and no plain environment value. A secret version is recorded only when the secret
has not changed since the oldest running task started; otherwise the record says so and a rollback to it is refused.

## The rollback decision

`decideRollback` (`src/lib/release-safety/rollback-decision.ts`) runs before the infrastructure apply and again before the
first rollout change, and returns either the exact target or one reason that contains no secret. A refusal at the first of
these leaves the environment as it was. It refuses when:

- the environment has a scheduled job, because AWS does not report which image a scheduled job runs;
- the release has no verified readback, no recorded configuration (every release verified before Zenith recorded it), or
  its hostname was never proven;
- a migration that the older code may not understand has run since;
- a secret is missing or scheduled for deletion, or the recorded version is unknown, revoked or retired;
- the image or the task definition is missing, or the configuration no longer matches its record;
- the load balancer now needs a container or port that release does not have, or the hostnames changed;
- any of this could not be read.

A newer secret version is never used in place of the recorded one. The restore registers a copy of the recorded task
definition with every secret pinned to its version, and the rollout does not write current secret values. After the
rollout the running image, configuration and secret versions are read back and compared, and the same hostname is proven
again. Data is never restored.

A recorded secret version that still exists is not a promise that the credential inside is still accepted. If it is not,
the tasks do not become healthy and the rollback fails or ends unknown.

## The previous release card

The release view shows **previous release evidence**. It is a read-only match across the product and platform ledgers,
not a rollback action or a statement about what serves now. For one managed web service it needs:

- the exact successful previous deployment and its successful operation;
- the reviewed plan and its successful apply with the same configuration digest;
- a digest-pinned image with verified readback;
- the recorded running configuration with every secret version;
- a hostname proof made by that same operation after the readback. The newest check decides.

The card then shows where and when that release was confirmed, how many secrets are recorded at their exact version, and
the digests. When something is absent it says which evidence was not recorded (`missing`: `runtime_configuration`,
`secret_versions` or `hostname_proof`). Releases verified before this evidence existed are held. The response has digests,
hostnames and a count of pinned secret versions, and no secret reference. Two successful runs of the same previous
revision are ambiguous and are held.

## What only a live AWS run can show

- Whether ECS reports the index digest or the platform digest for a multi-platform image. A difference is `unknown`.
- That tasks start with the pinned secret version on the Fargate platform in use.
- That the observe role's permissions cover every read, and the deploy role's cover the restore.
- How long DNS, target health and certificate changes take to settle, compared with the retry limits.
- That ACM serials match the certificate a client receives, including just after a renewal.
- Circuit breaker timing, and restoring a deregistered task definition.
