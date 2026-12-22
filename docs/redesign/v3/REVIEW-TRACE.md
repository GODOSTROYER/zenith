# Desktop V3 review trace

Base: `ad373a38bc30fb4affa7231b42de97db37ed65a7` (V2).
Scope: 18 desktop screens, 108 separate six-lens assessments. The 75 consolidated findings below include overlapping concerns. Implementation and tests are local; no production or AWS change is authorized.

Status: all 18 desktop screens received a serial implementation pass, six independent post-reviews each, and local verification. The original findings below are retained as review inputs; each linked screen receipt records the implemented changes, local test evidence, scope and remaining limitations. A reviewed item is not blanket proof of production behavior.

## 01 · entry-import-desktop

[Implementation and six review dispositions](SCREEN-01.md).
Revise before beta. The layout finally works; the CTA, topology and unresolved-decision semantics do not yet tell the same story as the product.

- **P1 · Tell the truth about the primary action.** Use Add to draft (or Resume draft / Replace source and review), with one nearby line: saves source + one web service; nothing deploys. Show old → new source before replacement; make partial success resumable and prevent late post-cancel navigation.
- **P1 · Make the diagram a detection preview.** Label Source → Service to stage → Detected data dependencies; show Not provisioned on all data services and put support/runtime scope in detail.
- **P1 · Surface work that remains.** Derive visible attention counts from actual decisions, show persistent reason adjacent to disabled CTA, and announce completion/failure in a polite status region.
- **P2 · Scope warnings and choices to the selected source.** Use a selected-source warning only when applicable, summarize unrelated access changes in account detail, avoid actor guesses, and move port choice beside runtime with the current draft default.
- **P2 · Keep controls legible and recovery consistent.** Increase meaningful control boundary contrast and share exact inspected context across preview/write comparator; verify loading, cancel and resume paths.

Preserve: V2 split layout, pinned source SHA, no automatic deployment and one clear action.

## 02 · entry-details-desktop

[Implementation and six review dispositions](SCREEN-02.md).
Keep the separate disclosure, revise its status language and repair path. Configuration is a draft inspection, not runtime validation.

- **P1 · Separate detected, staged, and required.** Use Environment variables, with counts for not staged, needs attention, not checked; show specific status beside the variable. Do not mark an unchecked field missing or staged reference verified.
- **P1 · Offer a secure next step.** Name-only inline instruction: if used, add a secret reference in Variables after staging the service. Deep-link when a draft exists. Allow user sensitivity classification; never ask for plaintext in this import view.
- **P1 · Minimize the actual payload.** Compute scoped names/classification/status server side; add sentinel serialization tests and handle collisions between binding and literal without exposing values or secret refs.
- **P2 · Clarify unavailable or conflicted comparison.** Distinguish checking, another app, missing comparable draft, read failure; report Conflicting sources by source types and provide state-aware retry/repair.
- **P2 · Improve grouping, not length.** Use a compact row with nearby status, restrained open-state cue, one scope caption; move Prisma detected / no migrations on import to runtime/decisions.

Preserve: One-at-a-time accordion, visible exact key names only, no credential entry and primary action within viewport.

## 03 · entry-decisions-desktop

[Implementation and six review dispositions](SCREEN-03.md).
Revise. The disclosure is readable, but it currently lists categories instead of resolving decisions. The actual source uncertainty is hidden.

- **P1 · Show actual unresolved questions.** Render curated, safely mapped per-service questions with evidence and next check, such as Who owns the detected database? Separate actual risks from missing signals; never display arbitrary repository instructions or credential-bearing strings.
- **P1 · Distinguish choices now from checks before deploy.** Use Before deployment, with Set in draft / Verify before deploy and accurate item counts. Link to real editable controls when they exist; otherwise explain the next stage. Do not claim each is a blocker without an enforced rule.
- **P2 · Scope each prompt and carry it forward.** Preserve service identity and PostgreSQL / external MongoDB distinction. Reconcile against the selected working draft, carry only outstanding items into Review, add a zero/unchecked state and fresh-validation completion.
- **P2 · Separate result from caveat.** Say No full-stack plan; this web service can still be staged. Keep a compact inspection-scope disclosure, not an unrelated footnote.

Preserve: Three compact topic rows, visible draft action and separate configuration disclosure.

