# Zenith — Design language

**Identity:** “Your stack, clearly in view.” The authored Shift Register symbol
uses two offset solid shapes and a diagonal seam. The lowercase zenith wordmark
is custom vector lettering with no suffix. Shared
geometry lives in `src/components/shell/brand-geometry.ts`; the compatible
`OrbitMark` export now renders this symbol. Gimbal's moving rings remain
character-specific. Keep existing configuration and persisted names compatible;
see `BRANDING.md`.

**Onboarding:** Workspace → choose how to start → blueprint → review your
system. The workspace guide is optional and revisitable. Completion cues
reflect actual records, not page visits. AWS Preview never reads as a
deployed environment.

**Landing feel:** Your cloud, in full view. The public page opens in the sky
at its zenith (night gradient, stars, nebula, a warm horizon, three ridges and
a beacon) with the brand lettering across the viewport, then turns to porcelain
daylight: bold sans headlines, one paragraph at most, big rounded cards, the
two-column feature pattern with round-icon rows, and one example system in
every demonstration. It returns to night for the cloud roadmap and the close.
Gimbal lives in the bottom-right corner as a persistent guide. This replaces the
Atlas narrative and the infrastructure object.

**Product feel:** a calm operational surface on white and near-black, one orange accent for actions, selection and proposed changes, and status colours kept separate from the brand. A top bar carries the workspace (Projects / Usage / Settings) and, inside a project, the environment pill, the project toolbar (hosting, Canvas / Overview / Deploys / Logs / Metrics, estimated cost, Add service) and a More menu for everything else. Service work happens in right-hand panels over the canvas. The redesign contract, routes and decisions are in `docs/redesign/PLAN.md`; `zenith-app-design-contract.md` describes the previous workbench and is kept for history.

## Where things live

`src/components/ui` is the kit and the only source of primitives — import the
direct primitive paths for development performance (the barrel remains compatible), and never hardcode a colour
there. `src/components/screens` holds the screen-level pieces the kit cannot
own because they know about actions and roles: `ActionConfirm`, `ErrorNote`,
`SectionTitle`, `SimulatedChip`, `RoleChip`, `ChangeRow`, `ActorDot`, `EnvDot`.
Everything else is one folder per area — `shell`, `map`, `inspector`, `deploy`,
`navigator`, `auth`, `landing` — with one exported component per file, pure
logic beside it in a plain `.ts`, and a `README.md` in every directory saying
what belongs there. Under `src/app`, a route folder keeps only its own files: a
`page.tsx` reads as data hooks → derived state → layout of sections, and
anything a second route needs moves into `src/components/<area>/`. Ownership
per path is in `docs/OWNERSHIP.md`; the deliberate exceptions are in
`docs/DEBT.md`.

## Product tokens (see globals.css — never hardcode in shared primitives)

White and near-black surfaces, one orange accent with **dark text on it in
every theme**, sans page titles, larger radii. Values were sampled from the
redesign reference frames (`docs/redesign/reference/screens`, notably 01, 05,
07, 09, 11, 16b, 17, 24, 30, 31, 37, 54) and nudged only where small text
would miss 4.5:1. Every name below is a Tailwind colour (`bg-*`, `text-*`,
`border-*`, `ring-*`, `fill-*`, `stroke-*`, `outline-*`).

