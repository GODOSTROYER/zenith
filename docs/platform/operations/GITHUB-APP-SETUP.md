# GitHub App setup

Written against branch `fix/github-connect`, at `170211c` (2026-12-09). The steps match the code on that branch.
Every check here ran against mocked GitHub. No live GitHub App registration, installation or webhook delivery was
verified.

Zenith reads private GitHub repositories through a **GitHub App** that you register. This is separate from GitHub
sign-in. Signing in with GitHub (a Supabase OAuth provider) grants no repository access. Without the App, Zenith still
boots and can inspect public repositories. **Platform → Repositories** then shows "GitHub App not configured", and the
connect buttons stay disabled.

This page covers registration and configuration. Connecting, attaching, analysis and rollout are in
[GITHUB-ANALYSIS.md](GITHUB-ANALYSIS.md). Repository grants and migrations are in
[BUILDS.md](BUILDS.md#github-app-registration-and-repository-grants). Webhook custody and revocation semantics are in
[GITHUB-WEBHOOKS.md](GITHUB-WEBHOOKS.md). The variable reference is in [DEPLOYING.md](DEPLOYING.md).

Below, `<origin>` is Zenith's exact public origin, for example `https://zenith.example.com`: scheme and host (and a
port only if it is not the default), with **no path and no trailing slash**.

## 1. Create the GitHub App

1. On GitHub, open **Settings → Developer settings → GitHub Apps → New GitHub App**. To register the App for an
   organization, start from the organization's settings instead.
2. **GitHub App name**: any unique name, for example `Zenith (zenith.example.com)`. Users see it when they install the
   App.
3. **Homepage URL**: `<origin>`.
4. **Identifying and authorizing users**:
   - **Callback URL**: `<origin>/api/platform/v1/github/callback`, for example
     `https://zenith.example.com/api/platform/v1/github/callback`.
   - **Expire user authorization tokens**: **on**.
   - **Request user authorization (OAuth) during installation**: **off**. Zenith runs its own OAuth step, with PKCE,
     after installation. With this box on, GitHub skips the Setup URL and the flow breaks.
   - **Enable Device Flow**: off.
5. **Post installation**:
   - **Setup URL**: the same callback URL as above.
   - **Redirect on update**: **on**, so that changing the selected repositories also returns to Zenith.
6. **Webhook**:
   - **Active**: on.
   - **Webhook URL**: `<origin>/api/platform/v1/github/webhook`.
   - **Webhook secret**: generate it in step 3 below and paste the same value here. You can save the App first and
     add the secret afterwards under **General → Webhook secret**.
   - **SSL verification**: enabled.
7. **Permissions → Repository permissions**: set **Contents** to **Read-only**. GitHub adds **Metadata: Read-only**
   automatically. Leave every other repository, organization and account permission at **No access**. Zenith checks
   that each installation token grants only `contents: read` and refuses anything broader.
8. **Subscribe to events**: leave every checkbox **unchecked**. GitHub sends `installation` and
   `installation_repositories` events to every App with an active webhook, without a checkbox. These are the events
   Zenith handles (`src/lib/sources/github/webhook.ts`):
   - `installation` with action `deleted` or `suspend`: revokes every binding of that installation.
   - `installation_repositories` with action `removed`: revokes the bindings of the removed repositories.
   - `installation` `created`, `unsuspend` and `new_permissions_accepted`, `installation_repositories` `added`, and
     `ping`: acknowledged (204). They never grant or restore access. Reconnecting is always an explicit admin action.
   - Any other event, for example `push` after you tick its box, is refused with 400 and appears as a failed delivery.
9. **Where can this GitHub App be installed?** Choose **Only on this account** if only your own account or
   organization will connect repositories. Choose **Any account** if users connect repositories owned by other
   accounts or organizations.
10. Select **Create GitHub App**.

## 2. Collect the App's credentials

On the App's **General** page:

