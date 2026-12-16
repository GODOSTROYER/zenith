"use client";
/**
 * The release draft for the selected environment — a thin selector over the
 * project payload (`useSelectedEnv`) and the caller's role. No new fetch.
 */
import { useMemo } from "react";
import { useSelectedEnv } from "@/components/screens/project-data";
import { useShell } from "@/components/shell/shell-context";
import { draftEditShortfall, liveRevisionLabel } from "@/lib/view/plan-release-draft";

export function useReleaseDraft() {
  const selected = useSelectedEnv();
  const { boot } = useShell();
  const { data, env } = selected;
  const changeset = env ? data.changesets[env.id] : undefined;
  const live = useMemo(() => liveRevisionLabel(env, data.revisions), [env, data.revisions]);
  const editShortfall = draftEditShortfall(boot?.role);
  return {
    ...selected,
    working: data.project.workingManifest,
    changeset,
    live,
    role: boot?.role ?? null,
    /** why this person cannot change the draft; undefined when they can */
    editShortfall,
  };
}
