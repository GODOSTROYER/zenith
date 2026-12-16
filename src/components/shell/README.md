# components/shell — chrome and context

The frame every product screen sits in (PLAN §4.3). Pages never render chrome.

- `shell-routes.ts` — `resolveShell(pathname): ShellMode` and `settingsFrame(pathname)`: one table from route to
  chrome (workspace bar with or without tabs, project bar with or without toolbar, focused bar).
- `destinations.ts` — every navigation list: `WORKSPACE_TABS`, `SETTINGS_NAV` / `SETTINGS_PAGES`, `AVATAR_MENU`,
  `PROJECT_VIEWS`, `PROJECT_MORE`, `PROJECT_LEGACY`, `WORKSPACE_EXTRA`, with `isActive`, `activeEntry`,
  `projectPath`, `projectSlugOf`. The top bar, view tabs, Settings nav, avatar menu and ⌘K palette all read it.
- `app-chrome.tsx` — rendered by `(product)/layout.tsx`: `TopBar` in the route's mode, the phone tab row, the
  Settings sub-navigation (`settings-nav.tsx`, `SettingsLayout`) where `settingsFrame()` says "nav", the ⌘K
  palette (keyboard only) and `ActivityProvider`.
- `top-bar.tsx` — brand, workspace switcher / project breadcrumb (`project-breadcrumb.tsx`) / focused name,
  centre `WorkspaceTabs`, page actions, `AskGimbal`, `ShareProject`, `ThemeSwitch`, `AvatarMenu` or ✕.
- `project-frame.tsx` — rendered by `p/[slug]/layout.tsx` inside `ProjectProvider`: portals `EnvironmentPill`
  (`environment-pill.tsx`, screen 24) into the top bar and renders `ProjectToolbar` (`hosting-selector.tsx`,
  `view-tabs.tsx`, `CostPill`, Add service).
- `slots.tsx` — `TopBarActions` and `ToolbarRight`, portals into DOM nodes the chrome owns (`chrome-slot.tsx`;
  `useChromeSlot()` kept for old callers). A mounted `ToolbarRight` replaces the default cost + Add service.
- `use-project-href.ts` — `useProjectHref()(view, params)` builds project links that keep `?env=`.
- `ask-gimbal.tsx` — `AskGimbal` (button / icon / link) → the `gimbal` panel, or a project chooser at
  workspace level.
- `avatar-menu.tsx` — identity, other workspaces, `AVATAR_MENU`, recent activity (`activity.tsx`, unread dot on
  the avatar), theme choice (Light / Dark / AMOLED / System), sign out.
- `environment-view.ts` — pure derivations the pill, switcher and hosting selector show.

The two data contexts are unchanged: `shell-context.tsx` (workspace bootstrap, role) and `project-context.tsx`
(the polled project payload; screens read it through `screens/project-data.ts`). The frame owns the viewport;
each screen owns its scroll region inside `main`. The project subtree is never remounted by the chrome.
Route `loading.tsx` boundaries reuse `ScreenLoading`.
