# components/ui — the kit

Every primitive a screen is allowed to reach for: Button, Input, Select, Field,
Dialog, Drawer, Popover, Table, Tabs, Chip, Callout, Card, LogViewer, Meter,
Sparkline, StatusDot, Toast and friends. `index.ts` describes the public surface.
Direct primitive imports are intentional for bundle isolation; do not route a
small control through a barrel that pulls in unrelated client surfaces.

Three files here are plumbing rather than primitives, and stay out of the
barrel: `use-modal.ts` (mount, focus trap, ESC, scroll lock) and
`modal-parts.tsx` (the scrim and titled header Dialog and Drawer both render),
used only by those two; and `use-external-value.ts`, the "adopt an external
change unless the user is mid-edit" hook a screen reaches for directly.

Rules: tokens only, no hardcoded colour (see `docs/DESIGN.md`); no component
here knows about a project, an environment or an action; `"use client"` only on
the ones that use hooks or handlers — presentational primitives stay directives-
free. Anything that mentions a domain type belongs in `screens/` or an area
folder instead.

The kit draws the redesign (docs/redesign): white and near-black surfaces,
one orange accent with dark text on it, 6px control and 10px card corners,
sentence-case labels and semantic status colors. Accent text uses
`text-signal-text`, never `text-signal`; hover and selection use `bg-inset`
and `bg-signal-dim`, because Light cards and page share one white. Additive
presentations: `Button` `link` (+ `arrow`) and `lg`; `Tabs` `variant`/`spread`;
`SegmentedControl` `appearance` (`outline` / `raised` / `tinted`) and `block`;
`Sparkline` `fill`; `ThemeToggle` `iconOnly` and `ThemeMenuItems` for menus. Shared
`--dur-fast` and `--dur-base` tokens govern feedback and overlay motion. The
document theme also owns body portals. Dialogs and drawers share nested focus,
Escape and scroll-lock ownership; popovers portal outside clipping ancestors
and clamp to the visual viewport. Keep all existing control APIs and persisted
theme keys compatible.

`Select` is a themed select-only combobox: its visible button owns the Field ID,
and its listbox portals to the body. Keep callers on the existing `options`,
`value` and `onChange(event.target.value)` API. The hidden native select preserves
forms, reset, required validation and forwarded refs; it is not the visible
interaction target. UI tests should open the combobox and choose an option.
`Skeleton` uses semantic colors and a quiet opacity pulse, with motion disabled
under `prefers-reduced-motion`. Route placeholders belong inside content, leaving
the loaded shell available.

## Redesign primitives (PLAN §4.2)

Domain-free, one family per file, previewed at `/redesign-kit` (development only):
`Panel` + `PanelHeader` (`entity` / `task` / `icon` / `page`), `PanelBody`, `PanelSection`,
`PanelFooter` (panel.tsx — the panel never positions itself; its parent does);
`KeyValueList` / `KeyValueRow` (`plain mono action select editable`); `SectionHeader`;
`ToggleRow`; `ChoiceGroup` / `ChoiceCard` (`grid stack list`, `check radio`); `ChoiceList` /
`ChoiceListItem`; `Stepper`; `StatTile` / `StatTileGroup`; `StatusBadge` (`dot pill soft`);
`StepList` / `Step` / `ProgressChecklist` (`numbered check checklist`); `TimeSeriesChart`
(maths in `time-series-scale.ts`); `SearchField`; `Avatar`; `IconTile`; `ListRow`; `StackBar`;
`CoachMark` (uses the `--coach` surface tokens); `EmptyHero`; `AddressField`; `EstimateBlock`.
Tests: `tests/ui/redesign/`.