| Token | Light | Dark | AMOLED | Use |
| --- | --- | --- | --- | --- |
| `bg0` | `#ffffff` | `#1a1816` | `#000000` | page ground |
| `bg1` | `#ffffff` | `#1a1816` | `#080706` | chrome (top bar, toolbar), right-hand panel, sheets, dialogs |
| `bg2` | `#ffffff` | `#211f1d` | `#0f0e0d` | card, control (input, quiet button, segmented track), popover, toast |
| `bg3` | `#ffffff` | `#33312f` | `#242321` | raised control (environment pill) |
| `canvas` | `#fafafa` | `#141414` | `#000000` | service-graph ground, graph thumbnails |
| `inset` | `#f5f5f5` | `#2a2827` | `#1a1918` | sunken tile, hover fill, table header, segmented selection, disabled primary |
| `line` | `#e8e8e8` | `#363432` | `#2a2826` | hairlines, dividers, table rows |
| `control-line` | `#d9d9d9` | `#454342` | `#6e6b67` | edges of controls **and** bounded cards/panels |
| `line-strong` | `#c4c4c4` | `#5f5c59` | `#7a7773` | hover edges, switch-off track, diagram lines, scrollbars |
| `ink` | `#1a1a1a` | `#faf8f6` | `#e8e6e3` | primary text |
| `ink-mute` | `#5b5b5b` | `#bab8b6` | (Dark) | secondary text, labels, table headers |
| `ink-faint` | `#6b6b6b` | `#9c9a97` | (Dark) | metadata, placeholders, icons |
| `signal` | `#ff5e1e` | `#ff5e1e` | (Dark) | fills: primary button, selection rule, progress, switch on |
| `signal-strong` | `#f0521a` | `#ff7a45` | (Dark) | primary hover |
| `on-signal` | `#1f0d04` | `#1f0d04` | (Dark) | text on `signal` (6.2:1) |
| `signal-text` | `#9c3d10` | `#f2a074` | (Dark) | accent **text** and links (≥5.5:1 on every surface and on `signal-dim`) |
| `signal-dim` | `rgba(255,94,30,.11)` | `rgba(255,94,30,.15)` | (Dark) | selected tab / row / option / card fill |
| `focus` | `#d94a0c` | `#ff5e1e` | (Dark) | focus rings and focused control edges (≥3:1 on every surface) |
| `ok` / `ok-dim` | `#22684e` / `rgba(34,104,78,.08)` | `#6fcaa3` / `rgba(111,202,163,.1)` | (Dark) | Online, passed |
| `warn` / `warn-dim` | `#8a5300` / `rgba(255,170,0,.13)` | `#f5c46e` / `rgba(255,176,50,.1)` | (Dark) | Degraded, Slow, Pending |
| `err` / `err-dim` | `#b42318` / `rgba(180,35,24,.07)` | `#ff8a7a` / `rgba(255,124,108,.1)` | (Dark) | Crashed, failed, destructive |
| `info` / `info-dim` | `#22648a` / `rgba(34,100,138,.08)` | `#8cc4e4` / `rgba(140,196,228,.1)` | (Dark) | neutral information |
| `prod` | `#8a5300` | `#f5c46e` | (Dark) | production ring and chip |
| `on-danger` | `#ffffff` | `#1a1816` | (Dark) | text on `err` fill |
| `nav-accent` / `nav-dim` | = `signal-text` / `signal-dim` | = `signal-text` / `signal-dim` | (Dark) | legacy Navigator screens (Gimbal is drawn in the brand orange) |
| `on-nav` | `#ffffff` | `#1a1816` | (Dark) | text on `nav-accent` |
| `coach` | `#353331` | `#353331` | `#353331` | coach marks, Gimbal pill, tooltips — one dark surface in every theme |
| `on-coach` / `coach-mute` / `coach-line` | `#faf8f6` / `#c9c6c3` / `#555352` | same | same | text, secondary text and edge on `coach` |
| `scrim` | `rgba(0,0,0,.23)` | `rgba(0,0,0,.23)` | `rgba(0,0,0,.6)` | behind dialogs and sheets |

`--gimbal-*` character tokens are unchanged. Shadows (`shadow-card` = `--shadow-1`,
`shadow-overlay` = `--shadow-2`) belong to detached overlays only; cards are flat
with a `control-line` edge.

- Because Light cards and page share one white, hover and selection use `inset` /
  `signal-dim`, never `bg2`/`bg3`.
- `signal` is a fill, not a text colour: on white it is only 3.1:1. Text and links
  use `signal-text`; focus uses `focus`.
- Known deviation: the design's control edges (`control-line`, 1.4:1 on white,
  1.8:1 on dark) are below the 3:1 non-text guideline in Light and Dark; they are
  kept as drawn, and AMOLED keeps its 3:1 edges. Inputs carry labels and placeholders.
- Radii (`rounded-*`): `ctl` 6 px (buttons, inputs, selects, segmented controls),
  `card` 10 px (cards, sheets, dialogs, popovers), `panel` 14 px (floating canvas panels), `pill` 6 px (tags and
  badges — the design draws rounded tags, not capsules; use `rounded-full` for
  true capsules such as the Gimbal pill, avatars and switches).
- Controls: 32 px (`sm`), 40 px (`md`, default), 44 px (`lg`); at least 44 px on
  coarse pointers; mobile inputs use 16 px text.
- Type: Manrope for all product UI including page titles; JetBrains Mono for code,
  IDs, revisions, logs and costs; Instrument Serif belongs to the landing only.
  Tabular numerals for all metrics (`.tnum`).

## Type scale

12 metadata · 13 secondary, table headers, labels in dense rows · 14 body,
controls, table cells · 16 panel section (`.app-panel-title`, 600) · 18 card
title · 20 page section (`.app-section-title`, 600; 18 on phones) · 20 dialog
and sheet titles · 32 page title (`.app-page-title`, sans 600, −0.025em; 26 on
phones). Prefer sentence case for table headers and task headings; no uppercase
eyebrows.

