# Environment-secret delivery evidence v1 (private, offline foundation)

**Status: not deployed, not an enrollment, not delivery.** The pure verifier in
`src/lib/beta/environment-secrets/delivery-evidence.ts` has no HTTP/SQL/AWS client, signer, credential
reader, network access, or mutation. No route, admission path, worker, vault adapter, or 0042 policy imports
it. Adding this module does not change release eligibility in either AWS mode.

## Three independent inputs

1. **The saved intent**, established before transfer by an authorized, step-up-verified human through a
   future native workflow. The DB assigns a stable request UUID, attempt generation and independent
   challenge once. Retrying a read does not regenerate the challenge, extend the five-minute maximum
   window, start another transfer, or broaden the subject.
2. **A fresh native snapshot** re-read separately at settlement. All fields must come from private
   authoritative records, on a database clock and under the same transaction/fence as admission of
   this proof. It cannot be an echo of the packet, a browser's object, or a snapshot supplied by either
   signer. If no such commissioned reader/ledger/role exists, the result is unavailable.
3. **Two signed statements**, not one “delivered” flag. The source custodian records the transfer of
   the exact sealed source version to the enrolled ARN/version, with a unique custody-event ID. A
   separately enrolled metadata observer reads that exact secret in the enrolled AWS account/region,
   confirms the exact immutable VersionId is present and that the secret is not pending deletion,
   and records the provider request ID. It references the verified source envelope but does not trust
   that envelope as its AWS read. Neither signer can substitute for the other. The verifier has no
   signing keys; it checks ordinary Ed25519 signatures with Node's standard library and pinned,
   canonical SPKI public keys.

**Scope:** workspace, project, environment, service, key; stable slot UUID, UUIDv4 source version,
current monotonic slot generation, logical declaration and exact physical reference; current recovery
epoch; exact reviewed Git commit and witnessed source digest; immutable config review ID/generation,
manifest, execution-requirements and public-overlay digests; ownership mode, named and versioned target
binding, account, commercial region, target digest, private pre-existing-secret registry record and its
generation, the exact pre-consent target observation digest/time/qualification deadline, exact secret ARN and
expected immutable VersionId. The pre-existing target evidence must precede review, be less than five minutes
old and remain unexpired at settlement; a new post-delivery metadata observation never repairs stale consent. The ARN must literally be
`arn:aws:secretsmanager:<region>:<account>:secret:zenith/<workspace>/<project>/<environment>/<service>/<KEY>-<6 character suffix>`.
No alias, stage name, wildcard, arbitrary locator, guessed ARN, generated-resource namespace or legacy
project-scoped vault reference. The v1 evidence profile accepts lowercase UUIDv4 or 32 lowercase hex
characters for the AWS VersionId; other legal service formats remain unsupported rather than guessed.

Both current signers must match their pre-approved enrollments: distinct enrollment IDs, custody domains,
actual IAM role IDs and ARNs, policies, and public keys. The roles must be in the exact selected account.
The native issuer must independently establish the *effective* least-privilege policy behind each digest,
and issue the narrow permit for this source slot/version and AWS destination. Comparing two identifiers
does not prove the hosts, people or credentials actually have independent administrative control.

## Noncircular evidence and a single decision

Use only protected source/control metadata. The receipt-free configuration-intent input is **not**
the final 0042 configDigest or secretSetDigest; those may depend on an accepted delivery receipt. Manifest
and public-overlay digests must represent already-classified, authorized inputs without credential
material. There is no field for plaintext, password, SecretString/Binary, value checksum, DSN, secret
stage selector, raw provider response, or final receipt. Reject unknown fields and malformed identities.

1. Hash the canonical saved **request** using the existing control-plane metadata digest rule and protocol domain.
2. Source signs its fixed-schema statement referencing that request. Derive its separate envelope digest.
3. Observer separately signs its fixed-schema readback referencing that same request **and** source envelope.
4. After both signatures and all current scope/clock checks succeed, derive the final evidence ID from
   the request, source and observation digests. Return only those four identifiers and the earliest
   finite recheck deadline. These identifiers are private correlation metadata, not bearer permissions.

The final receipt never participates in its own preimage. Re-reading the same accepted evidence is
deterministic; evidence for a different request/generation, substituted source, region, role, restore
epoch, or a second distinct signed event cannot replace an already-recorded receipt.

## Required before any runtime or live use

* Implement a private, one-shot authorization/evidence ledger. Independently recheck human approval
  and membership, the exact stored 0047 source pointer/generation/epoch, Git grant/commit and safe
  declaration. Join the immutable version's original custody lineage, issuer and sealing-key generation
  to an independently current authorization to use that exact version. A same-lineage `stored` fact
  is retained ciphertext, **not** an unwrap or delivery grant; rotation of a writer key cannot quietly
  grant the replacement key access to old bytes. Also recheck config/target and per-mode authority,
  both commissioned enrollment generations, immutable
  destination registration and policy expiry. A restored DB requires independent epoch advancement.
  Issuing or reading proof never creates a destination, role, project or credential.
* Atomically compare-and-set the first accepted receipt against those same rows/epochs using DB time.
  No different first receipt may win after cancellation, restore, rotation, or another writer's commit.
  Before recording and on every affected reserve/stage/rollback, re-read current authority; after an
  unknown transfer do not re-send. Recover using the original operation ID and immutable version or hold.
  The pure verifier cannot serialize two concurrent first submissions, revoke an already-running task,
  or keep a previously cached result current. A receipt expires; it cannot be used as a permanent grant.
* Separately commission a bounded source custodian and independently qualified AWS observer, reject
  shared keys, broad policies, root/ambient sessions and substituted target accounts. The observer uses
  only the metadata required for **this** pre-enrolled secret/version; not GetSecretValue or a broad
  account listing. Never log provider responses, key material, credentials, unredacted ARNs, or slot names.
  Never store even a hash of a low-entropy value. Separate authorization would be required for any actual
  AWS version transfer/writes. This code implements none.
* A target version's presence does **not** prove byte equality; only the separately trusted custodian
  links source-version bytes to that target. Neither proves an application has loaded the version, is
  healthy, or has rotated. Until the native integration, independent commission and approved canaries are
  verified, maintain the documented multi-environment hold and the separate isolated-project canary restriction.
