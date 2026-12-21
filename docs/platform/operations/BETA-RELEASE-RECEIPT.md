# Guided AWS beta: operator release receipt

Written against branch `review/zenith-dashboard-stubs`, guide input at `821f5873a07ecdc36fe4aaa06065d52058af3367`. Source documentation only; deployment and recovery acceptance remain separately recorded.

**Question answered:** do the local records from one *actual, separately authorized* private-beta release drill agree about what was built, migrated, served and rolled back? This is an offline consistency check of the Zenith control plane, not permission to run the drill or a claim that a tenant's site is live.

## Run the local check

```sh
node scripts/deploy/beta-release-receipt.mjs --schema
node scripts/deploy/beta-release-receipt.mjs \
  --reviewed-sha "$REVIEWED_FULL_COMMIT" --target "$APPROVED_ISOLATED_TARGET" \
  --platform "$APPROVED_LINUX_PLATFORM" --origin "$APPROVED_HTTPS_ORIGIN" \
  --pins-root "$APPROVED_RENDER_ROOT" --receipt "$PRIVATE_RECEIPT" --evidence-dir "$PRIVATE_FILES"
```

Choose the four expected values from the approved change record, **not** from the untrusted receipt. `--pins-root` is an independent checkout or approved rendering containing the three paths from [the Kubernetes deployment](../../../deploy/k8s/README.md), with the exact digest references intended for use. The branch's zero digest placeholders are not runnable pins. Do not create a rendering by copying values from the receipt you want it to corroborate. The target should identify one isolated stack/namespace unambiguously; the origin is the **Zenith control-plane origin**, not the tenant application origin, without a path, trailing slash, credentials or token.

The program never fetches an image, invokes GitHub/AWS, changes a file or deploys anything. Exit 1 means blocked; exit 0 means **consistent-offline**, not “approved,” “in production” or “currently healthy.” After the drill, the last state observed by this receipt is the **previous** revision. A subsequent promotion needs its own evidence and approval.

**Canary handoff:** the canary may reference the exact SHA-256 of the private receipt JSON bytes from a **separate completed control-plane drill** (not its schema, reserialized JSON, or a receipt expected from the canary being requested). If the drill restored the prior version, independently confirm and record the *current* intended API/worker revision and HTTPS identity again before the canary. Never advance on the old receipt alone. Neither the operator packet nor its evidence files belong on a public decision site.

## What the operator collects

Keep the receipt and its source material in restricted operator storage, not this repository, a public preview or Slack. Version 1's exact envelope and observation schemas (in `$defs`) are printed by `--schema`. No completed example is provided. Every file reference has the form `{file, sha256}`: a regular JSON file directly under `--evidence-dir` and the 64-hex SHA-256 of its unmodified bytes, no `sha256:` prefix. Avoid symlinks. Use UTC timestamps in `YYYY-MM-DDTHH:mm:ssZ` or the millisecond form; archive immutable source records and redact secrets **before** hashing observations.

| Envelope field | Required evidence |
| --- | --- |
| `version, reviewedCommit, target, platform` | Version `zenith.beta-release-receipt/v1`, independently reviewed full Git commit, approved scope ID and actual `linux/amd64` or `linux/arm64` platform (optional explicit variant). |
| `images.api`, `images.worker`, `images.migrate` | For **each**: `pin` (fully qualified, published image reference with digest), `build` (image-specific build provenance), `manifest` (raw selected image manifest), `config` (its raw image config), and `index` **only** for a registry index/manifest-list pin. Preserve raw bytes, not formatted inspection output. Distinct component repositories match the three rendered deployment image fields. |
| `previous` | Snapshot of both previously known-good workloads on this target: full commit, ready state, logical release revision and platform-specific `repository@sha256:manifest` for API and worker. Record before migration. |
| `migration` | A completed migration job on that same target, job ID, candidate SHA, exit code 0 and the *observed* migrator image manifest ref. A render or scheduled job is not completion. |
| `running` | Ready API **and** worker observed on the intended target after migration. For each workload, positive desired, ready and updated replica counts must agree, and its observed manifest must match that role's registry/build evidence. Revision means the stable workload release identity, not a restarted pod UID or an unrelated rollout counter. |
| `https` | Independently captured direct TLS-validated HTTP 200 (no redirects) at the approved origin and the **observed** candidate commit and API revision. Derive both from a trustworthy response marker or request-correlated trace, not from client inputs. The existing `/api/readyz` response does not report either identity; its HTTP status alone cannot satisfy this check. A generic 200, a DNS record or a synthetic preview is insufficient. |
| `rollback` | Completed, identified rollback operation after that HTTPS observation, from the candidate to the distinct known-good commit. A plan or accepted command is not completion. |
| `restored`, `restoredHttps` | Both workloads ready again at their original release identities and platform manifest refs, and a fresh check of the **same** HTTPS endpoint serving the original commit and API revision. At least one workload image must have actually changed for the drill. |

Image evidence profile:
- The repository-published SLSA v1/in-toto statement must name the full image repository and the published manifest **or index** digest as its subject, bind the Git source URI and exact commit in `resolvedDependencies[].digest.gitCommit`, and identify the same source repository's GitHub Actions workflow (`runDetails.builder.id`), exact run URL (`metadata.invocationId`) and UTC `metadata.finishedOn`. One run may build multiple images. The release workflow's OCI **archive** hashes are not registry manifest digests. It does not publish all three images; absent real image build/publish evidence this lane stays blocked. Never invent missing provenance.
- An index pin is compared to the raw registry index. Exactly one matching OS/architecture[/variant] descriptor must point to the supplied image manifest. Its config digest must match the raw config and target architecture, including an explicit variant when applicable. For a single-image pin, the published digest must directly hash the manifest. Runtime records use the platform-specific **manifest** digest, not a tag, a config ID, a local image ID, or an archive SHA. Where the runtime exposes only a config ID, obtain the correlated manifest evidence separately rather than relabeling that ID.
- This is a narrow GitHub+OCI v1 profile. Unsupported builder formats, nested indexes, different registries on rollback, missing evidence or architectures not represented in the approved pin fail closed; add reviewed support rather than normalizing an unverified claim into a pass.

**Trust boundary.** Hashes establish byte identity, not who produced the records. Verify the provider/CI original records, build signatures/attestations and signing roots through your independent release process before relying on a result. JSON supplied or signed only by the applicant is not independent evidence. The validator does not authenticate evidence sources, test registry availability, re-probe HTTPS, validate portfolio hosting, independently inspect cluster replicas, approve spend, or authorize production. A receipt is historical evidence for a single control-plane scope, not ongoing availability or rollback readiness for tenant data.

**Regression check:** `node --test tests/deploy/beta-release-receipt.test.mjs` (also covered by the normal Vitest suite). All success data in that suite is temporary synthetic unit-test material.
