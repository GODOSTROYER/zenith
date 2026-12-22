# Review an external dependency without connecting to it

A recipe can tell someone what to bring. It is not a connector, an account grant, or a reason to start a deployment.

| Requested profile | Attach an existing resource | Ask Zenith to create it |
| --- | --- | --- |
| PostgreSQL direct or session pooler | Can review scoped PostgreSQL records for port 5432. The records **do not distinguish direct from pooled**, establish a handshake, or prove server TLS, credentials, database privileges, or compatibility. | Not offered |
| Supabase Auth | Can review restricted user Auth over HTTPS 443: current user, password sign-in, refresh, logout. Does not cover registration, privileged keys, PostgREST, SQL, Storage, Functions, or Realtime. | Not offered |
| PostgreSQL transaction pooler (6543), Redis/Valkey, MySQL, MongoDB Atlas, S3, queues, external HTTP/OAuth, SMTP, local volumes, other | Recipe only. A matching product name, environment variable, host, or port cannot create a qualified provider path. | Not offered |

## For a signed-in administrator

1. Choose a specific **project, environment, and service**. A review is scoped to the product's current workspace administrator. Others can read a public recipe, but cannot see those scoped records.
2. Choose **attach existing** or **provision new**. A missing proof produces one next step: review the staged application requirements, the target, the versioned bindings, the operator's runtime profile, or the specific network path. No address, DSN, or secret is accepted by this planner.
3. “Binding records reviewed” means the server found matching records. It has **not** tested a connection, created a binding, read a plaintext secret, or authorized deployment. To confirm the records are still unchanged, the backend can run another full read. Confirmation is not saved and grants nothing. After a change, review again.

## Backend integration

`reviewExternalConnectionPlan(db, authenticatedSubject, input)` and `confirmExternalConnectionPlan(db, authenticatedSubject, {...input, expectedReview})` run on a privileged, co-located SQL handle. A future authenticated route must derive `workspaceId` and `actorId` from a verified session and membership, never from an asserted request identity. Supply `projectId`, `environmentId`, `serviceId`, the finite `profile`, and `intent`. Reject unrecognized input rather than silently picking another service. Do not cache these replies across sessions. The frontend should consume the finite status, reason and next step rather than treating `ok` as readiness.

Access denial is intentionally the same for an unknown project, environment, service, missing membership, or wrong role. Invalid input, stale acknowledgment and storage failure have distinct, finite codes. A supported profile also requires a single matching web service, its immutable current GitHub App receipt, the exact selected AWS ownership mode and provider policy, the current stored configuration, matching immutable secret-version metadata, and the qualified egress proof. Zenith Managed requires the saved explicit admin choice. The review fingerprint includes current membership/project/environment identities, native policy, source/configuration/secret-set versions and recovery epoch. It expires at the earliest relevant recorded deadline, never later than the next two-minute boundary. Revocation can invalidate it earlier. An unchanged receipt cannot be submitted to an execution, credential, probe, provisioning, or hosting API.

The local integration fixture uses actual migration/permission/configuration readers with in-memory PostgreSQL-compatible storage and synthetic operator enrollments. DNS, TLS, Supabase, PostgreSQL servers external to the fixture, GitHub and AWS are **not** contacted. Live qualification and provider evidence remain separate.
