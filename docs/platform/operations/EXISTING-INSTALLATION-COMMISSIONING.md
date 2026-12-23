# Commission an already-running Zenith beta

**GitHub sign-in is not GitHub repository access.** Keep a working login intact. Check the existing deployment before deciding whether an installation change is necessary.

## Host access when direct SSH has no route

If an authorized operator already has an Oracle console or working shell and the zone is active on Cloudflare, a [Cloudflare Tunnel with Access](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/use-cases/ssh/ssh-cloudflared-authentication/) is an alternative transport. Use a **separate SSH hostname**, protect it with an Access policy restricted to the named operator before publishing it, and route only to SSH on the host loopback. Leave the existing website DNS and proxy alone. The operator must still install/authorize the tunnel from a working host session; a hostname or IP alone does not establish access. Keep the tunnel token on the host and authenticate with a dedicated SSH identity; do not share or reuse a private key pasted into chat. Confirm host fingerprint independently before using the connection.

## 1. Establish what is running (no changes)

On the authorized host, identify the process behind the active HTTPS route, its image **digest** / source revision, and the service manager that actually started it. For Compose, check the running project's ownership labels against the intended installation ID. Do not rely on a directory name, a historical inventory or an OAuth success. Do not print container environments or private installation files into tickets.

Use the source checkout matching that installation. Set `INSTALL` to its **existing private primary directory** (not an example input, new directory, or joined worker). Run as the installation owner:

```sh
node scripts/deploy/installation.mjs preflight "$INSTALL"
node scripts/deploy/installation.mjs compose-check "$INSTALL"
```

Preflight compares the generated configuration and the primary recovery keyring. The second command validates the Compose configuration quietly; it does not start containers. If the existing release predates the primary-keyring check, do not treat its green preflight as evidence of that check. For an unmanaged install, unknown provenance, missing/stale keyring, drift, unexpected owner or unreadable source: **hold**. Establish the correct checkout and restore a matching, securely retained installation backup in an isolated rehearsal. Never run `prepare` again to “repair” a live deployment, synthesize a keyring, or overwrite working OAuth credentials. A joined worker intentionally has no primary keyring.

## 2. Verify existing services separately

| Gate | Evidence to collect | Do not count as a pass |
| --- | --- | --- |
| Host and ingress | Correct host identity; valid HTTPS for the intended origin; deployed API/worker digests and the pinned maintenance migrator digest for the actual architecture. Preserve unrelated proxy routes. | A DNS entry or an existing login page. |
| Supabase | Product/Auth migrations and hook are present; the platform migration ledger matches the checked-out release. Runtime and migrator reach the **same project** over verified TLS. Runtime uses the transaction pooler; migrations use a direct/session connection. | An OAuth callback, an empty database, or a platform-only migration. Do not reapply migrations blindly to “check.” |
| Invite-only access | Known invited identity can enter its workspace; an uninvited identity cannot read/create a workspace. Bootstrap operators from the real Auth UUID, never by opening admission. | Being able to sign in. |
| Self-hosted Temporal | API and worker reach the same private TLS endpoint and namespace; worker polls the intended queue, completes a harmless fixture workflow and returns its result. No public engine ports. | A listening port or a worker health response alone. |
| GitHub App | Registered App, read-only Contents and Metadata, selected test repositories only. Confirm one authorized private import is pinned to the intended repo/branch/commit; after removal the next access is denied. | GitHub OAuth login, public import, matching filenames, or a webhook ping. |

Once this install is already serving, `node scripts/deploy/installation.mjs readiness "$INSTALL"` runs bounded HTTP checks at the configured origin. It does not prove migrations, private App access, Temporal execution, invite admission or successful hosting of a user workload.

If the verified primary already has GitHub App support configured, verify the existing scoped mounts and follow the [native installation instructions](GITHUB-APP-SETUP.md#self-hosted-installation-tool). **If no App is configured, stop at that gate:** the installer documents opt-in at first preparation, not an in-place enable command. Preserve the live authority, plan a reviewed configuration migration, rehearse from backup and keep a rollback path. Adding App credentials does not require creating a new sign-in OAuth App.

## 3. Decide on release from evidence

Keep a dated receipt with the release SHA, running digests, non-secret pass/fail evidence and outstanding gates. Never include keys, raw environment dumps, connection strings or auth headers. Keep a recoverable backup of the platform database, private key material and Temporal persistence/namespace configuration; rehearse restore off the live host before an upgrade. Successful control-plane checks are **not** AWS rollout evidence. Test customer-owned and Zenith Managed accounts independently with the approved scope, ceilings, HTTPS/revision check, rollback and teardown gates in the [host preflight](AWS-HOSTING-PREFLIGHT.md).

References: [installation and readiness contract](../INSTALLATION.md) · [operator sequencing and recovery](REVIEW-BRANCH-HANDOFF.md).
