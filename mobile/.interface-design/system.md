# Zenith mobile — interface system

Decided once; every screen holds to it. Tokens live in `src/theme/tokens.ts`.

## Intent
- **Who:** a founder or on-call engineer away from the desk — phone in one hand, between
  meetings or woken by an alert. They did not come to build; they came to *know* and to *decide*.
- **Verbs:** see whether the stack is healthy · read a plan and its cost before it applies ·
  approve or reject · watch a deploy land · roll back · read a log · ask the Navigator.
- **Feel:** a calm instrument, not a dashboard. Warm porcelain and ink, fine rules, precise
  alignment. Quiet until something needs a decision; then one vermilion thing on screen.

## Domain
zenith (the point overhead) · horizon · revision (a versioned object) · manifest (a typed graph) ·
binding (an explained edge) · plan → apply · shift register · gimbal (keeps level) · ledger.

## Colour world
night ink `#0d0e11` · porcelain daylight `#f4f3ee` · olive-warm chrome `#22241f` ·
vermilion horizon `#e65332` · dawn peach `#ffdcc4` · amber (production) · berry (error) ·
violet (Navigator only).

## Signature — the horizon and the proposed rail
1. **The sky** (ink → vermilion horizon → peach) appears only at moments of arrival: Welcome,
   the Overview status band, and the "Live." panel after a deploy. `SkyBackdrop`, `HorizonRule`.
2. **The proposed rail**: anything planned but not applied carries a 3px vermilion left rail
   (`Surface proposed`, `ChangeRow`). Vermilion means *an action or a proposed change* — never success.
3. **Revisions are written `r12`** in JetBrains Mono, everywhere (`RevisionTag`, `rev()`).
4. **Ledger rows**: figures right-aligned, tabular, mono; labels left in Manrope; hairline between.
5. **Serif at the top**: page titles and hero figures in Instrument Serif; nothing else is serif.

## Rejected defaults
- Grid of identical metric cards → one status sentence + a ruled ledger.
- Everything-is-a-card → sections on the ground, separated by space and hairlines; a `Surface`
  only groups rows or marks a detached object.
- System blue + system font → vermilion signal, Instrument Serif / Manrope / JetBrains Mono.
- Success = brand colour → status axis (`ok/warn/err/info`) is separate from brand.

## Hierarchy
One focal element per screen (name it before building). Levers: size, weight, tone
(`ink` / `mute` / `faint` / `ghost`). Type scale ≈1.2 from a 15px body:
label 11 caps · meta 12 · secondary 13 · body 15 · heading 17 · section 20 · title 32 serif ·
figure 40 serif · display 44 serif. Mono 13 / 11.5 for ids, revisions, costs, logs.
Tabular numerals on every number.

## Density and spacing
4-pt grid: 2 · 4 · 8 · 12 · 16 · 20 (gutter) · 24 · 32 · 40 · 56. Screen gutter 20.
Rows 52 min height. Touch targets ≥ 44. Group tightly (8–12), separate groups with air (24–32).

## Depth
Rules + surface-lightness steps (`ground` → `chrome` → `surface` → `overlay`; `well` is inset).
1px `rule` hairlines. Shadows only on detached overlays (toasts, floating bars). No gradients
for decoration — the sky is the one gradient and it means "arrival".

## Radius
chip 6 · control 12 · card 16 · sheet 28 · pill 999. `borderCurve: "continuous"` on all but pills.
Concentric: outer = inner + padding.

## Motion
Communicates state; nothing animates without meaning. Press 120ms scale 0.97 on button-like
things; rows highlight instead. Enter with `ease.out`, ≤ 240ms, from opacity 0 + 8px or
scale 0.97 — never from scale 0. Stagger 45ms. Springs only when a finger was involved.
`pulse` only while something is genuinely in progress. Reduced motion: keep opacity, drop movement.
Haptics: one per user action (`@/lib/haptics`), never the only feedback.

## Voice
Calm staff engineer. Errors name their fix. Never overclaims: sandbox output says **Simulated**,
costs say **Estimate**, providers say **Available / Preview / Planned / Coming later**.
Celebrate the first live deploy once, quietly. Sentence case. No exclamation marks.

## Component patterns
- Button — 46h (sm 36, lg 54) · radius 12 · Manrope 600 15 · primary vermilion / secondary outlined / ghost.
- Row — 52 min · 16 pad · title 15/600 · subtitle 13 mute · value mono right.
- Chip — 22h · radius 6 · 12/600 · dim status fill or outline.
- Section — 11 caps label (faint) · 8 gap · content · optional 12 footnote.
- Input — 48h · well fill · control rule · 16px text.