## 04 · entry-runtime-desktop

[Implementation and six review dispositions](SCREEN-04.md).
Readable evidence, but not yet a reliable preview of the artifact that will be staged. Synchronize the actual draft settings with the detected runtime.

- **P1 · Make the effective draft port visible.** Group Detected port and Draft port with existing opt-in. Update preview instantly as choice changes; for existing draft show actual preserved port, and offer edit path on conflict rather than promising 3000.
- **P1 · Identify exactly what will be added.** Mark the specific selected build target as Will be staged; other detections as Not imported. Refuse unsupported/worker-only ambiguity or offer a real selection. Pin root/context and service proof.
- **P2 · Treat health and evidence as distinct state.** Show sanitized detected health path vs staged path, scope confidence to its inference, show one file/commit line and provide a real destination or opt-in for health setup.
- **P2 · List dependencies as detections.** Use per-kind/per-root semantic rows with detected/not provisioned/external status; count types accurately. Separate staging consequence beside CTA from data/port details.

Preserve: Runtime evidence in its own disclosure, source → runtime → data visual, explicit port opt-in and no provision/deploy on import.

## 05 · settings-1

[Implementation and six review dispositions](SCREEN-05.md).
Keep the single calm entry point. Improve scope, inventory semantics and the return path from workspace cloud setup.

- **P1 · Say whose accounts are being managed.** Name it Manage workspace accounts / Set up AWS. State that this beta uses a customer AWS account; connecting doesn't deploy. Keep Managed unavailable until verified. Add explicit return path to choose this project's environment, not automatic assignment.
- **P2 · Count usable AWS accounts separately.** Use saved workspace records vs eligible/needs attention (based on true state); never label mere saved or healthy identity records deployable.
- **P2 · Accessible loading and internal navigation.** Retain heading with a short loading status, ordinary internal chevron, distinct title/state/action. Preserve actual permission restrictions.

Preserve: Compact single card; no fake managed shortcut, no connection or deployment launched by navigation.

## 06 · settings-2

[Implementation and six review dispositions](SCREEN-06.md).
Visual improvement is strong; the provider-first model is the limitation. Separate hosting ownership, account registration, and environment placement.

- **P1 · Make AWS ownership a distinct decision.** Nest Your AWS account and Zenith-managed AWS under AWS; leave managed disabled until independently validated. Keep actual other providers grey with one shared Coming soon label. State connect only, no deploy before the CTA.
- **P1 · Handle more than one AWS account.** List named AWS accounts with masked ID, region and exact status, plus Add another. Offer selection only when authoritative scoped eligibility allows; otherwise read-only check/repair. Test two AWS accounts, degraded/revoked and disabled provider records.
- **P2 · Avoid conflicting availability or serving claims.** Separate Existing target · no new deployments with view-only details from upcoming providers. Keep actual unsupported target disabled. Expose link/check health separately.
- **P2 · A clearer empty-account hierarchy.** Make Connect your AWS account the primary row, health a secondary utility. Keep detailed rehearsal jargon collapsed and the connect-not-deploy sentence upfront.

Preserve: One actionable AWS choice, native disabled other providers, shared Coming soon chip and uncluttered layout.

## 07 · settings-3

[Implementation and six review dispositions](SCREEN-07.md).
Keep this recoverable error card. Make retry explicitly read-only and fix the complete loading/failure lifecycle.

- **P1 · Make reload scope and next step unmistakable.** Use Reload accounts. Explain existing connections unchanged. Offer sign-in/access for known authorization failures and retry only for transient failure; safe diagnostics only, never raw upstream secrets.
- **P1 · Handle first-load failure at page level.** One page recovery banner for common load failures with targeted workspace-account retry; local compact unavailable state only for scope-specific errors. Preserve previous same-authorized-workspace data read-only with age during transient failure; clear on auth loss.
- **P1 · Show retry lifecycle and preserve focus.** Use one awaited targeted read, Reloading state, polite result announcement and focus to recovered heading when the trigger disappears. Retain actionable repeated failure message; avoid repeated assertive nested alerts.
- **P3 · Keep the recovery action near the problem.** Align reload with error, comfortable target for Error details, separate alert from controls and diagnostics. Keep calm layout.

