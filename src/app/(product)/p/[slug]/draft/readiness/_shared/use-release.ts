"use client";
/** What all three 49 routes read: the selected environment's draft, rows, estimate and links. */
import { useMemo } from "react";
import { useSelectedEnv } from "@/components/screens/project-data";
import { useShell } from "@/components/shell/shell-context";
import { useProjectHref } from "@/components/shell/use-project-href";
import {
  hostingLine,
  releaseEstimate,
  releaseRows,
  revisionStep,
  type CheckLinks,
} from "@/lib/view/plan-release-readiness";

/** "production" → "Production" — environment names are lower-case in the store. */
export const envLabel = (name: string) => (name ? name[0].toUpperCase() + name.slice(1) : name);

export function useRelease() {
  const { data, env, projectId, slug } = useSelectedEnv();
  const { boot } = useShell();
  const href = useProjectHref();
  const changeset = env ? data.changesets[env.id] : undefined;
  const working = data.project.workingManifest;

  const rows = useMemo(() => (changeset ? releaseRows(changeset, { working }) : []), [changeset, working]);
  const estimate = useMemo(() => (changeset ? releaseEstimate(changeset) : undefined), [changeset]);
  const step = useMemo(() => (env ? revisionStep(env, data.revisions) : undefined), [env, data.revisions]);
  const hosting = env && boot ? hostingLine(env, boot.connections, boot.providers) : null;

  const links: CheckLinks = useMemo(
    () => ({
      variables: (serviceId) => href("", { panel: "service", service: serviceId, tab: "variables" }),
      service: (nodeId) => href("", { panel: "service", service: nodeId, tab: "configuration" }),
      drift: href("plan/drift"),
      manifest: href("plan/manifest"),
      security: href("security"),
      budget: href("settings"),
      cloudAccounts: href("cloud-accounts"),
    }),
    [href]
  );

  const envName = env ? envLabel(env.name) : "";
  const changeCount = rows.length;
  return {
    data,
    env,
    envName,
    projectId,
    slug,
    boot,
    role: boot?.role ?? null,
    href,
    changeset,
    working,
    rows,
    changeCount,
    estimate,
    step,
    hosting,
    links,
    /** "Atlas / Production · 4 changes" */
    meta: [
      `${data.project.name} / ${envName}`,
      changeCount === 0 ? "No changes" : `${changeCount} change${changeCount === 1 ? "" : "s"}`,
    ],
  };
}
