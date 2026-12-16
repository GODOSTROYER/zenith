/**
 * Sample arguments for every read stub — the Atlas design: web / api / worker /
 * Postgres / Redis on Production, Kepler Labs members. The registry test calls
 * each read stub with these and requires an entry for every read stub, so a new
 * stub cannot land without being exercised.
 */
import type { NodeRef } from "@/lib/stubs/shared";
import type { MemberRef } from "@/lib/stubs/shared";

export const NOW = "2026-12-15T09:57:00.000Z";
export const ENV = "env-atlas-production";
export const PROJECT = "proj-atlas";
export const WORKSPACE = "ws-kepler";

export const NODES: NodeRef[] = [
  { id: "svc-web", name: "web", kind: "web" },
  { id: "svc-api", name: "api", kind: "web" },
  { id: "svc-worker", name: "worker", kind: "worker" },
  { id: "res-postgres", name: "Postgres", kind: "postgres" },
  { id: "res-redis", name: "Redis", kind: "redis" },
];

export const MEMBERS: MemberRef[] = [
  { id: "u-arnav", name: "Arnav B.", email: "arnav@kepler.example" },
  { id: "u-leah", name: "Leah Chen", email: "leah@kepler.example" },
  { id: "u-maya", name: "Maya Rao", email: "maya@kepler.example" },
  { id: "u-sam", name: "Sam Lee", email: "sam@kepler.example" },
];

export const PROJECTS = [
  { id: PROJECT, slug: "atlas", name: "Atlas" },
  { id: "proj-orbit", slug: "orbit", name: "Orbit" },
  { id: "proj-meridian", slug: "meridian", name: "Meridian" },
];

const ENVIRONMENTS = [
  { id: "env-atlas-staging", name: "Staging", class: "staging" as const },
  { id: ENV, name: "Production", class: "production" as const },
];

