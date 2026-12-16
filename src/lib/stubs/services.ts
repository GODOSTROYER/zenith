/**
 * Service stubs — slice S6 (11/20 Summary, 17 Configuration, 19 Scaling,
 * 37 Service health), also S9 (24/26 version tags).
 *
 * Name, kind, source repo/ref/image, size, replicas, port, health path and env
 * vars are real manifest fields edited by `system.updateService`. Missing
 * manifest fields: build and start commands, runtime, autoscaling, visibility
 * (public vs private API) and a version label. Restart exists only as the
 * one-shot simulated `ops.restartService`. Service health lives in
 * `health.status` (alias services.health); the service mark and kind label are
 * pure selectors (`src/lib/view`).
 */
import { readStub, writeStub } from "./define";
import { EXAMPLE_NOW, minutesAgo, nameKey, seeded } from "./example";
import type { ActorRef, ProgressStep } from "./shared";

export interface ServiceVersion {
  serviceId: string;
  revisionId: string;
  /** "v2.1" */
  label: string;
  /** where the label comes from: an image tag, a git ref/tag, or the revision number when nothing better exists */
  from: "image_tag" | "git_ref" | "revision";
}

export interface BuildSettings {
  serviceId: string;
  /** "Node.js 20"; read-only, detected from source */
  runtime?: { label: string; confidence: "high" | "medium" | "low" };
  /** "npm run build" */
  buildCommand?: string;
  /** "node server.js" */
  startCommand?: string;
  /** detected = from source analysis only; manifest = stored on the service and editable */
  source: "detected" | "manifest";
}

export interface AutoscalingSettings {
  serviceId: string;
  enabled: boolean;
  minReplicas: number;
  maxReplicas: number;
  targetCpuPct: number;
  /** false when the environment's provider cannot autoscale */
  supported: boolean;
}

export interface ServiceVisibility {
  serviceId: string;
  /** public = reachable through a route; private = other services in the project only ("Private API") */
  visibility: "public" | "private";
}

export interface RestartRecord {
  at: string;
  by: ActorRef;
  reason?: string;
  simulated: boolean;
}

export type RestartStepKey = "start" | "health" | "connect";

export interface RestartProgress {
  restartId: string;
  serviceId: string;
  status: "running" | "succeeded" | "failed" | "cancelled";
  /** Start → Health check → Connect (37 state 2) */
  steps: ProgressStep<RestartStepKey>[];
  simulated: boolean;
}

/** Runtime/commands the design shows per Atlas service (17). */
const DESIGN_BUILD: Record<string, Omit<BuildSettings, "serviceId" | "source">> = {
  api: { runtime: { label: "Node.js 20", confidence: "high" }, buildCommand: "npm run build", startCommand: "node server.js" },
  web: { runtime: { label: "Next.js 15", confidence: "high" }, buildCommand: "npm run build", startCommand: "npm start" },
  worker: { runtime: { label: "Python 3.12", confidence: "medium" }, buildCommand: "pip install -r requirements.txt", startCommand: "python worker.py" },
};

const version = readStub(
  {
    id: "services.version",
    kind: "read",
    summary:
      "A human version label for one service in one revision (\"v2.1\"), taken from the image tag or git tag/ref pinned in that revision's manifest, else the revision number; says which. Needs the deployed revision's manifest per environment. Old name: services.versionLabel.",
    screens: ["24", "26"],
    replaceWith: "ServiceSource.ref / image tag in GET /api/revisions/:id",
    label: "Example version labels",
  },
  (_projectId: string, revisionId: string, serviceId: string): ServiceVersion => {
    const r = seeded("services.version", revisionId, serviceId);
    return { serviceId, revisionId, label: `v${r.int(1, 2)}.${r.int(0, 9)}`, from: "image_tag" };
  }
);

const buildSettings = readStub(
  {
    id: "services.buildSettings",
    kind: "read",
    summary:
      "Runtime, build command and start command for a service. Runtime is read-only, detected by source analysis (SourcePlanBuild.language); build and start commands need new manifest fields (`source.buildCommand`, `startCommand` argv) — until then they are detected values only. Aliases: analysis.serviceBuildFacts, manifest buildCommand/startCommand.",
    screens: ["17"],
    replaceWith: "src/lib/analysis/summary.ts SourcePlan (language, buildCommand, startCommand); Service has no build fields",
    label: "Example build settings — set in your Dockerfile today",
  },
  (_projectId: string, serviceId: string, hints: { name?: string } = {}): BuildSettings => ({
    serviceId,
    ...(DESIGN_BUILD[nameKey(hints.name ?? "")] ?? DESIGN_BUILD.api!),
    source: "detected",
  })
);

const setBuildSettings = writeStub<
  [projectId: string, serviceId: string, input: { buildCommand?: string | null; startCommand?: string | null }]
>({
  id: "services.setBuildSettings",
  kind: "write",
  summary:
    "Store build and start commands on a service (new manifest fields `source.buildCommand?`, `startCommand?: string[]`) via system.updateService, used by the build when no Dockerfile overrides them.",
  screens: ["17"],
  replaceWith: "system.updateService (src/lib/actions/defs/system/services.ts) — needs the new fields",
  label: "Build and start commands aren't editable yet — set them in your Dockerfile",
});

