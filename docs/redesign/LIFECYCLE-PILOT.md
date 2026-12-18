# Lifecycle review scope

Implemented in local fixtures only. This is not authorization to connect a
provider, configure DNS, exercise a live staging check, or alter production.

| Area | Behavior | Still out of scope |
| --- | --- | --- |
| Lifetime | Persistent unless an admin explicitly schedules review for a Sandbox-class environment on a Sandbox connection. The deadline does not follow the name, clones, or production. On expiry, the UI flags review without changing resources, deploys, or access. | A background worker, notifications, managed staging lifetimes, and any automatic deletion. An actual teardown needs a separate inventory, plan, and approval. |
| Overlays | Environment creation shows shared project service and capacity settings. | Environment-specific service or capacity overrides. |
| Routing | An optional read-only CNAME instruction that appears only on the single configured, still-verified hostname in the matching Zenith-managed staging environment. No new resolver, HTTPS call, or DNS write. | Apex/ALIAS/A, canonical-primary changes, redirects, and actual pilot verification. |
| Manifest | The working draft in Zenith stays authoritative. The browser downloads the same redacted YAML that appears on screen, either the full draft or the selected-node view. | Linked Git files, writeback, and sync. Redacted YAML is for review rather than faithful restore. |

A future authorized routing pilot would need one exact scoped server config
(`ZENITH_STAGING_DOMAIN_CNAME`, JSON: `workspaceId`, `environmentId`,
`hostname`, `zone`, `target`). No pilot value is installed by this change. The
zone must be the operator-confirmed zone, not guessed from hostname labels.
The target must be the independently confirmed disposable staging gateway.
The hostname must be a proper subdomain of that zone with a currently
verified claim. An absent or invalid config yields no routing information.

TXT ownership, the expected CNAME, certificate readiness, and public HTTPS
are separate observations. Showing an expected CNAME is not evidence the
record was published. TLS readiness is not application health.
