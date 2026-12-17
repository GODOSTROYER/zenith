"use client";
/**
 * The product chrome: the top bar for the route's mode (`resolveShell`), the
 * phone tab row, the Settings sub-navigation where the route calls for it,
 * the ⌘K palette (keyboard and `openCommandPalette()`; no trigger in the
 * bar) and recent activity. Pages never render chrome; they reach it through
 * the slots in `slots.tsx`, whose DOM nodes this component owns.
 *
 * The project layout renders the project toolbar itself (it needs the project
 * payload) and overrides the toolbar slot for its subtree.
 */
import { useCallback, useMemo, useState, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { ActivityProvider } from "./activity";
import { ChromeSlotsContext, type ChromeSlots, type HeaderProjectEnvironment } from "./chrome-slot";
import { CommandPalette } from "./command-palette";
import { activeEntry, projectSlugOf, WORKSPACE_TABS } from "./destinations";
import { SettingsLayout } from "./settings-nav";
import { resolveShell, settingsFrame } from "./shell-routes";
import { useShell } from "./shell-context";
import { TopBar } from "./top-bar";
import { WorkspaceTabs } from "./workspace-tabs";

export function AppChrome({ children }: { children: ReactNode }) {
  const pathname = usePathname() ?? "/";
  const { catalog } = useShell();
  const [actions, setActions] = useState<HTMLDivElement | null>(null);
  const [environment, setEnvironment] = useState<HTMLDivElement | null>(null);
  const [headerScope, setHeaderScope] = useState<HeaderProjectEnvironment | null>(null);
  const registerHeaderEnvironment = useCallback((scope: HeaderProjectEnvironment) => {
    setHeaderScope(scope);
    return () => setHeaderScope((current) => current === scope ? null : current);
  }, []);
  const headerEnv = headerScope && headerScope.slug === projectSlugOf(pathname) ? headerScope.envId : undefined;
  const actionsRef = useCallback((node: HTMLDivElement | null) => setActions(node), []);
  const contextRef = useCallback((node: HTMLDivElement | null) => setEnvironment(node), []);
  const mode = resolveShell(pathname);
  const frame = settingsFrame(pathname);
  // Phones show the tabs as a second row, except on Projects where they are bar icons (01, 06).
  const tabRow =
    mode.level === "workspace" && mode.tabs && activeEntry(pathname, WORKSPACE_TABS)?.id !== "projects";

  const slots = useMemo<ChromeSlots>(
    () => ({
      actions,
      environment,
      registerHeaderEnvironment,
      // The toolbar belongs to the project layout, which provides its own value.
      toolbarRight: null,
      toolbarRightClaims: 0,
      claimToolbarRight: () => () => {},
    }),
    [actions, environment, registerHeaderEnvironment]
  );

  return (
    <ChromeSlotsContext.Provider value={slots}>
      <ActivityProvider>
        <TopBar mode={mode} projectEnvironment={headerEnv} actionsRef={actionsRef} contextRef={contextRef} />
        {tabRow && <WorkspaceTabs variant="row" className="shrink-0 lg:hidden" />}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col" data-shell-level={mode.level}>
          {frame === "nav" ? <SettingsLayout>{children}</SettingsLayout> : children}
        </div>
        <CommandPalette catalog={catalog} showTrigger={false} />
      </ActivityProvider>
    </ChromeSlotsContext.Provider>
  );
}