Preserve: Failure never masquerades as zero accounts; one visible recovery action and technical details on demand.

## 08 · settings-4

[Implementation and six review dispositions](SCREEN-08.md).
The two evidence panels are a strong improvement. Fix status semantics, critical safeguards, and focus before release.

- **P1 · Use one evidence-backed connection status.** Show Linked · not checked neutrally; dated exact check and health link when available. Keep connection/access/serving proof distinct; do not imply IAM capacity or deployability.
- **P1 · Never hide destructive or approval semantics.** Use No extra environment approval / Environment approval on; show stateful deletion allowed warning even collapsed. Label Alert at $X/mo, not a cap or forecast; show actual spend separately.
- **P1 · Fix opening forms for keyboard users.** Keep forms after trigger or focus first field/heading and restore on cancel/complete. Add aria-expanded/controls. Keep exact action authorization.
- **P2 · Clarify metadata and recovery links.** Label Configured base domain/route, avoid clickable status without proof. Use Change deploy target vs Edit name/region with consequence. Add exact failed-run/history link, and place lifetime label/value together.

Preserve: Recorded revision separated from future target, no unsupported claim that nothing ever ran, collapsed ordinary settings with important safeguards visible.

## 09 · settings-5

[Implementation and six review dispositions](SCREEN-09.md).
The compact form is much better and preserves a removed target. Correct its potentially cost-bearing default and server-side confirmation semantics before beta.

- **P1 · Never silently default a real cloud account.** Default explicitly to local rehearsal/unselected or require intentional target selection. Truthfully label actual account/region and show exact target in preview. Test zero/one/multiple/reordered accounts.
- **P1 · Revalidate target after preview.** Revalidate scoped eligibility on confirm and refuse changed/revoked target, preserving entered details and return to picker. Gate actual beta modes with explicit reason; Managed remains unavailable unless proven. No live bypass established.
- **P2 · Provide a repair path and accurate names.** Use Connection unavailable first, target column wider, recovery link to workspace accounts or Ask admin. Label Local sandbox · rehearsal only. Preview exact canonical name/suffix, reset/close on success, retain draft on failure. Mark required name programmatically.
- **P2 · Clarify commitment and optional mode.** Review environment → Create environment after confirmation. Say creates record only, no cloud provision. Add Decide later option, reset or preserve with explicit choice; class-sensitive approval help.

Preserve: Short three-field desktop form, visible stale selection, prevention of silent target substitution, separate optional deployment mode and plan-first confirmation.

## 10 · settings-6

[Implementation and six review dispositions](SCREEN-10.md).
Good failure-state visual hierarchy, but the proposed account is not the current account. Require explicit intent and server-side revalidation before beta.

- **P1 · Reject ineligible alternate accounts server-side.** Recheck workspace, AWS beta entitlement, health and revocation immediately on confirmation; reject stale plans and retain current association.
- **P1 · Change future target, not running resources.** Show Current target → Proposed target and recorded serving revision identity separately. Call it Change next deployment target; explicitly preserve running resources and exact deployment lineage.
- **P1 · Require intentional selection.** Tab should only leave the control; Enter/click explicitly chooses the alternate. Keep the revoked selection visible until an intentional replacement.
- **P2 · Offer a real recovery route.** Link Cloud accounts or show Ask workspace admin. Offer another eligible account if present; state revocation does not stop existing resources or revoke cloud IAM. Keep concise account identity and region.

Preserve: Revoked account stays visible in V2; no silent fallback on initial render, clear amber status and disabled confirmation.

## 11 · settings-7

[Implementation and six review dispositions](SCREEN-11.md).
The restrained comparison rail is a useful improvement. It must expose the actual affected keys and narrow its claims to recorded manifest evidence.

- **P1 · Name the keys that changed.** Show compact named diff rows with status, key and type; filter/expand by category. Never surface secret values or reference contents.
- **P1 · Make comparison scope explicit.** Label both sides and service; describe manifest keys/references only, not effective runtime or secret versions. Keep editing-does-not-deploy visible.
- **P2 · Separate unavailable from zero changes.** Provide retry and neutral not checked state; show literal/reference collisions and separate recorded comparison from actual runtime checks.
- **P2 · Clarify local .env operation.** Use Preview local .env file; say keys only, not uploaded or saved. Protect literal exports and add key-specific accessible action labels and contrast.

