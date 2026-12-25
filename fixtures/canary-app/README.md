# Canary app

A web page that says which revision it is. It stores nothing, calls nothing, and needs no secret or package. Use it for the
canary runs in [BETA-CANARY.md](../../docs/platform/operations/BETA-CANARY.md), which also says what must be approved first.

`REVISION` holds one label. The running app sends it in the `x-zenith-canary-revision` header and a `<meta>` tag, which is what
`beta-canary-collect.mjs https` reads.

## Try it locally

```sh
node fixtures/canary-app/server.mjs
curl -i http://localhost:8080/
```

## Deploy it

A run needs two revisions: the baseline to roll back to, then the candidate. Do these steps only inside an approved run.

1. Copy this folder to the root of a new private GitHub repository. Use no customer code or data.
2. Leave `REVISION` as `canary-baseline`. Commit and push.
3. In Zenith, create a project from that repository and an AWS environment that lasts 24 hours. Use one `nano` service with one replica, port `8080` and health path `/health`. Add no database.
4. Set the scope's `rollbackRevision` to `canary-baseline`, and `candidateRevision` to the next label, such as `canary-candidate-1`.
5. Deploy. Check the header at the real address, then collect the `baseline` record.
6. Put the candidate label in `REVISION`, commit and push. That commit is the scope's `sourceCommit`.
7. Deploy again, and collect the `https` record.
8. Roll back in Zenith. The header must say `canary-baseline` again.
9. Tear the environment down through its review.

Use new labels for each run and for each ownership mode, so an old page can never pass for a new one.

The label shows which content is being served. It does not show which AWS task is running, so the `provider` record still needs its
own reading from AWS.
