# External dependency requests: browser boundary

Use **Project Settings → Connections → External dependencies**. Select an existing service and one of PostgreSQL direct, PostgreSQL session pooling, or limited Supabase Auth. **View request options** reads the current record and source-declared key names. **Prepare review request** issues a short-lived proposal. Only **Request operator review → Save review request** writes an order. Nothing new runs in AWS, and no provider or database endpoint is contacted.

**What a status means:** Requested, reviewed by an operator, or withdrawn are durable *request* states, not connectivity or authorization. A missing metadata record can be a legitimate reason to ask for help. Even complete key metadata does not establish a valid secret value, TLS/egress, a reachable database, or a qualified release target. Withdrawal updates this request only; existing bindings and services do not change.

## Separate enrollment; off by default

The exact private beta origin, invite gate, configured auth/native Postgres and existing execution ingress must already be configured. An operator must separately enable `ZENITH_BETA_EXTERNAL_CONNECTION_REQUESTS`: `review` allows signed readback and withdrawal of an eligible existing order; `request` also allows preparation/filing. Enabling deployment intake alone does not open this ledger. Do not enable live infrastructure for a local check.

- **GET** `/api/projects/{projectId}/external-connection-requests`: `environmentId`, `serviceId`, `profile`, and `view` (`keys`, `status`, or `proposal`). A proposal takes the complete finite, sorted source-declared key set as one or two `key` fields. Status may take the original request UUID. No token in a URL.
- **POST** same path, no query, `application/json`. `submit` requires exact environment/service/profile, lowercase UUIDv4, selected key names and unexpired proposal token. `withdraw` requires exact environment/service/profile, request UUID and expected version. No actor, caller role, target, URL, DSN or credential is accepted. There is no approve/connect/test/deploy verb.
- Both reads and writes require the currently signed workspace admin and exact workspace selector. Writes require same-origin session, live identity, and actual MFA step-up. All responses are private/no-store. A separate, time-limited, independently enrolled operator may record a decision under the native control; there is no public operator review endpoint. A workspace admin cannot turn their own order into a grant.
- After a lost write acknowledgment, read the original request ID before trying again. If necessary the UI offers only an explicit retry of the exact prior submission and UUID. An already recorded request never reopens on replay. Re-read after any selection, role, draft, target, or operator state changes.

The server can store one open request per workspace, project, environment, service and profile. The historical status of a different selected key set stays separate from a newly prepared request. Scope denials are deliberately neutral.