Product pages share responsive 20px/28px gutters. Controls are 32/40px on desktop and at least 44px on coarse pointers; mobile inputs use 16px text. Root-level tokens theme portals as well as screens. Ordinary sections use rules; elevation belongs to detached overlays. `tests/ui/theme-contrast.test.ts` checks text on every surface and tint, focus visibility, AMOLED control edges and that every token is exposed as a utility, in all three themes.

### AMOLED Dark

AMOLED is Dark on true black, with near-black chrome, cards and overlays.
`bg0` and `canvas` are `#000000`; `bg1`, `bg2` and `bg3` remain distinct, and
`inset` matches `bg3`. Brand, accent text, focus and status colors inherit Dark.
Reading white is slightly softened;
control borders, essential diagram lines and focus indicators retain at least
3:1 contrast. Hairlines distinguish detached panels where a black shadow alone
cannot. Do not replace meaningful colors with glow or flatten the surface levels.

The existing menu offers Light, Dark, AMOLED Dark and System. `zenith-theme`
continues to hold the preference; System resolves to Light or Dark. A shared
prepaint script applies the preference before the first rendered frame, and a
root `ThemeSync` lifecycle keeps controls, other tabs and OS changes in sync.
Theme preferences are local to the browser; there is no account preference API.
See [AMOLED implementation and verification](AMOLED.md) for coverage and checks.

## Landing language and scope

