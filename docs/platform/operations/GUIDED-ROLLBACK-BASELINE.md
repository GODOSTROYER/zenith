# Guided AWS: prior release evidence

Written against branch `review/zenith-dashboard-stubs`, guide input at `821f5873a07ecdc36fe4aaa06065d52058af3367`. Source documentation only; deployment and recovery acceptance remain separately recorded.

The detailed release view can show **previous release evidence**. This is a
read-only match across the product and platform ledgers, not a rollback action
or a claim that a site is currently serving.

For the single managed web service lane, the reader checks the same workspace,
project, environment and exact successful prior deployment, resolved through
its recorded previous revision. It requires the matching successful platform
operation, immutable revision hash, reviewed plan semantics, successful apply
receipt with that configuration digest, and a digest-pinned service image with
provider readback. A reviewed plan without a successful apply does not count;
a completed rollout without matching serving-image readback does not count.
The card exposes only revision number and digest facts. It does not reveal
image registry credentials, use provider sessions, or touch AWS.

Historical records lack a previous *deployment* pointer. Two successful runs
of the same prior revision are ambiguous: report the hold, never pick a digest
by comparing tags, timestamps alone, or per-service “latest.” A future
transactional admission/settlement path must persist the exact predecessor.

This is historical infrastructure configuration and image evidence, not a
snapshot of the complete running task definition or data. Before a gated
rollback, persist and re-read the previous workload's exact effective
configuration and versioned secret references, prove that the registry can
still supply the pinned artifact, recheck authority, migration compatibility,
current environment fence and current service state. Use a new reviewed
operation and independently verify readback afterwards. Do not move the
environment pointer or restore/delete data from this read.

A successful apply, a DNS route, or the current probe's generic HTTP response
does not establish which revision answered the public HTTPS request. New
private-beta application probes keep the intended deployment/revision in a
reachability-only receipt and write their URL as diagnostic text, not as an
openable deployment output. Keep the
website CTA withheld until a trusted serving observation independently binds
the workspace, environment, operation, deployment, route and actual served
revision to the exact requested HTTPS endpoint. The control-plane canary
receipt is not tenant application evidence.