/** stub id → arguments for one call. */
export const READ_ARGS: Record<string, unknown[]> = {
  "projects.suggestName": [WORKSPACE, { taken: ["atlas", "orbit"] }],
  "usage.workspaceEstimate": [WORKSPACE, { projects: PROJECTS }],
  "billing.nextPayment": [WORKSPACE, { now: NOW }],
  "billing.paymentMethod": [WORKSPACE],
  "billing.spendingAlert": [WORKSPACE],
  "billing.invoice": [WORKSPACE, "inv-2026-11"],
  "access.projectGrants": [WORKSPACE, { members: MEMBERS, projects: PROJECTS }],
  "access.envAccess": [WORKSPACE, "u-maya", PROJECT, { role: "editor", environments: ENVIRONMENTS }],
  "access.suggestions": [WORKSPACE, { projectId: PROJECT }],
  "access.simulate": [WORKSPACE, { memberId: "u-maya", projectId: PROJECT, environmentId: ENV, role: "editor", approvalRequired: true }],
  "members.lastActive": [WORKSPACE, { members: MEMBERS, now: NOW }],
  "approvals.list": [WORKSPACE, { status: "pending", projects: PROJECTS, now: NOW }],
  "approvals.deployers": [
    ENV,
    {
      members: [
        { ...MEMBERS[0]!, role: "admin" },
        { ...MEMBERS[1]!, role: "admin" },
        { ...MEMBERS[2]!, role: "editor" },
        { ...MEMBERS[3]!, role: "viewer" },
      ],
      viewerId: "u-maya",
      approvalRequired: true,
    },
  ],
  "audit.list": [{ workspaceId: WORKSPACE, limit: 20 }, { projects: PROJECTS, now: NOW }],
  "audit.get": [WORKSPACE, "evt-1", { projects: PROJECTS, now: NOW }],
  "github.installation": [WORKSPACE],
  "connections.health": [WORKSPACE, { now: NOW }],
  "connections.detail": ["conn-aws", { now: NOW }],
  "manifest.sourceFile": [PROJECT],
  "plan.resourceAddresses": [ENV, { nodes: [...NODES, { id: "res-files", name: "storage", kind: "object_store" }] }],
  "plan.terraformPreview": [ENV, { source: "working", nodes: NODES }],
  "plan.nodeSizePrices": [ENV, "svc-api", { sizes: ["small", "standard"], replicas: 3 }],
  "drift.previewRestore": [ENV, "svc-api", "LOG_LEVEL"],
  "readiness.check": [PROJECT, ENV, { projectSlug: "atlas", now: NOW }],
  "metrics.current": [ENV, "svc-api", { name: "api", now: NOW }],
  "metrics.currentAll": [ENV, { nodes: NODES, now: NOW }],
  "metrics.series": [ENV, "svc-api", "latency_p95", "1h", { name: "api", now: NOW }],
  "metrics.baseline": [ENV, "svc-api", "latency_p95", { name: "api" }],
  "logs.query": [ENV, { level: "warn_or_worse" }, { nodes: NODES, revisionNumber: 2, now: NOW }],
  "logs.entry": [ENV, "log-3", { nodes: NODES, revisionNumber: 2, now: NOW }],
  "health.status": [ENV, { nodes: NODES.map((n) => ({ ...n, replicas: 2 })), exampleState: { "svc-worker": "crashed" }, now: NOW }],
  "notices.latest": [ENV, { now: NOW }],
  "alerts.thresholds": [PROJECT, ENV, { serviceId: "svc-api" }],
  "services.version": [PROJECT, "rev-2", "svc-api"],
  "services.buildSettings": [PROJECT, "svc-api", { name: "api" }],
  "services.autoscaling": [PROJECT, "svc-api", { replicas: 3 }],
  "services.visibility": [PROJECT, "svc-api", { hasRoute: true }],
  "services.restartHistory": [ENV, "svc-api", { now: NOW }],
  "services.restartStatus": [ENV, "restart-1", { serviceId: "svc-api" }],
  "bindings.envAliases": [PROJECT, "bind-api-postgres", { targetName: "Postgres" }],
  "sources.autoDeploy": [PROJECT, { serviceId: "svc-api" }],
  "sources.pushes": [PROJECT, { status: "all" }, { now: NOW }],
  "sources.delivery": [PROJECT, "delivery-proj-atlas-2", { now: NOW }],
  "catalog.estimate": [ENV, "postgresql"],
  "domains.servingStatus": [ENV, { hosts: ["atlas.zenith.app", "app.example.com"] }],
  "domains.routingRecord": [ENV, "app.example.com", { zenithHost: "atlas.zenith.app" }],
  "domains.probe": [ENV, "dom-1", { hostname: "app.example.com", now: NOW }],
  "domains.primaryAddress": [ENV, "svc-web", { zenithHost: "atlas.zenith.app" }],
  "domains.privateAddress": [ENV, "svc-web", { name: "web", projectName: "Atlas", port: 3000 }],
  "healthChecks.settings": [PROJECT, "svc-api", { healthPath: "/health", now: NOW }],
  "healthChecks.run": [ENV, "run-1", { serviceId: "svc-api", path: "/health" }],
  "resources.accessTest": [ENV, "test-1", { resourceId: "res-postgres" }],
  "deployments.recent": [WORKSPACE, { limit: 3 }, { projects: PROJECTS, now: NOW }],
  "deployments.impact": ["dep-2", { serviceName: "API" }],
  "deployments.source": ["dep-3", { repository: "team/atlas-api", branch: "main" }],
  "deployments.approval": ["dep-3", { now: NOW }],
  "deployments.investigate": ["dep-3", { liveRevisionNumber: 2 }],
  "revisions.estimate": ["rev-2", ENV, { nodes: NODES }],
  "revisions.commit": [{ projectId: PROJECT, revisionId: "rev-2" }],
  "environments.estimate": [PROJECT, { sourceEnvironmentId: ENV, capacity: "reduced" }, { nodes: NODES }],
  "environments.lifetime": ["env-preview", { name: "Preview", now: NOW }],
  "environments.overlay": ["env-atlas-staging", { nodes: NODES }],
  "promotions.plan": ["env-atlas-staging", ENV, ["svc-web", "svc-api"], { nodes: NODES, targetMonthlyUsd: 65 }],
  "incidents.get": ["alert-1", { environmentId: ENV, serviceId: "svc-api", serviceName: "api", now: NOW }],
  "incidents.assess": ["alert-1", { serviceId: "svc-api", replicas: 3 }],
  "recovery.options": [ENV, "svc-api", { alertEventId: "alert-1", serviceName: "api", replicas: 3, perReplicaUsd: 8, projectMonthlyUsd: 65 }],
  "backups.policy": [ENV, "res-postgres"],
  "backups.list": [ENV, "res-postgres", { now: NOW }],
  "backups.get": [ENV, "backup-1", { resourceId: "res-postgres", now: NOW }],
  "backups.status": [ENV, "backup-2", { resourceId: "res-postgres", now: NOW }],
  "backups.restorePlan": [ENV, "res-postgres", "backup-1", { resourceName: "postgres", projectMonthlyUsd: 65, now: NOW }],
  "backups.restoreStatus": [ENV, "restore-1", { resourceId: "res-postgres", now: NOW }],
  "backups.copyChecks": [ENV, "restore-1"],
  "backups.switchPlan": [ENV, "restore-1", "svc-api"],
  "tour.state": [WORKSPACE, "u-arnav"],
  "simulation.suggest": [ENV, "alert-1", { serviceId: "svc-api", serviceName: "api", replicas: 3 }],
  "simulation.trafficPresets": [ENV, "svc-api", { name: "api" }],
  "simulation.projectUtilization": [{ environmentId: ENV, serviceId: "svc-api", replicasFrom: 3, replicasTo: 4, trafficFactor: 1 }, { name: "api", now: NOW }],
  "simulation.deployOutcome": [ENV, "timeout", { firstDeploy: true }],
  "simulation.assess": [{ kind: "scale", serviceName: "api", cpuFrom: 94, cpuTo: 71, dependents: ["web", "Postgres"] }],
};