1. Note the **App ID** (a number) and the **Client ID** (`Iv1.…` or `Iv23…`). Neither is secret.
2. Under **Client secrets**, select **Generate a new client secret**. Copy it now; GitHub shows it only once.
3. Under **Private keys**, select **Generate a private key**. GitHub downloads a `.pem` file (RSA, 2048-bit). Zenith
   refuses non-RSA keys and keys under 2048 bits.

## 3. Place the secret files

Zenith never takes a secret as an environment value. Each secret is a file, and the environment holds its absolute
path. The server reads the file on demand and refuses it unless all of these hold:

- it is a regular file: no symlink, and exactly one hard link;
- it is owned by the user the Zenith process runs as;
- its mode is `0600` or `0400`, with no group or other bits;
- the webhook secret also sits in a directory owned by that user with mode exactly `0700`. Every ancestor directory
  is owned by root or that user and is not group- or other-writable (a root-owned sticky directory is allowed);
- the webhook secret is 32 to 4096 printable ASCII bytes. A single trailing newline is tolerated, but write the file
  without one, as below.

On a host where the service user is `zenith`, run:

```sh
sudo install -d -o zenith -g zenith -m 0700 /etc/zenith/github

# App private key (the downloaded .pem)
sudo install -o zenith -g zenith -m 0600 ./your-app.2026-12-09.private-key.pem /etc/zenith/github/app-key.pem
shred -u ./your-app.2026-12-09.private-key.pem

# OAuth client secret: read without echo, so it stays out of shell history
read -rs CLIENT_SECRET && printf '%s' "$CLIENT_SECRET" \
  | sudo -u zenith sh -c 'umask 077 && cat > /etc/zenith/github/client-secret'; unset CLIENT_SECRET

# Webhook secret: 64 hex characters, no newline
sudo -u zenith sh -c "umask 077 && openssl rand -hex 32 | tr -d '\n' > /etc/zenith/github/webhook-secret"
sudo cat /etc/zenith/github/webhook-secret   # paste this into the App's Webhook secret field, then clear your screen

sudo ls -la /etc/zenith/github   # drwx------ zenith; each file -rw------- zenith
```

The execution worker needs only the private key, owned by the worker's user. On a separate worker host, repeat the
`app-key.pem` step there.

### Containers

The API image runs as uid `1001`. With `docker compose --profile app up`, put the three files in a host directory
owned by uid `1001`, with the directory at mode `0700` and the files at `0600`. Then uncomment the
`/run/zenith-github` volume line in `docker-compose.yml`. The comment there lists the matching `*_FILE` values.

### Kubernetes

A Kubernetes Secret volume cannot be used directly. It projects root-owned files through symlinks, and the server
refuses both. Mount the Secret at a staging path, then have an init container copy it into a memory-backed
`emptyDir` with the ownership the server requires. For `deploy/k8s/zenith-api.yaml` (uid `1001`):

```yaml
# kubectl create secret generic zenith-github-app --from-file=app-key.pem --from-file=client-secret --from-file=webhook-secret
spec:
  template:
    spec:
      initContainers:
        - name: github-app-files
          image: <the same image digest as the api container>
          command: [sh, -euc]
          args:
            - >-
              chmod 0755 /run/zenith-github &&
              install -d -m 0700 /run/zenith-github/app /run/zenith-github/webhook &&
              install -o 1001 -g 1001 -m 0600 /staging/app-key.pem /run/zenith-github/app/app-key.pem &&
              install -o 1001 -g 1001 -m 0600 /staging/client-secret /run/zenith-github/app/client-secret &&
              install -o 1001 -g 1001 -m 0600 /staging/webhook-secret /run/zenith-github/webhook/webhook-secret &&
              chown 1001:1001 /run/zenith-github/app /run/zenith-github/webhook
          securityContext: {runAsUser: 0, runAsNonRoot: false, readOnlyRootFilesystem: true, allowPrivilegeEscalation: false, capabilities: {drop: [ALL], add: [CHOWN]}}
          volumeMounts: [{name: github-staging, mountPath: /staging, readOnly: true}, {name: github-private, mountPath: /run/zenith-github}]
      containers:
        - name: api
          volumeMounts: [{name: github-private, mountPath: /run/zenith-github, readOnly: true}]
      volumes:
        - {name: github-staging, secret: {secretName: zenith-github-app, defaultMode: 0400}}
        - {name: github-private, emptyDir: {medium: Memory, sizeLimit: 1Mi}}
```