`src/app/_landing/landing.css` scopes the `--zenith-*` tokens to
`.zenith-landing` as one language with two surfaces and one accent. Porcelain
`#f6f4ee` is the page; ink `#0d0e11` is every card, the roadmap and the close,
composed with the `.zenith-ink` class (`.zenith-ink-tokens` carries the same
tokens for floating glass such as Gimbal's guide). The accent is the mark's
vermilion `#e65332` for fills, large type, what is proposed, selected, hovered
or lit; `--zenith-accent-text` (`#b8391c` on porcelain, `#ff8f6f` on ink) is
the same hue at text-safe contrast. Neutrals come from the surface: muted
text, hairline rules, panels and round icon tiles are the ink or the paper at
low alpha, never a third hue. Ink surfaces carry one flourish, a faint
vermilion glow from a corner. Controls are one family: the pill button (ink
on porcelain, porcelain on ink, vermilion under the pointer), segmented pills,
outline chips, round icon tiles, hairline text links. Radii: cards 28 px,
tiles 20 px, controls 14 px, pills 999. The sky (`space-hero.module.css`)
runs from ink through the vermilion horizon to a peach `#ffdcc4`; nothing on
the page is blue or violet. The original porcelain/night composition stays
unchanged in Light and Dark. An explicit AMOLED preference replaces its page
ground and UI surfaces with the application palette, including floating glass,
interactive diagrams and the waitlist dialog. Decorative sky artwork and
provider logos retain their identity.

Manrope variable (600–700 for headlines) is the landing body and display face;
Instrument Serif italic is kept for accents; the existing JetBrains Mono
supplies sizes, revisions and estimates. The drawn brand lettering is the
opening headline itself, with the accessible name "Zenith".

The opening reads "Welcome to" above the lettering, carries the real
runtime-aware CTA plus "See the system", the tagline "Your cloud. In full
view.", and the marks Zenith works with. A pinned statement and the
"Only the real facts" strip follow, then the chapters reachable from the
masthead: System, Growth, Observe, Agents, Gimbal, Cloud, and the close.

One shared state (`landing-state.ts`, provided by `landing-experience.tsx`)
feeds every demonstration and Gimbal: the inspected view, the selected part,
the growth step, the chosen path, the observed part, the demonstration autonomy
level, the agent sequence step, walkthrough progress and the companion's own
state. Changing any selector changes only presentation; nothing on the page
reads or writes a workspace, an account or a provider.

The example system is defined once in `scenario.ts` with real product
manifests. Estimates come from `@/lib/cost/pricing` ($22 → $30, +$8 a month)
and the plan from `diffManifests`, so the page can never disagree with the
product's own explanations, risk labels and cost deltas. The growth chapter is
labelled a concept preview: its traffic-to-configuration sizing rules are the
page's assumptions, priced with the product tables; Zenith does not forecast
traffic. The observability chapter's signals are illustrative and labelled;
its honesty table comes from `docs/LIMITATIONS.md`. Managed hosting is labelled
"In development" because no hosted availability is advertised. No source code,
terminal, JSON, API request or configuration block appears on the page, and the
main repository is not linked; the public plugin repository is.

See `zenith-landing-direction.md` for the selected direction and the
implementation reference; verification findings belong in the dedicated
verification report.

## Motion

Motion communicates state; nothing animates without meaning. The following
CSS duration and primitive rules govern the shared product UI.
Durations 150/220/380ms, ease `--ease-swift`; CSS transitions and keyframes only, no animation library; `animate-enter` for list/panel entrances; `.status-pulse` only while something is genuinely in progress; `.edge-live` dash-flow on map edges only during active deployment of that binding's target. Respect `prefers-reduced-motion` (already global).

**Landing motion.** The landing is the one place an animation library is
used: `landing-motion.ts` runs GSAP with ScrollTrigger and Lenis smooth
scrolling, loaded lazily in the browser and gated by
`prefers-reduced-motion: no-preference` through `gsap.matchMedia`. Under a
reduce preference nothing moves and the page is laid out in its final state.
The opening's layers scroll at their own depth, the statement lights word by
word, reveals rise once, numbers count, the orbit drifts. `SystemDiagram` lays
out the example manifest as HTML nodes and measures them to route SVG
connections; every relationship is a real binding. Scroll, hover and selection
never execute anything.

**Gimbal exception.** Navigator's procedural 3D character blends ring poses
through native Three.js animation; the CSS motion rule above continues to
govern UI. Exactly five workflow states — `planning`, `awaiting_approval`,
`applying`, `verified`, `blocked` — come from typed application state, never
assistant prose. Pose, motion, accent, icon, and HTML label consume that same
state. Planning explores; applying aligns; approval holds; blocked separates
the rings. As a separate personality layer, occasional blinks and winks occur
at irregular intervals. Applying and Blocked use restrained blinks. Hover
acknowledges with a glance; tap or keyboard activation greets with a cooldown.
Workflow transitions interrupt expressions and keep their status meaning.

The canvas is decorative and hidden from assistive technology; the overlaid
"Say hello to Gimbal" button is keyboard accessible. Always pair
it with an HTML status label and icon so meaning survives without motion,
color, or WebGL. Render on demand only while the character and page are
visible, with animation capped at 30 fps (20 fps in low-power mode). Support low-power LOD, explicit
still mode, and `prefers-reduced-motion` using static poses with idle
and greeting animation disabled; retain
SVG fallbacks while loading or when WebGL is unavailable. The outer glow uses
purple for planning, yellow for approval, blue for applying, green for verified,
and red for blocked. Approval and blocked glows remain steady; verification
acknowledges once. No glow or gesture may turn a simulated result into Verified.

**Personality moods.** The renderer carries a second, separate layer:
`idle`, `attentive`, `engaged`, `thinking`, `delighted`, `cautious` and
`pleased`. A mood changes pace, expression and ring choreography only; the
accent colour always comes from the workflow state, so no mood can resemble
Verified, Blocked or any typed outcome. The public page uses moods for
hover, opening the question panel, walkthroughs, discoveries and warnings;
the product never sets one. The landing companion (`gimbal-companion.tsx`)
keeps the character bottom-right without a card, draws its own soft light and
shadow behind it, opens a bubble, a walkthrough callout or a curated question
panel beside it, offers one contextual suggestion per chapter after settled
reading (12 s, 45 s cooldown, four per session, dismissed for the session),
and can be minimised or set to quiet mode. Nothing it does executes an action.

Ready, Plan complete, Completed, Simulation complete, and Cancelled are
neutral lifecycle presentations, outside the five workflow states.
**Verified requires authoritative, non-simulated provider evidence for the
completed applied run.** Neutral outcomes must never borrow its success
accent, checkmark, or acknowledgement motion.

## Voice

Calm staff engineer. Explains during long operations, names the fix in every
error, celebrates the first successful deploy once (success panel, not
confetti spam), never uses alarm styling for non-emergencies. Provider labels
are honest: Available / Preview / Planned. Sandbox output is labeled simulated.
Costs are labeled estimates.

## Interaction law (enforced in review)

No dead controls · disabled controls explain themselves (tooltip) · toasts
bottom-left, 6s, mirrored to Activity, never covering the map toolbar or any
control that resolves them · long operations survive refresh (SSE replay) ·
editors have error boundaries with a "restore last good" action · destructive
actions confirm with typed names and honest consequence text · production
always visually distinct (prod ring/chip) · cancelled wizards leave no
phantom records.

The landing additionally uses a berry error token (`#932553` / `#ff8fbb`) in
its state glossary, keeping Blocked distinguishable from the vermilion brand
accent. Product errors use the same berry family; status meanings and behavioral contracts remain unchanged.
Critical landing WOFF2s are preloaded; measured local fallback metrics stabilize
first paint, and WebGL initializes only after fonts settle and the text paints.
