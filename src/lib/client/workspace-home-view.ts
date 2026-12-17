"use client";
/**
 * The Projects home (01) grid / list preference, remembered per browser.
 *
 * A convenience only: storage can be missing (private windows, blocked site
 * data, tests), so every access is guarded and the grid is the answer when
 * nothing can be read.
 */
import { useCallback, useEffect, useState } from "react";

export type ProjectsView = "grid" | "list";

export const PROJECTS_VIEW_KEY = "zenith-projects-view";

export function readProjectsView(): ProjectsView {
  try {
    return localStorage.getItem(PROJECTS_VIEW_KEY) === "list" ? "list" : "grid";
  } catch {
    return "grid";
  }
}

export function writeProjectsView(view: ProjectsView): void {
  try {
    localStorage.setItem(PROJECTS_VIEW_KEY, view);
  } catch {
    /* not remembered; the choice still applies to this visit */
  }
}

/**
 * `[view, setView]`. Starts on the grid so the server render and the first
 * client render agree, then adopts the saved choice after mount.
 */
export function useProjectsView(): [ProjectsView, (view: ProjectsView) => void] {
  const [view, setState] = useState<ProjectsView>("grid");
  useEffect(() => {
    const saved = readProjectsView();
    if (saved !== "grid") setState(saved);
  }, []);
  const setView = useCallback((next: ProjectsView) => {
    setState(next);
    writeProjectsView(next);
  }, []);
  return [view, setView];
}