The init container is root with only `CHOWN`. It writes the files while the directories are still root-owned, then
hands the directories to uid `1001`. For the execution worker, copy only `app-key.pem` and use uid `10001`. Keep the
init container's image on the same digest as the main container whenever you roll an image (`kubectl set image`
changes only the containers you name). This snippet is not part of the checked-in manifests:
`scripts/deploy/pin-digests.mjs` expects exactly one image per release manifest. It was not run against a cluster.

### Self-hosted installation tool

For a **production installation on a native, rootful Linux Docker host**, add the following optional
top-level object to the private input JSON **before** running `prepare`. The two IDs are public;
replace these examples with the IDs of your GitHub App (not the Supabase OAuth App):

```json
"githubApp": { "appId": "12345", "clientId": "Iv1.0123456789abcdef" }
```

Omitting the object keeps the installation public-repos-only. Do not put secret values, source paths, or
`ZENITH_GITHUB_APP_*` environment overrides in JSON. `prepare` makes an empty, installer-owned 0700
`<private-installation>/github-app-files/` directory. **Do not run `prepare` over an existing installation**;
re-preparing generates new platform keys. For an existing installation, preserve its private configuration and
keyring and plan a separately reviewed configuration migration.

Place these *regular files* in that directory on the actual Docker host. Provision them from a secure source
(e.g. `sudo install -o 1001 -g 1001 -m 0400 /secure/source /private/install/github-app-files/api-app.pem`).
Keep the directory owned by the installer, mode 0700. Files must be mode 0400 or 0600; no links. Use independent
copies of the *same* GitHub App private key, not hard links or a second unrelated key.

| Host filename | Numeric owner | Where it is used |
|---|---:|---|
| `api-app.pem` | 1001 | API: same App RSA key as worker |
| `api-client-secret` | 1001 | API: OAuth exchange only |
| `api-webhook-secret` | 1001 | API: webhook verification only |
| `worker-app.pem` | 10001 | Worker: read scoped repository content |

An additional worker prepared via `prepare --join` has its own directory and needs only `worker-app.pem`.
The generated API env includes the exact public origin. The generated `github-app.compose.json` mounts only
the required **individual files** read-only beneath a service-owned 0700 tmpfs; no secret directory, credential
bytes or web-only secrets go to workers, and nothing goes to the migrator. Run `preflight` and then
`compose-check` against the private installation directory, and include the generated overlay in the
approved start command, as returned by `composeArgs()`. With this option, it pins the local
`unix:///var/run/docker.sock` rather than a remote context. Rootless/user-namespace-remapped or remote Docker
is not validated by this installer. Individual file binds pin the mounted inode: after an operator rotates a
credential, run preflight and **recreate** the affected containers; a simple process restart may keep the old file.

Preflight only checks host metadata. It does **not** check that the App key matches GitHub, that the webhook
content is valid, or that private import/revocation works. Verify selected-repo install, import, and removal
separately with an approved App and test repository.

## 4. Set the environment