const autoscaling = readStub(
  {
    id: "services.autoscaling",
    kind: "read",
    summary:
      "A service's autoscaling settings (on/off, min and max replicas, target CPU %) and whether the environment's provider can honour them. Needs a manifest field `autoscale?: { min, max, targetCpuPct }` and provider support.",
    screens: ["19"],
    replaceWith: "none — Service.replicas is fixed (src/lib/domain/types.ts)",
    label: "Autoscaling isn't available yet",
  },
  (_projectId: string, serviceId: string, hints: { replicas?: number } = {}): AutoscalingSettings => ({
    serviceId,
    enabled: false,
    minReplicas: hints.replicas ?? 1,
    maxReplicas: Math.max(4, (hints.replicas ?? 1) * 2),
    targetCpuPct: 70,
    supported: false,
  })
);

const setAutoscaling = writeStub<
  [projectId: string, serviceId: string, input: { enabled: boolean; minReplicas: number; maxReplicas: number; targetCpuPct: number }]
>({
  id: "services.setAutoscaling",
  kind: "write",
  summary: "Save autoscaling settings on a service (manifest `autoscale`) through system.updateService, priced as a range in the plan.",
  screens: ["19"],
  replaceWith: "system.updateService — needs the autoscale field",
  label: "Autoscaling isn't available yet",
});

const visibility = readStub(
  {
    id: "services.visibility",
    kind: "read",
    summary:
      "Whether a web service is public (served through a route) or a private API (other services in the project only). Needs `Service.visibility` so a route-less web service stops raising the \"no route\" validation warning (canvas map, open question 10).",
    screens: ["11", "12", "21"],
    replaceWith: "derived today: a web service with no bound route (validateManifest warns)",
    label: "Example setting — private services aren't a separate option yet",
  },
  (_projectId: string, serviceId: string, hints: { hasRoute?: boolean } = {}): ServiceVisibility => ({
    serviceId,
    visibility: hints.hasRoute === false ? "private" : "public",
  })
);

const setVisibility = writeStub<[projectId: string, serviceId: string, visibility: ServiceVisibility["visibility"]]>({
  id: "services.setVisibility",
  kind: "write",
  summary: "Mark a web service public or private (manifest `Service.visibility`) via system.updateService; private services get no route and no public address.",
  screens: ["12", "21"],
  replaceWith: "system.updateService — needs the visibility field",
  label: "Private services aren't a separate option yet",
});

const restartHistory = readStub(
  {
    id: "services.restartHistory",
    kind: "read",
    summary:
      "Restarts of one service in an environment, newest first: when, who (person, Gimbal or the platform), why, and whether it was simulated. Nearest today: audit events for ops.restartService (restarts Zenith ran, not process crashes).",
    screens: ["20", "37"],
    replaceWith: "GET /api/projects/[id]/audit?action=ops.restartService",
    label: "Example restarts — not from this service",
  },
  (_environmentId: string, _serviceId: string, hints: { now?: string } = {}): RestartRecord[] => {
    const now = hints.now ?? EXAMPLE_NOW;
    return [
      { at: minutesAgo(now, 3), by: { type: "system", name: "Zenith" }, reason: "Out of memory", simulated: true },
      { at: minutesAgo(now, 7), by: { type: "system", name: "Zenith" }, reason: "Out of memory", simulated: true },
    ];
  }
);

const restart = writeStub<[environmentId: string, serviceId: string]>({
  id: "services.restart",
  kind: "write",
  summary:
    "Restart a service's running replicas through the provider and return { restartId } to follow (services.restartStatus). Today `ops.restartService` is a one-shot simulation that restarts nothing — use it for the button, with its own warning.",
  screens: ["37"],
  replaceWith: "ops.restartService (src/lib/actions/defs/ops.ts, always simulated)",
  label: "Following a restart step by step isn't available yet",
});

const restartStatus = readStub(
  {
    id: "services.restartStatus",
    kind: "read",
    summary: "Progress of one provider restart: Start → Health check → Connect, each with status, plus the overall status.",
    screens: ["37"],
    replaceWith: "none — ops.restartService emits no events",
    label: "Example restart progress",
  },
  (_environmentId: string, restartId: string, hints: { serviceId?: string } = {}): RestartProgress => ({
    restartId,
    serviceId: hints.serviceId ?? "",
    status: "running",
    steps: [
      { key: "start", label: "Start", detail: "Process started", status: "done" },
      { key: "health", label: "Health check", detail: "Waiting for a response", status: "running" },
      { key: "connect", label: "Connect", detail: "Resume requests", status: "pending" },
    ],
    simulated: true,
  })
);

const cancelRestart = writeStub<[environmentId: string, restartId: string]>({
  id: "services.cancelRestart",
  kind: "write",
  summary: "Stop a provider restart that has not finished; replicas already restarted stay restarted.",
  screens: ["37"],
  replaceWith: "none",
  label: "Cancelling a restart isn't available yet",
});

export const services = {
  version,
  buildSettings,
  setBuildSettings,
  autoscaling,
  setAutoscaling,
  visibility,
  setVisibility,
  restartHistory,
  restart,
  restartStatus,
  cancelRestart,
} as const;