Preserve: Compact counts, separate editor tabs and manifest-only scope concept; local comparison test evidence is useful but not runtime verification.

## 12 · aws-hosting-1

[Implementation and six review dispositions](SCREEN-12.md).
Correctly read-only and admin-scoped, but the layout looks like an ownership picker and encourages looping on missing evidence.

- **P1 · Provide the missing operator handoff.** Show review needed for exact environment and account, next owner/action (request operator review), and what evidence is required. Distinguish missing review from checking.
- **P1 · Ownership is not a mode selector.** Make current saved mode prominent in one summary; show alternative as informational / unavailable until approved. Keep read-only cue adjacent.
- **P1 · Expire positive ownership evidence.** Return safe checked-at and expiry metadata, expire the displayed status automatically and coordinate refresh. Keep review distinct from permission to deploy.
- **P2 · Distinguish the two refreshes.** Use specific action names; announce saved owner and result together and clarify not live verified. Keep secondary recheck quiet.
- **P2 · Avoid false empty-cloud claims.** Say No recorded resources and preserve evidence timestamps/unknown status. Consolidate redundant empty panels.

Preserve: Read-only/admin restriction, explicit stored evidence notice, clean shapes and clear distinction between two ownership models.

## 13 · recovery-overview

[Implementation and six review dispositions](SCREEN-13.md).
V2 clearly separates a failed attempt from the recorded prior release. Fix the first-deploy failure path and ambiguous telemetry before beta.

- **P1 · Show the first failed deployment.** Render failed attempt independently of historical release fetch. Show No release recorded/previous release unavailable and preserve the exact run log action.
- **P1 · Unknown alerts are not zero alerts.** Only announce zero after a successful scoped read; show checking, unavailable or stale evaluation time otherwise.
- **P2 · Separate intended capacity and observed health.** Label Desired instances, show runtime/HTTPS unknown explicitly, identify Verify failure scope (HTTP 503) without declaring global outage.
- **P2 · Restore recency and action clarity.** Show relative and absolute last attempt timestamp and exact revision whose serving identity remains unverified; keep separate from recorded release and later probes.

Preserve: Clear two-revision distinction, precise failed stage, run log action, no fabricated successful missing stages or zero cost.

## 14 · recovery-detail

[Implementation and six review dispositions](SCREEN-14.md).
V2 foregrounds recovery evidence rather than a risky one-click rollback. Correct the attribution of failure and historical target before using it in an incident.

- **P1 · Never infer a specific failure stage.** Only identify a failed stage with an explicit failed event. Otherwise show stopped/interrupted, last recorded stage and no completion record.
- **P1 · Use immutable run target and attempt identity.** Show exact attempt ID/time, historical target evidence (or unknown), and current configured target/environment pointer separately. Test target changes and retries.
- **P2 · Remove duplicate destinations.** One distinct recovery review destination with focused blocker/options; separate full deployment inspection if genuinely different. Do not imply rollback until confirmation.
- **P2 · Disambiguate the two logs and timing.** Name Recorded run journal vs Live/session output; put time, duration and scoped HTTP 503 next to attempt identity. Label environment record now and unknown serving status.

Preserve: Exact run journal, separate revision/current metrics and manifest, recorded-vs-serving distinction, recovery review instead of one-click rollback.

## 15 · recovery-stopped

[Implementation and six review dispositions](SCREEN-15.md).
V2 removes the unsupported claim that an old revision remains live. The action group needs accurate eligibility, safe recovery guidance and better attempt identity.

- **P1 · Gate retry by exact attempt eligibility.** Resolve read-only eligibility in advance. Show visible AWS blocker and supported next actions: inspect release, repair current draft, plan fresh deployment. Do not weaken safeguards.
- **P1 · Keep historical facts separate from current configuration.** Use immutable attempt metadata or explicit not recorded. Separate no release, unavailable revision and unavailable environment; label present-day target/estimate.
- **P2 · Distinguish recovery choices.** Use Review current draft / Review retry of revision 3, distinct inspect attempt and show facts labels, clear stopped revision/environment heading and visible primary safe action.
- **P2 · Inspect possible leftovers without claiming cleanup.** Offer scoped read-only resource evidence for run/environment with timestamp, observed/unknown status. Keep cleanup and rollback separately authorized and verified.