| Variable | Hosts | Value |
|---|---|---|
| `ZENITH_GITHUB_APP_ID` | web and worker | the numeric App ID |
| `ZENITH_GITHUB_APP_PRIVATE_KEY_FILE` | web and worker | `/etc/zenith/github/app-key.pem` |
| `ZENITH_GITHUB_APP_CLIENT_ID` | web | the Client ID |
| `ZENITH_GITHUB_APP_CLIENT_SECRET_FILE` | web | `/etc/zenith/github/client-secret` |
| `ZENITH_GITHUB_APP_WEBHOOK_SECRET_FILE` | web | `/etc/zenith/github/webhook-secret` |
| `ZENITH_PLATFORM_ORIGIN` | web | `<origin>`, exactly; for example `https://zenith.example.com` |

Production also needs Supabase Auth with TOTP enrolled: connecting a repository requires a workspace admin with an MFA
step-up. It also needs `ZENITH_SECRET_KEY`, which is not specific to GitHub.

Never set `ZENITH_PLATFORM_ORIGIN` to an empty string. Leave it unset or set it exactly. An empty or malformed value
refuses browser mutations and MFA step-up.

## 5. Restart, migrate, verify

1. Apply the platform migrations against the database that web and worker share:

   ```sh
   npm run migrate:platform
   npm run migrate:platform -- --status
   ```

2. Restart the web process and every worker, so that they read the new environment.
3. Run `npm run doctor` on each host, as the service user and with the service environment. The **GitHub App** line
   reads `·` and "not configured" when no `ZENITH_GITHUB_APP_*` variable is set. With some of them set, it reads `!`
   and names each problem:
   - missing variables;
   - relative or missing paths;
   - symlinks, group or other mode bits, the wrong owner, or a webhook directory that is not `0700`;
   - a webhook secret outside 32 to 4096 bytes;
   - an inexact `ZENITH_PLATFORM_ORIGIN`.

   Doctor reads only file metadata, never the contents. A worker host reports the three web-only variables as
   missing; that is expected.
4. In the browser, as a workspace admin, open **Platform → Repositories**. The "GitHub App not configured" callout is
   gone, and **Connect GitHub repositories** is enabled. Connect one repository, then select **Verify access**.
5. In the App's **Advanced → Recent Deliveries** on GitHub, the `ping` delivery shows `204`. Removing a repository from
   the installation marks its Zenith connection as revoked.

## Troubleshooting

- **Webhook deliveries fail with 503.** The server could not take custody of the webhook secret, or
  `ZENITH_GITHUB_APP_ID` or `ZENITH_GITHUB_APP_WEBHOOK_SECRET_FILE` is unset. Wrongly signed deliveries also get 503
  while custody fails. Check the file rules in step 3: owner, `0600`, directory `0700`, safe ancestors, no symlink,
  32 to 4096 printable bytes. `npm run doctor` names the failing rule. A 403 means the signature did not match: the
  secret in GitHub differs from the file.
- **"GitHub App not configured" stays on Platform → Repositories.** `ZENITH_GITHUB_APP_ID`,
  `ZENITH_GITHUB_APP_PRIVATE_KEY_FILE` or `ZENITH_GITHUB_APP_CLIENT_ID` is missing on the web host, the App ID is not a
  number, or the key path is not absolute. The web process was also perhaps not restarted after the change.
- **Connecting fails with 503 after the callout is gone.** The private key or client secret file failed custody (see
  above), or the key is not RSA of at least 2048 bits.
- **GitHub shows "The redirect_uri is not associated with this application".** `ZENITH_PLATFORM_ORIGIN` must exactly
  equal the public origin users browse to, with https and no trailing slash. The App's Callback URL must be that
  origin followed by `/api/platform/v1/github/callback`. If the variable is unset or inexact (a trailing slash is
  enough), Zenith derives the callback from the request, which behind a proxy is usually the internal address.
- **After installing, GitHub does not return to Zenith.** The Setup URL is missing, or "Request user authorization
  (OAuth) during installation" is on. Fix both as in step 1.
- **A repository is missing from the list.** On GitHub, check the installation's **Repository access** and any pending
  organization approval, then select **Refresh connections**.
