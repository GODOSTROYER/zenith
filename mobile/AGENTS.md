# Zenith mobile (Expo) — working agreement

The native iOS/Android version of Zenith (the Next.js web app in the repo root). Expo SDK 58,
Expo Router, React 19 with the React Compiler, TypeScript strict. Path alias `@/*` → `src/*`.

Read before writing any UI:
- `.interface-design/system.md` — the decided visual direction (intent, signature, hierarchy, density).
- `src/theme/tokens.ts` — every colour, spacing step, radius and text style.
- `src/components/ui/index.tsx` — the kit and its prop contracts.
- `src/lib/types.ts`, `src/lib/queries.ts`, `src/lib/routes.ts`, `src/lib/format.ts`.

## Layout
```
src/app/         routes only — thin files that read params and render a screen from src/screens
src/screens/     screen bodies; private pieces colocated in the screen's folder
src/components/  ui (kit) · charts · domain (product vocabulary) · brand · gimbal · shell
src/lib/         types · client (contract, demo, remote) · queries · session · routes · format · haptics
src/theme/       tokens · motion · ThemeProvider/useTheme
```
File names are kebab-case. One named export per component file. Styles inline or in a
`StyleSheet` at the bottom of the file.

## Rules that are enforced in review
- **Tokens only.** `const t = useTheme()` → `t.c.ink`, `t.space.lg`, `t.radius.card`. No hex, no
  raw font sizes, no off-grid spacing outside `src/theme`. Text goes through `<Text variant tone>`.
- **Data only through hooks** in `@/lib/queries`. Never call a client or `fetch` from a screen.
  Four states on every data screen: loading (`Skeleton`), error (`ErrorNote` with retry), empty
  (`EmptyState`), content. Never flash the empty state during a first load. Pull to refresh via
  `<Screen refreshing={q.isRefetching} onRefresh={q.refetch}>`.
- **Navigation only through `routes`** (`router.push(routes.project(id))`). Titles come from the
  header: `<Stack.Screen options={{ title: "…" }} />` (import `Stack` from `expo-router`) inside
  the screen. Do not edit `src/app/_layout.tsx` or other packages' files.
- **No dead controls.** Every enabled control does what it says. A disabled control explains why.
- **Honest labels.** Sandbox output → `SimulatedChip`; costs → "estimate"; providers →
  `ProviderBadge`. Vermilion (`signal`) is for actions and proposed changes, never success.
  Violet (`nav`) is for the Navigator only. Production always carries the amber `prod` tone.
- **Native feel.** `Screen` (a ScrollView with `contentInsetAdjustmentBehavior="automatic"`) is the
  first component of a route; lists use `FlatList`/`FlashList` as the root with the same prop.
  Sheets and modals are routes (already declared in the root layout), not custom overlays.
  Touch targets ≥ 44. `borderCurve: "continuous"` on rounded corners. `boxShadow` strings, never
  legacy shadow props. `process.env.EXPO_OS` rather than `Platform.OS`. Use `selectable` on
  values worth copying. Haptics from `@/lib/haptics`, one per user action.
- **Motion** uses Reanimated (never core `Animated`), `ease`/`spring` from `@/theme`, transform and
  opacity only, and respects reduced motion. See the expo-animation skill.
- **Must run on web too** (it is how the build is verified): no iOS-only API without a fallback.
  Do not import `@expo/ui/swift-ui` or `@expo/ui/jetpack-compose` outside `.ios.tsx`/`.android.tsx` files.
- **No new dependencies** and no `npm install`. Everything needed is installed (see package.json).
- **Accessibility.** Roles and labels on custom pressables; icon-only buttons need `label`.

## Skills to consult (read the SKILL.md that matches your task)
- Expo: `/home/user/expo/skills/plugins/expo/skills/{expo-native-ui,expo-router,expo-animation,expo-design-system,expo-data-fetching,expo-ui}/SKILL.md` and their `references/`.
- Interface design: `/home/user/dammyjay93/interface-design/.claude/skills/interface-design/SKILL.md`.
- Version-pinned docs: `npx --yes @expo/agent-cli@latest docs:search "<query>"` (SDK 58).

## The web original
The product to match in content and behaviour (not pixels) is the Next.js app one level up:
`../src/app/(product)/**` (pages), `../src/components/**`, `../docs/DESIGN.md`, `../PRODUCT.md`.
