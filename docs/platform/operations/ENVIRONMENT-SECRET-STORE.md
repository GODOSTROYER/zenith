# 0047: private, per-environment source custody

**Not enabled in the product.** This migration creates an empty private store. It does not create a key, a writer mandate, a public endpoint, an AWS secret, a network rule, or a runtime configuration. Nothing imports an old value. Never put a secret value in a ticket, chat, URL, test fixture or deployment command.

## What is stored

A source slot belongs to exactly one workspace, project, environment, service and allowed variable name. The declaration in the current project draft must be one unambiguous `envslot:v1/<project>/<service>/<KEY>` on the named service. That declaration names no value: staging and production must each enroll fresh material independently. A plain variable, old `vault:` reference, duplicate service/key or mere name match cannot enroll or rotate a slot. A retired or restored slot never silently falls back to either a sibling or the old vault.

Only the protected `versions` relation accepts bounded sealed segments; the repository never selects those columns. Slot and version UUIDs are allocated inside the DB. Versions, historical operations and receipts cannot be rewritten, truncated or deleted through this store. Each write advances exactly one slot generation. A retirement has a receipt and tombstone, no new stored value. Unconfirmed writes are reconciled by **original operation ID**, not by comparing secret bytes or resending a value.

| Operation | Required proof | Result |
| --- | --- | --- |
| Read private source metadata or a historical receipt | Independently verified recent same-origin AAL2 session; current admin and exact unexpired private mandate for this workspace/project/environment/service/key | Names/states, native generation and dates; **no contents**. Old receipts document only the original operation. |
| Prepare a write | Same admission, current resource/epoch/native writer fences, exact generation, intentional operation UUID; canonical declaration for enrollment/rotation | Short-lived, DB-allocated intent, not permission to call a provider. |
| Enroll / rotate | Same current proof again; a **fresh one-use issuer-bound envelope** for that exact environment/version; native checks and atomic COMMIT | One sealed version, slot transition and receipt. A second concurrent writer cannot win the same generation. |
| Retire | Verified current mandate and scoped generation for an existing slot | Tombstone. No key or provider is called. Once its service still exists, an obsolete declaration need not be recreated just to retire old source. |

`stored` means the scoped source record exists. It does not mean this key can be decrypted now, the value works, a destination exists, or a service will read it. Immutable versions record the original lineage, issuer and key generation; a future delivery implementation must separately authorize the exact old or new purpose and key version. No such reader or integration is installed here. A protected custody-profile change never implicitly rewraps old data.

## Guard and recovery boundaries

* The trusted, private factory receives the independently verified session adapter and separate environment-custody sealer at construction. No default initializer, generic import of sealed segments or unseal method is provided. The temporary intent is valid for at most two minutes, less if any real authority expires earlier. No plaintext or digest of a secret is in the database schema, public result, or errors.
* The actual workspace, admin membership, project and environment must all exist and match live native row fences; mandates bind an explicit lineage, actor, purpose-specific issuer/key profile and current recovery epoch. Any changed owning resource row conservatively requires fresh commissioning. When the owning workspace/project/environment row changes, a currently authorized reader sees `requires-reenrollment` for older stored material; it cannot use the old version, even if IDs or an operator-provided lineage are reused. This deliberately favors isolation over automatic migration. Rotating a sibling slot does **not** touch any of these owning records.
* The native write checks the authoritative DB maintenance brake, host-level read-only override, latest scoped cleanup-writer hold, recovery epoch and live authorization. The private SQL-only transaction briefly guards changes to the native recovery/maintenance/hold sources, never calls the sealer or a provider, and uses per-slot locking even before the first slot exists. Deferrable constraints validate the receipt/slot/version together and reject a partial transaction or expired transfer at commit.
* No row-level security policy or grant is installed for PUBLIC, anon, authenticated or service_role. A DB superuser/owner can of course administer the database. Do not hand application clients that role. Private session/custodian commissioning, narrowly scoped execution credentials, key backup/rotation, restore and retention/purge procedures, observability review and independent per-environment value re-entry remain operator tasks; this migration does not implement them.

## Existing product contracts remain independent

**0042** still qualifies only separately reviewed, version-pinned environment runtime inputs and egress. Existing legacy project-level source references still have their previous semantics; a saved 0047 version is never a substitute. **0046** remains a historical connector review request, not a credential, an authoring path or a delivery grant. Neither consumes the new store. No existing AWS ownership mode, starter, deploy, rollback, catalog, HTTP surface or deployment pointer is enabled or modified here.

## Verification

The synthetic tests exercise real migrations, membership and a sealed-only stand-in. The separate native suite creates a disposable local PostgreSQL cluster and uses two real connections; it ignores ambient database URLs. These are source-custody and transaction checks, not a production key ceremony, hosted login or live provider test.
