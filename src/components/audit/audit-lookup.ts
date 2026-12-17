"use client";
/**
 * Names the audit rows need from the workspace the shell already loaded:
 * project and environment labels, service and member names, catalog titles.
 * Nothing is fetched here; an id the workspace no longer knows stays honest
 * ("Deleted project") instead of being guessed.
 */
import { useMemo } from "react";
import type { AuditEvent } from "@/lib/domain/types";
import type { Bootstrap } from "@/components/shell/shell-context";
import { useShell } from "@/components/shell/shell-context";
import {
  describeAuditEvent,
  type AuditDescribeContext,
  type AuditDescription,
} from "@/lib/view/team-access-audit";

export interface AuditPlace {
  /** "Atlas", "Workspace", "Deleted project" */
  project: string;
  projectSlug?: string;
  /** "Production", "Staging", the workspace name, or "All environments" */
  environment: string;
  production: boolean;
}

export interface AuditLookup {
  workspaceName: string;
  describe: (event: AuditEvent) => AuditDescription;
  place: (event: AuditEvent) => AuditPlace;
  projects: { id: string; slug: string; name: string }[];
  environments: { id: string; projectId: string; name: string; label: string }[];
}

const titleCase = (s: string) => (s ? s[0]!.toUpperCase() + s.slice(1) : s);

/** Builds the lookup from a bootstrap payload — exported for tests. */
export function auditLookup(boot: Bootstrap | undefined): AuditLookup {
  const projects = boot?.projects ?? [];
  const environments = boot?.environments ?? [];
  const members = boot?.members ?? [];
  const catalog = boot?.catalog ?? [];
  const workspaceName = boot?.workspace?.name ?? "Workspace";

  const ctx: AuditDescribeContext = {
    serviceName: (projectId, serviceId) => {
      const project = projects.find((p) => p.id === projectId);
      const services = (project?.workingManifest as { services?: { id: string; name?: string }[] } | undefined)?.services;
      return services?.find((s) => s.id === serviceId)?.name;
    },
    memberName: (memberId) => members.find((m) => m.id === memberId)?.name,
    actionTitle: (actionId) => catalog.find((a) => a.id === actionId)?.title,
  };

  return {
    workspaceName,
    describe: (event) => describeAuditEvent(event, ctx),
    place: (event) => {
      if (!event.projectId) return { project: "Workspace", environment: workspaceName, production: false };
      const project = projects.find((p) => p.id === event.projectId);
      const env = event.environmentId ? environments.find((e) => e.id === event.environmentId) : undefined;
      return {
        project: project?.name ?? "Deleted project",
        projectSlug: project?.slug,
        environment: env ? titleCase(env.name) : event.environmentId ? "Removed environment" : "All environments",
        production: env?.class === "production",
      };
    },
    projects: projects.map((p) => ({ id: p.id, slug: p.slug, name: p.name })),
    environments: environments.map((e) => {
      const project = projects.find((p) => p.id === e.projectId);
      return { id: e.id, projectId: e.projectId, name: e.name, label: `${project?.name ?? "Project"} · ${titleCase(e.name)}` };
    }),
  };
}

export function useAuditLookup(): AuditLookup {
  const { boot } = useShell();
  return useMemo(() => auditLookup(boot), [boot]);
}
