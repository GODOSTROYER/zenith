# Fix: management modes, placement → deploy, and cost (2026-12-09)

| | |
|---|---|
| Area | modes-deploy-cost (session 6) |
| Branch | `fix/modes-deploy-cost`, from `origin/audit/multicloud-placement-2026-12-09` (PR #67 + master) |
| Audits addressed | `deploy-modes-cost.md` (M1, M2, M3, M4, P5, B1, B2, B3, B4); `multicloud-placement.md` (findings 6, 7, 8, 15, 16) |
| Evidence | Real local production build (`next build && next start`), demo mode, sandbox only. Playwright + Chromium. No real cloud, no credentials, no money. Outbound navigation to any non-localhost host (including github.com) is aborted by the test. |

## Results

The same monthly cost now appears at every step for the seeded "atlas" system targeting **AWS eu-west-1**. That figure is **$256.62/mo** (estimate). It shows in:
- the placement candidate;
- the `env.setTarget` review;
- the deploy plan (`deploy.plan`);
- the change review ("now → after");
- the success panel;
- the running-cost view;
- the environment header;
- the manual workspace README.

Before this change the dialog showed $0.00, the candidate $253.62 and deploy.plan $74.50. The $253.62 → $256.62 difference is the email sender. The catalog has no price for it, so it used to count as $0; it now carries the labelled flat rate (see 3c).

## 1. D3 management-mode selector

**What it is.**
- An explicit `managementMode` on the environment: `manual` | `zenith_managed` | `fully_managed`.
  - Defined in `src/lib/domain/types.ts`: `ManagementMode` and `Environment.managementMode` / `Environment.target`.
  - Unset means "Mode not chosen". It is shown that way and never guessed.
- Browser-safe descriptions (trade-offs and prerequisites) in `src/lib/domain/management-modes.ts`.

**Actions.**
- `env.setManagementMode` (`src/lib/actions/defs/env-target.ts:52`).
- `env.create` accepts `managementMode` (`src/lib/actions/defs/env.ts:150,195`).
- Both actions are mapped in `src/lib/capabilities/action-bridge.ts` as local Zenith-record changes.

**Where the choice appears.**
- `src/components/deploy/management-mode-selector.tsx`: a radiogroup with arrow-key support and plan-first confirmation, plus `ManagementModeBadge`. It appears in:
  - **Environment setup**: Settings → Environments → new-environment form (`settings/environments/new-environment-form.tsx`).
  - **Placement result**: "How should Zenith run it?" (`src/components/placement/management-mode-choice.tsx`).
  - **Deploys page**: "Change mode" (`src/components/deploy/management-mode-panel.tsx`, rendered by the now-server `deploys/page.tsx` → `deploys-workspace.tsx`).
- The mode is shown on the **environment header** (`src/components/shell/project-chrome.tsx`) and on the **deploy page** panel.

**The choice changes the deploy path.**
- **Manual**
  - The primary action is **Download OpenTofu workspace**, the real workspace Zenith would apply (section 1a).
  - Zenith's Deploy button turns into "Rehearse in sandbox / LocalStack" (`src/components/deploy/changes-review.tsx`).
  - A Zenith deploy to a real cloud is **refused on the server** (`manualModeBlock`, `src/lib/actions/defs/deploy.ts:46`).
- **Zenith-managed**
  - The panel routes to `/platform/connections/aws` (the existing `aws-connection-setup.tsx` flow).
  - It lists the live execution-readiness gaps with their fixes: Temporal unreachable, OIDC signing JWK, public OIDC issuer, and the control signing JWK when it is missing. These come from `executionPlaneReadiness("aws")`.
  - It also states whether an AWS connection exists and whether the environment points at it.
- **Fully Zenith-managed**
  - The panel routes to Settings → Connections ("Use the managed platform").
  - The bare "A current human workspace admin is required." refusal now explains what is needed:
    - Demo mode has no signed-in person: configure Supabase and sign in as a workspace admin. A step-up factor is also needed.
    - Which `ZENITH_MANAGED_*` settings are missing.
  - This is `humanRequirementGap` / `managedPlatformBlockers`, in `src/lib/actions/defs/connection-lifecycle.ts:58-87`. **The check itself is unchanged**; only the explanation is new. It is shown before the click.
- **Onboarding (audit B3)**: "Zenith managed" is no longer offered as a provider that then hard-fails (`src/components/screens/onboarding/step-provider.tsx`). It points to the mode choice instead.

### 1a. Manual mode: the real OpenTofu workspace
- `src/lib/manual-export/workspace.ts` compiles through the execution plane's own path:
  1. `buildDesiredState`
  2. `findGraphProblems`
  3. `compileGraph` with the worker's `platformDriverLookup`
  4. `assembleWorkspace` with a **local** backend and no connection or credentials
- This is not the legacy HCL bundle. The only change to `src/lib/execution/compile.ts` is exporting `providerSetFor`.
- `src/lib/manual-export/readme.ts` writes the README:
  - the source revision, the target and the reason for it, the config digest and the catalog estimate;
  - prerequisites (OpenTofu ≥ 1.8, credentials, the `ZenithAppBoundary` policy, referenced resources);
  - `tofu init/plan/apply/destroy`;
  - notes on state and secrets (no secret values), and what Zenith will not do.
- `src/lib/manual-export/tar.ts` writes a deterministic ustar + gzip archive with no new dependency. It refuses unsafe paths.
- Route: `GET /api/environments/[id]/workspace` (`src/app/api/environments/[id]/workspace/route.ts:18`).
  - It is workspace-scoped: another workspace's id gives 404, the same as a missing id.
  - Unsupported providers (kubernetes, zenith) and sandbox-only blueprint sources are refused with a fix.
- Inspected archive from the E2E download (`zenith-atlas-staging.tar.gz`):
  ```
  README.md 9472 · backend.tf.json 109 (local: terraform.tfstate) · main.tf.json 61179 (74 aws_* resources)
  providers.tf.json 298 (region eu-west-1 + default_tags, no credentials) · versions.tf.json 277
  .terraform.lock.hcl 4241 · .gitignore 145 · zenith-workspace.json 6559
  ```
  README header: "Source: revision 4 … Target: aws / eu-west-1 — the environment's chosen target … Catalog estimate: about $256.62/month".

## 2. Placement → deploy wiring
- **Picking a cloud sets the environment's target.** `env.setTarget` (`env-target.ts:130`) records `{provider, region, candidateId, catalogVersion, monthlyUsd}` and the mode.
  - It switches `connectionId`/`region` only when the workspace has a usable connection for that provider **and** the actor is an admin.
  - Otherwise it keeps the current connection and the plan says exactly why: "No AWS connection is set up yet, so staging keeps deploying through Zenith Sandbox as a simulated rehearsal …".
  - In manual mode it never switches what executes.
- **Deploy plan pricing.**
  - `deploy.plan`, rollback, the project payload and the engine's cost delta price the environment's **target** from the dated catalog: `diffManifests(…, environmentPricer(env))` (`deploy.ts:79,83,520`; `src/lib/cost/environment.ts`).
  - The payload's changeset cache is keyed on the target as well as the revision.
- **The three numbers agree.**
  - `placement.apply` now prices before and after from the catalog (`stagedCost`, `src/lib/actions/defs/placement.ts:101`) instead of the flat V1 diff that showed $0.00.
  - `tests/placement-deploy/three-numbers.test.ts` asserts that these all match within $0.01: the candidate, the review, the `env.setTarget` plan, the `changesetForAsync` projection, the deploy.plan text and the stored `target.monthlyUsd`.
- **Placement UI** (`src/app/(product)/platform/placement/placement-planner.tsx`, `placement-comparison.tsx`, `cost-estimate-card.tsx`):
  - "Use a cloud for <environment>", a 3-way mode choice, and **Use this cloud: <Provider> <region>**.
  - Connected candidates go through `placement.apply` first, then `env.setTarget`. Unconnected candidates and VM rows go straight to `env.setTarget`.
  - Every figure shows the catalog version, the "prices as of" date and the simulated chip.
- **#67 recommendation API in the UI**: `src/components/platform/compute-recommendations-panel.tsx` calls `POST /api/platform/v1/environments/[id]/compute-recommendations` same-origin.
  - Hardware is derived from the manifest (`src/components/placement/compute-request.ts`), so the request is never empty.
  - Each row shows provider (any string, including DigitalOcean, Hetzner and Fly), region and zone, machine, price, latency (or **"Not measured"**), catalog version and evidence date.
  - These states are handled gracefully:
    - 503 `compute_catalog_unavailable`: "not published on this installation yet" plus the operator steps;
    - empty catalog;
    - 400;
    - signer missing;
    - network failure.
  - Session 5's additive contract is consumed: `monthlyComparedUsd`, `priceBasis`, `priceCapturedOn`, `catalog.source`, and `result.latency.note`.
- **Phantom `aws/ap-south-1` baseline fixed** (finding 8): referenced or location-free nodes at the expansion baseline are no longer pinned (`src/lib/placement/recommend.ts`). Session 5 fixed the same thing differently; see "Integration".
- **Finding 6** (demo compare needs a signing key): not weakened. The planner and the VM panel now say exactly what to set (`src/components/placement/setup-help.tsx`).

## 3. Cost
- **a. Catalog-based estimates** by provider and region: `src/lib/cost/estimate.ts`.
  - `estimateManifestCost` (line 137) expands the manifest for the target and prices it with the placement engine (`estimateGraphCost`) from `src/lib/placement/catalog/2026-10.json`.
  - It attributes lines to manifest nodes, with shared networking (load balancer, NAT, IPs, egress) as its own line.
  - It returns provenance: basis, catalog version, price date, provider and region, and a label.
  - Uncatalogued regions get a labelled stand-in region.
  - `src/lib/cost/pricing.ts` (the flat table) is now only:
    - the **labelled fallback** ("Flat-rate fallback", with the reason) for providers with no catalog prices;
    - the fallback for node kinds the catalog doesn't price (line 204: email, static sites, …), also labelled.
  - Seeded atlas: the flat table gave $74.50; the catalog gives $243.99 on AWS us-east-1 and $256.62 on eu-west-1. The audit's rough real-world estimate was about $180 *plus* NAT, LB and egress.
- **b. "Simulated: not billed".** Sandbox and LocalStack are priced as the AWS equivalent and marked `simulated`.
  - `SimulatedChip` (`src/components/cost/cost-provenance.tsx`) appears next to every environment dollar figure: header, dock, change review, live progress, success panel, Observe cost card, running cost, overview and placement.
- **c. Post-deploy estimated running cost** per environment: Observe → "Estimated running cost" (`src/app/(product)/p/[slug]/observe/running-cost.tsx`).
  - It shows the deployed revision's per-resource rows, shared networking, the total and provenance.
  - It states "Zenith has no billing integration; this is a list-price estimate, not your bill."
  - The success panel links to it.
  - "Largest costs" now uses the deployed revision (audit M4).
- **d. Per resource and total, before and after deploy.**
  - The change review shows "now $X → after $Y /mo est." and a per-resource now/after/change table with an environment total (`changes-review.tsx`).
  - `ChangesetCost` carries per-node figures for both the working and the deployed manifest (`src/lib/domain/graph.ts:272,359,365`).
  - The system map's node chips use the same catalog figures (`src/components/map/graph-model.ts:103`).
- **B4**: `fmtUsd` renders NaN/Infinity as "—", never as $0.00.

## 4. Stale-status fix ported
- Commit `5474aba` re-authors 47ea7dd (`followsStatus()`, `src/lib/domain/deployment-status.ts:24`).
- It is used by the deployment detail page and the events SSE route.
- Its tests: `tests/domain/deployment-status.test.ts`, `tests/screens/deployment-detail-stale-status.test.tsx`.

## 5. D2 coordination (MFA)
- The sandbox E2E needed deploys without step-up, so I added **one** tier concept: `src/lib/domain/environment-tier.ts`.
  - `simulated`: sandbox or LocalStack connection.
  - `production`: production class, or an approval-required environment on a real cloud.
  - `standard`: everything else.
- `deployNeedsStepUp` is true only for `production`.
- `guardPrivilegedRoute` (`src/lib/auth/mfa-routes.ts:49-75,84`) skips step-up **only** for `deploy`-category actions whose scoped environment resolves, inside the caller's workspace, to a non-production tier. In every other case step-up stays:
  - a missing or foreign environment;
  - an input that disagrees with the scope;
  - a workspace that requires step-up for all mutations.
- Admin and security actions are untouched.
- **For the coordinator:** session 1 owns D2. Keep a single helper. If session 1 ships its own tier/policy, point `mfa-routes.ts` at it and drop this file.

## Tests added
| File | What it checks |
|---|---|
| `tests/cost/estimate.test.ts` (13) | Catalog pricing by provider and region, provenance, per-node sum = total, simulated sandbox/LocalStack, labelled region stand-in, flat fallback, empty manifest, staged pins not inflating, flat items not counted as $0, `diffManifests` with and without a pricer |
| `tests/auth/mfa-deploy-tier.test.ts` (10) | D2 through the real action route: sandbox, LocalStack and standard tiers need no step-up; production and approval tiers do; missing, foreign and mismatched scope; require-for-all; demo not 503. Fails without the fix. |
| `tests/actions/env-target.test.ts` (8) | setManagementMode, setTarget re-pricing with deploy.plan agreement, admin-only connection switch, manual never switches, input validation, manual mode refuses real-cloud deploy but allows a sandbox rehearsal |
| `tests/actions/env-management-mode.test.ts` (8) | Mode storage, env.create mode, demo refusal names exactly what is needed, nothing created |
| `tests/manual-export/archive.test.ts`, `route.test.ts` (23) | Archive parses and checksums; bytes equal `compileGraph` + `assembleWorkspace`; matches the worker's `buildWorkspace`; deterministic; README; secret canary absent; refusals; tar path safety; route scoping 200/404/422 |
| `tests/placement-deploy/three-numbers.test.ts` (3) | The three numbers agree; no phantom sites; foreign environment refused |
| `tests/placement-deploy/compute-panel.test.tsx` (9) | Hardware derivation, fetch contract, every error state, rendering (Hetzner, unknown provider, Not measured, dates), session 5 contract fields |
| `tests/screens/deploy/management-mode.test.tsx` (11), `tests/screens/settings/new-environment-mode.test.tsx` (1) | Selector, badge, panel for each mode |
| `tests/screens/running-cost.test.tsx`, `changes-review-cost.test.tsx`, `observe-cost-card.test.tsx`, `overview-cost.test.ts`, `tests/cost/fmt-usd-unknown.test.ts` | Simulated chips, per-resource now/after and total, running cost sums and disclaimer, Largest costs from the deployed revision, "—" for non-finite values |
| `tests/screens/map-graph-model.test.ts` (+2) | Map node chips use catalog figures |
| Updated | `tests/screens/overview-page.test.ts` (catalog figures instead of the flat table), `tests/screens/deploy-history-page.test.tsx` (server page split), `tests/screens/platform/client-safety.test.ts` (allows `@/components/cost/cost-provenance` and `@/components/placement/`), `tests/adversarial/cross-tenant.test.ts` (new workspace route added to the sweep) |

## Verify
```bash
npm ci
npx tsc --noEmit -p .                     # clean
npx eslint $(git diff --name-only origin/audit/multicloud-placement-2026-12-09 -- "*.ts" "*.tsx")   # clean
npx vitest run tests/domain tests/actions tests/engine tests/cost tests/bridge tests/api tests/placement \
  tests/placement-deploy tests/compute-catalog tests/screens tests/capabilities tests/auth tests/manual-export \
  tests/adversarial tests/connections tests/deploy tests/execution tests/tofu
# 382 files passed; the only failures are env-only (below)

# Browser E2E (local production build, demo, sandbox)
S=$PWD/.data-e2e; mkdir -p $S
export ZENITH_DATA=$S ZENITH_STORE=file ZENITH_FAST=1 ZENITH_AGENT_CONTROL=0 ZENITH_PLATFORM_DB=pglite NEXT_PUBLIC_SUPABASE_URL= NEXT_PUBLIC_SUPABASE_ANON_KEY=
npx tsx scripts/seed.ts
cp docs/fixes/2026-12-09/scripts/modes-deploy-cost/prep-images.ts scripts/_prep.ts && npx tsx scripts/_prep.ts && rm scripts/_prep.ts
NODE_OPTIONS=--max-old-space-size=6144 npx next build
# local demo only: placement compare needs a control-plane signing key (finding 6)
export ZENITH_CONTROL_SIGNING_JWK="$(node -e "const {generateKeyPairSync}=require('crypto');const j=generateKeyPairSync('ed25519').privateKey.export({format:'jwk'});j.kid='local-demo';j.alg='EdDSA';console.log(JSON.stringify(j))")"
npx next start -p 3400 &
PW_CHROMIUM=/opt/pw-browsers/chromium DOWNLOAD_DIR=/tmp node docs/fixes/2026-12-09/scripts/modes-deploy-cost/e2e.js
tar -tzvf /tmp/zenith-atlas-staging.tar.gz
```
- `prep-images.ts` swaps atlas's blueprint sources for container images. Blueprints only run on the sandbox, and the real execution plane refuses them, so the manual export refuses them too, with a 422 and a fix.

**Env-only failures (not caused by this branch):**
- `tests/deploy/default-stack-j4.test.ts` fails 4 tests because the container runs as root (`default-stack:requires-unprivileged-host-user`). It fails identically on master; see the multicloud-placement audit.

## Screenshots (`docs/fixes/2026-12-09/shots/modes-deploy-cost/`, real and unedited)
Desktop is 1440×900 and mobile is 390×844, both at deviceScaleFactor 2. Mobile has no horizontal overflow (measured 0 px).

| File | Shows |
|---|---|
| `d01-project-header` | Env header: "Mode not chosen", $243.99 /mo est. (catalog, AWS us-east-1 equivalent), "Simulated: not billed"; map chips on catalog figures |
| `d02-placement-compare` | "Use a cloud for", the 3-way mode choice with prerequisites, candidates |
| `d03-vm-prices-catalog-unpublished` | #67 VM price panel: graceful "catalog not published" state with operator steps |
| `d04-set-target-review` | `env.setTarget` review: $256.62 on AWS eu-west-1 (catalog 2026-10-05.2, prices as of 2026-10-05), "simulated: not billed", why the sandbox connection is kept |
| `d05-target-set` | Target set; link to the deploy plan |
| `d06-deploys-mode-panel` | Zenith-managed panel: no AWS connection, still deploying through the sandbox, failing readiness checks with fixes, "Connect AWS roles" |
| `d07-review-plan-cost`, `d07b-review-panel` | Change review: "now → after $256.62", per-resource table, provenance, simulated chip, budget warning |
| `d08-deploy-streaming`, `d09-deploy-success` | Sandbox deploy streaming, then "Simulation complete", "deployed $256.62/mo est.", "Estimated running cost" link |
| `d10-deploys-after` | Status stream: r4 Succeeded, steps |
| `d11-running-cost`, `d11b-observe-full` | Estimated running cost: per-resource rows plus shared networking = total, provenance, no-billing disclaimer |
| `d12-manual-mode-review`, `d13-manual-mode-panel`, `d14-manual-downloaded` | Manual mode: review, "Download OpenTofu workspace", "Rehearse in sandbox", download done |
| `m01`–`m04` | Mobile: project, placement, deploys mode panel, running cost |

The placement banner was missing a space ("…yet.Deploys run…"). I fixed it after the screenshots were taken; the screenshots still show the original text.

## Still open
- **Running cost is list-price only.** Zenith has no billing integration. The `/spend` backend (`ZENITH_LIVE_<P>=1`) still has no UI.
- **Some figures still use the flat table**, labelled as such:
  - the Observe revision trend;
  - the inspector's "add service" and "add resource" previews (client-side);
  - the seed script's console message ("$74.5/mo").
- **Unconnected candidates and VM rows don't stage the solver's spec overrides.** Picking one records only the target, not the replicas or HA the solver chose. The plan says so when the figure differs from the comparison.
- **Concurrent workflow deploys and idempotency** (audit P2, M6) are out of scope here and unchanged.
- **The manual workspace has not been run with a real `tofu` binary.** None is installed here. Its content is byte-compared against the worker's own compile path.
- **The deployment detail header still shows `estCostDeltaUsd`** (the cost *change*; "$0.00" for an image-only change). The running-cost view is where the total lives.

## Credentials and user actions still needed
- **Zenith-managed in a real AWS account:**
  - a running Temporal server and the execution worker;
  - `ZENITH_CONTROL_SIGNING_JWK` (or a KMS key);
  - `ZENITH_OIDC_SIGNING_JWK` (or a KMS key);
  - a public https `ZENITH_OIDC_ISSUER`;
  - an AWS account with the observe and deploy roles, created and verified through `/platform/connections/aws`.
- **Fully managed:**
  - Supabase auth with a signed-in admin and an MFA factor;
  - the operator's `ZENITH_MANAGED_*` cluster settings.
- **VM price comparison:** a published compute catalog (`refresh-reconciled.sh` → `ZENITH_COMPUTE_CATALOG_PATH` / `ZENITH_COMPUTE_RECONCILIATION_DIR`), or session 5's snapshot fallback (`ZENITH_DEMO_MODE=1` / `ZENITH_COMPUTE_SNAPSHOT_FALLBACK=1`).

## Shared files touched (for integration)
- **Not touched:** `package.json`, `package-lock.json`, `next.config.ts`, `middleware.ts`, Supabase migrations. Environment `managementMode` and `target` are stored in the existing record (file store, and the Postgres adapter's data bag); no migration is needed.
- **Cross-area files:**
  - `src/lib/auth/mfa-routes.ts`, `src/lib/domain/environment-tier.ts`: D2 overlap with session 1 (see §5).
  - `src/lib/placement/recommend.ts`: this **conflicts** with `fix/cloud-catalog` (session 5), which fixed the same phantom-baseline bug.
    - Resolution, tested locally: take session 5's two hunks, keep this branch's `withFlatItems`, and delete the now-unused `SIMULATED_PROVIDERS` / `LOCATION_FREE_KINDS` constants (eslint).
    - With that merge: `tsc` is clean, and 56 test files / 761 tests pass (placement, placement-deploy, compute-catalog, cost, env-target).
  - `src/lib/domain/types.ts` (Environment, ChangesetCost), `src/lib/domain/graph.ts` (`diffManifests` pricer).
  - `src/lib/placement/cost.ts` (exports `UNPRICED_KINDS`), `src/lib/execution/compile.ts` (exports `providerSetFor`).
  - `src/lib/capabilities/action-bridge.ts`.
  - `tests/adversarial/cross-tenant.test.ts`, `tests/screens/platform/client-safety.test.ts`.
