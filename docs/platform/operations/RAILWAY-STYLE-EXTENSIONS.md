# Railway-style extension roadmap: external-first AWS private beta

Date: 2026-12-22. Product work, not authorization to buy, connect to live accounts, deploy, or merge to production.

## Benchmark
Railway advertises [8,000+ templates](https://railway.com/deploy), rather than 8,000 native managed services. [Databases](https://docs.railway.com/databases) documents maintained PostgreSQL, MySQL, Redis and MongoDB recipes, HA variants and optional PostgreSQL pooling. [Storage templates](https://railway.com/deploy/category/storage) lists 729, [queues](https://railway.com/deploy/category/queues) 101. Community recipes and named first-party lifecycle features are separate; available deployment counts and ranking need a dated, transparent snapshot, not a guessed global ranking.

Native building blocks: [sources and services](https://docs.railway.com/services), [Railpack](https://docs.railway.com/builds/railpack), [networking](https://docs.railway.com/networking/private-networking), [volumes and backups](https://docs.railway.com/volumes/backups), [buckets](https://docs.railway.com/storage-buckets), [environments](https://docs.railway.com/environments), [observability](https://docs.railway.com/observability), [staged changes](https://docs.railway.com/deployments/staged-changes). Railway [Supabase community guide](https://railway.com/guides/supabase) is not a first-party managed Supabase product.

## Zenith truth at the original review baseline
The native release admission permits one explicitly reviewed stateless GitHub Dockerfile web service; only external PostgreSQL TLS on 5432 and restricted Supabase Auth HTTPS on 443 are candidate integration profiles, requiring independently qualified exact routes and pinned secrets. No hosted provider qualification. Other catalog drivers, seed examples, and dependency inference are non-authorizing. A saved secret is not a connection test; a test is not a deployment; a deployment is not a data-backup contract. Both customer-owned AWS and Zenith Managed AWS must independently pass the same product acceptance, while account authority and billing remain disjoint. See FINAL-LOCAL-RELEASE-GATE.md.

## 24 proposed capabilities (ordering, not claimed support)
1. Existing PostgreSQL (scope, TLS, least privilege, exact read-only proof).
2. Existing Supabase (separate Postgres and basic Auth products; no generic Supabase platform claims).
3. PostgreSQL connection pooling (exact session vs transaction model/port, ORM compatibility).
4. Generated and reviewed Node/Python Dockerfile/build recipes (detected, pinned and reproducible; no automatic spending).
5. Static site/CDN artifact (immutable and reversible content with domain proof).
6. S3 private bucket (exact identity/endpoint, no general AWS SDK credentials for guest; object lifecycle separate).
7. Private service networking (environment scoped DNS, denied cross-tenant/egress).
8. Real metrics, alerts and runtime logs (source/time/confidence).
9. Dedicated RDS PostgreSQL creation (separate paid order; restore drill before claims).
10. pgvector on a qualified PG major; do not imply that arbitrary extensions work.
11. Existing Redis/Valkey first, then separately qualified managed ElastiCache.
12. Bounded background workers, no public ingress by default.
13. SQS queues + dead-letter queue, restricted actions/bytes/retries, scoped workload identity.
14. Cron jobs (finite, UTC, overlap policy, cleanup and logs).
15. Multiple repo/service workspace deployment (service DAG, per-source and per-service review/health).
16. Backup/PITR/restore-to-copy, explicit credential cutover (never app rollback = data rollback).
17. MySQL: external first; separately qualified RDS.
18. MongoDB Atlas attachment; DocumentDB compatibility isn't MongoDB equivalence.
19. Full self-hosted Supabase: separate multi-service deployment, security, backups incl. storage, auth mail, patch and operator burden.
20. Persistent volumes (durability, backup, restore, region/attach/replica constraints).
21. Public and private container images (immutable digest, source provenance, registry secret and review).
22. PR preview environment (fork authorization, clean secrets, TTL/limits and verified cleanup).
23. Scaling/HA: explicit replicas and coordinated resource limits, target re-review.
24. Curated marketplace: documented popular examples such as n8n, Grafana, Qdrant, ClickHouse; require pinned publisher/config, no arbitrary third-party code import.

## Acceptance and sequence
A. Read-only 100-record directory from dated public-source ranking. Stable source link, name, category, rank and classification; no copied third-party configuration or unverified deployment claims. Search/filter, one primary action, progressive disclosure. Distinguish first-party blueprints from referenced Railway recipes. No generic 'Deploy' until the exact actual capability qualifies.
B. External planning and binding: exact current workspace/project/environment/service/owner/region, app role, config/source generation and immutable secret refs. No plaintext secrets in directory/preview/logs. Explicit existing vs create, no generic proxy. Credential saved, reachable only and verified status separate. Both modes use the same approved product/method/port contract; signers/identities differ. No unqualified provider calls. Review expires on target, source, secret or route change. A detach does not imply provider-side revocation or delete.
C. Real qualification of both AWS modes under separate owner-approved canary scope. Each connector: positive read-only identity/transport test in isolation; wrong account/project/environment, rotation, missing role, revocation, TLS mismatch, DNS redirect/method override, timeout, no mutation and no secret/error exposure. Never create test users, publish messages, write blobs, send email, invoke billable LLMs or execute arbitrary SQL as a generic connection probe. Readiness evidence is time-bounded and provenance-bound. Any paid test needs separately authorized scope.
D. After connecting existing, provision managed services with separate costed, idempotent orders, workload identity, resource generation/scope, monitoring, backup/PITR, restore-to-copy, detach, retention/deletion and teardown. Do not use broad ECS credential or create data plane resources just from detection/import. User-owned and managed accounts have separate credentials/charges; native cross-account authority and provider results must be validated.
E. Offer reusable recipes after their complete dependency graph is qualified; app template rank ≠ release readiness. Keep live approval, actual provider commissioning and default branch deployment authorization separate from code changes.

## Cost and operator decisions
Existing external services remain billed and backed up by their owner. External monitoring/relay, private networking, load balancers, endpoints and logs can still cost Zenith/customer AWS. RDS, Redis, S3, queue and overlapping compute impose distinct ongoing cost and retention; price exact region and limits before provisioning. Per-operation spend and immutable ceilings instead of relying on delayed budget alerts; no automatic data deletion on quota or disconnect. Relevant AWS [database decision guide](https://docs.aws.amazon.com/decision-guides/latest/decisions/databases-on-aws-how-to-choose.html) and [RDS PITR](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/USER_PIT.html); [Supabase self-host responsibility](https://supabase.com/docs/guides/self-hosting). Actual cost estimate follows explicit service/account/region/uptime/retention needs rather than invented prices.
