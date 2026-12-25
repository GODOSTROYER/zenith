# GitHub App acceptance run

A person who owns the test accounts runs this once against a real GitHub App and a real Zenith server. Local tests use a
mocked GitHub; only this run shows that GitHub's own install, callback and revocation reach Zenith. It takes about 15
minutes. Nothing is built or deployed.

## You need

- A Zenith server with the GitHub App configured ([GITHUB-APP-SETUP.md](../../docs/platform/operations/GITHUB-APP-SETUP.md)).
- A disposable GitHub organization or account with one private test repository that has a Dockerfile, ideally a monorepo
  with two. Use nothing that belongs to a customer.
- Two workspaces with a different admin in each, in two separate browser profiles. The second admin must not be a member
  of the first workspace.
- An empty project in the first workspace. Copy its id and both workspace ids.
- Node 22 in a checkout of the version that is deployed.

## Give the script read access

The script reads Zenith the way each person's browser does, so it needs both sessions. They are secrets.

1. In each browser profile, open Zenith, open the developer tools, and copy the `Cookie` request header of any request to
   Zenith's own origin.
2. Put each value on one line in its own file outside the repository, for example `~/zenith-a.cookie` and
   `~/zenith-b.cookie`, and run `chmod 600` on both.
3. When you finish, delete both files and sign out in both profiles. That ends the copied sessions.

The script sends each value only to the origin you name. It makes GET requests only.

## Run it

```
node scripts/acceptance/github-app-acceptance.mjs \
  --origin https://zenith.example.com \
  --workspace <first workspace id> --project <project id> --other-workspace <second workspace id> \
  --cookies ~/zenith-a.cookie --other-cookies ~/zenith-b.cookie \
  --receipt ./github-app-acceptance.json
```

It pauses before each checkpoint. Do the step in the browser, then press Enter.

| Checkpoint | You do | It passes when |
| --- | --- | --- |
| `before` | Nothing | The App is configured and no repository is connected |
| `connected` | Install the App on **only selected repositories**, then connect one on the Source page | One more repository is connected |
| `imported` | Import it into the project, choose the app folder, stop on the review page | Every service has an exact commit, a Dockerfile and recorded findings |
| `confirmed` | Read the open points and confirm them. Do not deploy | Every open point is confirmed |
| `denied` | Nothing | The second workspace is refused on branches, inspect, build draft and project source, and does not see the connection |
| `revoked` | On GitHub, remove the repository from the installation, or uninstall the App. Wait for the Source page to show it | The connection and every service show lost access, for a reason GitHub reported |

The run stops at the first checkpoint that fails, and says which ones did not run. Start again with a new receipt file.

If `revoked` does not appear within a few minutes, the webhook did not arrive. Choose **Refresh status** (or the
equivalent check) on the Source page: Zenith then asks GitHub directly. Write in your notes that the webhook was missing.

## Also check by eye

These need a person, so write the answers beside the receipt:

- In an organization where you are **not** an owner, request the install. Zenith shows "Waiting for your organization",
  and nothing is connected.
- Revoke your authorization of the App in GitHub's **Settings → Applications**. The delivery shows 204 in the App's
  **Advanced → Recent deliveries**, and the repository stays connected.
- An app that was already running before the revocation is still running.

## The receipt

It holds states, counts, commit ids and short digests of names. It holds no cookie, token, repository name, variable name
or file content, and the script refuses to write it if it would contain a session value. A receipt proves only the
checkpoints marked `passed`. It does not prove a build, a deployment, or that uploaded source was deleted.
