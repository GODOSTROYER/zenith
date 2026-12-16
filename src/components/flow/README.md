# components/flow — page-level layouts

How a redesigned page sits inside the page area, below the shell's chrome. Domain-free: no project, environment,
role or action is known here, tokens only. Frozen after Wave 0 (see `docs/redesign/PLAN.md` §4).

- `focused-flow.tsx` — `FocusedFlow`, the centred column of focused flows (03, 04, 04b–04e, 33, 34): optional back
  link and top-right actions in the page area, illustration, the H1, subtitle, body and footer; widths `narrow`
  (480) and `wide` (520); `ground` `plain` / `canvas` / `dots`. `FlowActions` lays out secondary + primary.
- `page-layout.tsx` — `PageLayout`, the page column (`narrow` 696, `document` 1072, `view` 1176) with gutters, and
  `TwoColumn`, main + aside (`md` 384 / `lg` 440), one column below 1024px.
- `detail-card.tsx` — `DetailCard`, a bordered card with an optional header row (mark + title + subtitle +
  trailing value) and a body (04b, 16, 33, 36, 42, 46, 48, 50).
- `status-card.tsx` — `StatusCard`, the small service card of the first-deploy screens (04c–04e).
- `back-link.tsx` — `BackLink`, the "← Projects" link both `FocusedFlow` and `PageHeader` render.

Not here: chrome (the top bar and toolbar are `components/shell`), the page header (it is domain-aware:
`components/screens/page-header.tsx`), primitives (`components/ui`), or one screen's own pieces (its route folder).
