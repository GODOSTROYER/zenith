# Guided AWS private beta: admission and provider boundaries

This **opt-in server profile** limits who can enter Zenith and which new cloud
target they can select. It is not an AWS connection, an invitation sender, a
spending approval, or a release-readiness certificate. Leaving the profile
unset (or setting it to `off`) preserves the existing installation's policy.

### Operator configuration

| Setting | For `ZENITH_BETA_PROFILE=aws-private` |
| --- | --- |
| `ZENITH_HOSTED_MODE=1` | Required. Stored workspace memberships govern access; role claims do not bootstrap an empty workspace. |
| Supabase sign-in | Build with the intended public Supabase URL and publishable/anon key. The canonical admission lookup also needs the matching, **server-only** service role key. Do not set demo mode. |
| `ZENITH_WAITLIST_ADMIN_IDS` | Set at least one operator's immutable Supabase UUID. Workspace admins are not automatically operators. |
| `ZENITH_WAITLIST_GATE_ENABLED` | Set to `1` when copying the environment example. If absent the profile enables it; explicit `0` conflicts and refuses startup. |
| `ZENITH_WAITLIST_EXISTING_USERS_BEFORE` | Not used to grant entrance in this profile. Older accounts also need explicit admission unless they are configured operators. |
| `ZENITH_WAITLIST_ENABLED` | Controls **public requests**, not automatically admitting users. Leave off to use already queued/admitted entries. To collect new requests, separately enable and configure rate limits; only intended requests should be admitted. |

Set the flag on each relevant serving and worker process, restart with the
same configuration, and use an isolated beta workspace/store rather than
experimenting on an existing deployment. See [Waitlist operations](waitlist.md)
for the operator workflow, durable storage, migrations and signup hook.
A verified identity and explicit admission permit a user to enter the
product, **not** to enter an arbitrary workspace. In the ordinary,
non-beta gate, the pre-existing fixed cutoff still works as documented.

### Provider surface

- In this profile the guided setup points to the existing keyless AWS
  connection. AWS still needs the ordinary role, verification and applicable
  deploy-review checks. Creating a connection never provisions a service.
- Sandbox and LocalStack are **local rehearsals**, not alternative hosted clouds.
- Other external providers and the existing Kubernetes-backed Zenith-managed
  substrate remain visible but are not offered for new connections or new
  environment targets. They are not silently remapped to AWS.
- The profile does not delete, migrate, revoke, or hide historical connection
  records. It does not immediately change existing workloads. Administrative
  revocation and canceling staged rotations remain available for historical
  records; new verification, rotation and promotion of non-AWS connections
  are held. Connection policy is not a substitute for a release/worker dispatch gate.
- These behaviors can be checked with entirely local fixtures in
  `tests/beta/guided-policy.test.ts` and `tests/beta/guided-connection-policy.test.ts`.
  They do not constitute evidence of actual identity-provider configuration,
  a usable AWS account, verified public DNS/TLS, spend controls or readiness
  for an external cohort. A real beta rehearsal needs separate authorization.
