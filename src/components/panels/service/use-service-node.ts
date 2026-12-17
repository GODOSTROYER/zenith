"use client";
/**
 * Everything the service panel's tabs read, resolved once (S6). The panel
 * shell calls this; each tab receives the result as `ctx` and never re-derives
 * it. Real data only — stubs are called by the tab that renders them.
 *
 *   target       the service or resource the URL names (`service=` / `resource=`)
 *   env          the environment the project bar has selected
 *   changeset    working copy vs. that environment
 *   deployment   newest deployment of that environment (outputs, status)
 *   health       GET /api/health/<env> — always `simulated: true` (logsim)
 *   status       PLAN D6 status word from `serviceStatus()`
 *   kind         label + mark from `serviceKind()`
 *   address      mono line under the title (route host, provider output or source)
 *   canEdit      false for the Viewer role (controls render read-only)
 */
import { useMemo } from "react";
import { useProjectData, type ProjectData, type RevisionMeta } from "@/components/shell/project-context";
import { useShellOptional } from "@/components/shell/shell-context";
import { useJson } from "@/lib/client/api";
import type { Changeset, Deployment, Environment, Revision } from "@/lib/domain/types";
import { matchingRevision } from "@/lib/view/deploys-inspect";
import { roleReaches } from "@/lib/domain/roles";
import {
  nodeAddress,
  serviceKind,
  serviceStatus,
  type HealthPayloadLike,
  type ManifestGraph,
  type ServiceKindView,
  type ServiceStatusView,
} from "@/lib/view";
import {
  inspectorTabs,
  normalizeInspectorTab,
  resolveInspectorTarget,
  type InspectorTab,
  type InspectorTarget,
} from "@/lib/view/service-inspector-panel";

/** `GET /api/health/:envId` as the panel reads it (logsim `ServiceHealth` + history). */
export interface PanelHealthPayload extends HealthPayloadLike {
  environmentId: string;
  services: Record<
    string,
    HealthPayloadLike["services"][string] & {
      history?: { at: string; status: string; reason?: string }[];
    }
  >;
}

export interface ServiceNodeContext {
  project: ProjectData;
  slug: string;
  manifest: ManifestGraph;
  target: Exclude<InspectorTarget, { type: "none" } | { type: "missing" }>;
  /** the node id (service or resource) */
  nodeId: string;
  nodeName: string;
  nodeType: "service" | "resource";
  tabs: InspectorTab[];
  tab: InspectorTab;
  env: Environment | undefined;
  changeset: Changeset | undefined;
  deployment: Deployment | undefined;
  /** revision deployed to `env`, from the payload's revision list */
  deployedRevision: RevisionMeta | undefined;
  /** Immutable revision scoped to this project; the draft cannot provide a deployed version label. */
  deployedSnapshot: Revision | undefined;
  health: PanelHealthPayload | undefined;
  status: ServiceStatusView;
  kind: ServiceKindView;
  address: { text: string; kind: "host" | "source" | "connection"; simulated: boolean } | null;
  canEdit: boolean;
  /** "Developer or above can change this" when `canEdit` is false */
  readOnlyReason?: string;
}

export type ServiceNodeResult =
  | { at: "ready"; ctx: ServiceNodeContext }
  | { at: "missing"; id: string; key: "service" | "resource"; project: ProjectData }
  | { at: "none"; project: ProjectData };

const HEALTH_POLL_MS = 5000;

export function useServiceNode(params: Readonly<Record<string, string>>): ServiceNodeResult {
  const project = useProjectData();
  const shell = useShellOptional();
  const manifest = project.project.workingManifest as ManifestGraph;
  const target = useMemo(() => resolveInspectorTarget(manifest, params), [manifest, params]);

  const env = project.selectedEnv ?? project.environments[0];
  const deployed = Boolean(env?.deployedRevisionId);
  const { data: healthRead } = useJson<PanelHealthPayload>(
    deployed && target.type === "service" && env ? `/api/health/${env.id}` : null,
    HEALTH_POLL_MS
  );
  const health = healthRead?.environmentId === env?.id ? healthRead : undefined;
  const { data: revisionRead } = useJson<{ revision: Revision }>(env?.deployedRevisionId && target.type === "service" ? `/api/revisions/${encodeURIComponent(env.deployedRevisionId)}` : null);
  const deployedSnapshot = matchingRevision(revisionRead?.revision, project.project.id, env?.deployedRevisionId);

  const role = shell?.boot?.role;
  return useMemo((): ServiceNodeResult => {
    if (target.type === "none") return { at: "none", project };
    if (target.type === "missing") return { at: "missing", id: target.id, key: target.key, project };
    const node = target.type === "service" ? target.service : target.resource;
    const changeset = env ? project.changesets[env.id] : undefined;
    const pendingOp = changeset?.items.find((i) => i.nodeId === node.id && i.nodeType === target.type)?.op;
    const deployment = env ? project.deployments.find((d) => d.environmentId === env.id) : undefined;
    const tabs = inspectorTabs(target);
    // Viewer is read-only; an unknown role (bootstrap still loading) is not.
    const canEdit = !role || roleReaches(role, "editor");
    return {
      at: "ready",
      ctx: {
        project,
        slug: project.project.slug,
        manifest,
        target,
        nodeId: node.id,
        nodeName: node.name,
        nodeType: target.type,
        tabs,
        tab: normalizeInspectorTab(params.tab, tabs),
        env,
        changeset,
        deployment,
        deployedRevision: env?.deployedRevisionId
          ? project.revisions.find((r) => r.id === env.deployedRevisionId)
          : undefined,
        deployedSnapshot,
        health,
        status: serviceStatus({ node, nodeType: target.type, environment: env, deployedManifest: deployedSnapshot?.manifest, pendingOp, health }),
        kind: serviceKind(node, manifest),
        address: nodeAddress(manifest, node.id, deployment?.outputs),
        canEdit,
        readOnlyReason: canEdit ? undefined : "Viewers can look but not change. Ask an admin for Developer access.",
      },
    };
  }, [target, project, manifest, env, deployedSnapshot, health, params.tab, role]);
}