Preserve: No automatic retry/rollback, exact immutable retry when eligible, recorded release versus serving evidence, HTTP status separate from HTTPS.

## 16 · recovery-log

[Implementation and six review dispositions](SCREEN-16.md).
Cleaner bounded run journal, but Follow implies live evidence and the search window and error handling can hide the decisive event.

- **P1 · Follow is not live streaming.** Label Auto-scroll with snapshot checked-at time, or add bounded active-run polling with pause/reconnect. Keep refresh separate from deployment retry.
- **P2 · Expose search and retention bounds.** Label Search loaded entries; add scoped older cursor/partial indication and bounded projection, without bypassing field filtering or server redaction.
- **P2 · Clarify source and time.** Group source once; display timezone and attempt identity, highlight structured failure severity distinctly, name build notes vs provider logs. Announce filtered count.
- **P2 · Do not imply more logs will arrive.** Use no recorded events for finished/skipped runs, and provider output not collected where appropriate; only show waiting when active and an actual collection path exists.

Preserve: Exact scoped journal, explicit recorded-event provenance, keyboard-scrollable output and wrap, filtered/redacted server response, no invented provider output.

## 17 · workspace-workspace

[Implementation and six review dispositions](SCREEN-17.md).
One of the strongest V2 entry points: a clear single GitHub action and role-aware alternatives. Make the step sequence and failed-access recovery honest.

- **P1 · Explain the real first step and resumability.** Show Name project → connect selected repo and branch → review draft → explicit deploy approval. Provide resume-import on source-less project; no duplicate creation.
- **P1 · Make sample exploration actually low commitment.** Provide read-only template browsing before provider choice, or relabel as Set up a sample project with prerequisite.
- **P2 · Sign-in is not repo authorization.** Add short role-aware line: GitHub App access may be required; user chooses granted repositories. State nothing deploys until approved and static analysis can be incomplete.
- **P2 · Recover when access cannot be loaded.** Differentiate pending vs failed, show retry/sign-in recovery and read-only help without bypassing permissions.
- **P3 · Keep the calm hero and refine the art.** Make artwork plainly illustrative, show Review explicitly, label Create an empty project, and restore clear secondary affordances. Keep persistent link affordances and avoid nonessential infinite animation.

Preserve: Single primary GitHub entry, distinct admin/editor/viewer states, no cloud action at this click, lightweight visual hierarchy.

## 18 · workspace-tour

[Implementation and six review dispositions](SCREEN-18.md).
V2 no longer covers useful links and explains import does not deploy. Correct focus, viewer guidance and persistence before this becomes the default first-run experience.

- **P1 · Make actual keyboard focus visible and return it.** Differentiate anchor highlight from focus indicator; for auto-start return to meaningful anchor on skip/Escape/close, otherwise previous meaningful opener. Announce new step once; prefer opt-in tour.
- **P1 · Match viewer guidance to workspace authorization.** Direct viewer to workspace owner/admin or members access guidance; distinguish Developer create from admin-only GitHub import. Test role copy parity.
- **P2 · Label instruction versus actual import.** Workspace tour · 1 of 3, Next tip/Next: Usage. Lead with Import creates a draft; keep real GitHub action separate and clearly anchor beside it without covering links. Anchor each actual named tab, count only available steps, and show Got it for a one-step tour.
- **P2 · Make dismissal intent and replay clear.** Differentiate Not now vs Skip if storage supports it; otherwise label consistently and make replay from Help/account discoverable. Completion is not proof of setup. Keep pending local revision and replay until acknowledged.

Preserve: Non-modal optional coach, visible alternatives, no cloud side effect; concise explicit import-not-deploy fact, reduced clutter.

## Release boundaries

All feedback was considered in its serial implementation and post-review. The receipts deliberately distinguish local product behavior and captured synthetic states from live GitHub, Supabase, Temporal, AWS, tenant isolation, real provider build and serving evidence, durable operating telemetry and rollback. The review does not enable those paths or certify the AWS private beta. See the separate Option B production-oriented plan and release gate in `docs/platform/operations/OPTION-B-SELF-SERVICE-BETA.md`.
