"use client";
import { useCallback } from "react";
import { usePathname } from "next/navigation";
import { useProjectDataOptional } from "./project-context";
import { projectPath, projectSlugOf } from "./destinations";

export type ProjectHrefParams = Record<string, string | undefined>;

/**
 * `/p/<slug>[/<view>]?env=<id>&…` — pure, for tests and for code outside React.
 * `env` comes first; params whose value is undefined or "" are left out.
 */
export function buildProjectHref(
  slug: string,
  view?: string,
  params?: ProjectHrefParams,
  env?: string
): string {
  const query = new URLSearchParams();
  const ownEnv = params && "env" in params ? params.env : env;
  if (ownEnv) query.set("env", ownEnv);
  for (const [key, value] of Object.entries(params ?? {})) {
    if (key === "env" || value === undefined || value === "") continue;
    query.set(key, value);
  }
  const search = query.toString();
  return `${projectPath(slug, view ?? "")}${search ? `?${search}` : ""}`;
}

/**
 * Builds links inside the current project that keep the selected environment:
 * `href("deploys")`, `href("", { panel: "service", service: id })`.
 * Pass `env` in params to link to another environment. Outside a project route
 * it links to the slug in the pathname without an environment.
 */
export function useProjectHref(): (view?: string, params?: ProjectHrefParams) => string {
  const project = useProjectDataOptional();
  const pathname = usePathname();
  const slug = project?.project.slug ?? projectSlugOf(pathname) ?? "";
  const env = project?.selectedEnvId;
  return useCallback(
    (view?: string, params?: ProjectHrefParams) => buildProjectHref(slug, view, params, env),
    [slug, env]
  );
}
