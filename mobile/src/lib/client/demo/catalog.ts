/**
 * Static product facts the demo shares with the real thing: providers and
 * their honest availability, the blueprint catalog, and the action catalog.
 * Names, taglines and shapes come from the web product (src/lib/providers,
 * src/lib/blueprints, src/lib/actions/defs).
 */
import type { ActionCatalogEntry, Binding, BindingCapability, Blueprint, Manifest, ProviderInfo, Resource, ResourceKind, Route, Service, ServiceKind, ServiceSize } from "@/lib/types";

import { monthlyCostUsd } from "./pricing";

/* -------------------------------- providers -------------------------------- */

export const PROVIDERS: ProviderInfo[] = [
  {
    id: "sandbox",
    displayName: "Zenith Sandbox",
    availability: "available",
    tagline: "Simulated cloud. Deploys run end-to-end in seconds with real timings and logs, but nothing is provisioned anywhere.",
    regions: ["sim-a", "sim-b"],
  },
  {
    id: "localstack",
    displayName: "LocalStack",
    availability: "available",
    tagline:
      "Real S3 buckets and SQS queues against a reachable LocalStack endpoint. Application services, routes and other emulated behavior remain labeled simulations. Requires Docker + LocalStack running.",
    regions: ["us-east-1"],
  },
  {
    id: "aws",
    displayName: "Amazon Web Services",
    availability: "preview",
    tagline: "Preview: plan and Terraform export are available. Workflow execution is not connected, so nothing deploys to AWS from here yet.",
    regions: ["us-east-1", "us-west-2", "eu-west-1", "eu-central-1", "ap-south-1", "ap-southeast-2"],
  },
  {
    id: "kubernetes",
    displayName: "Kubernetes",
    availability: "planned",
    tagline: "Planned: deploy into a cluster you already run. Not built yet — Zenith cannot connect to a cluster today.",
    regions: ["in-cluster"],
  },
  {
    id: "gcp",
    displayName: "Google Cloud",
    availability: "planned",
    tagline: "Planned: Cloud Run and Cloud SQL shaped deploys. Not built yet — no plan, no export, no connection.",
    regions: ["us-central1", "europe-west1"],
  },
  {
    id: "azure",
    displayName: "Microsoft Azure",
    availability: "planned",
    tagline: "Planned: Container Apps and Azure Database shaped deploys. Not built yet — no plan, no export, no connection.",
    regions: ["eastus", "westeurope"],
  },
];

export const providerInfo = (id: string): ProviderInfo | undefined => PROVIDERS.find((p) => p.id === id);

/* -------------------------------- blueprints ------------------------------- */

interface BlueprintDef {
  id: string;
  name: string;
  summary: string;
  tags: string[];
  manifest(slug: string): Manifest;
}

function svc(name: string, kind: ServiceKind, opts: { size?: ServiceSize; replicas?: number; port?: number; healthPath?: string; schedule?: string } = {}): Service {
  return {
    id: name,
    name,
    kind,
    source: { type: "blueprint", blueprint: name },
    size: opts.size ?? "small",
    replicas: opts.replicas ?? 1,
    port: opts.port,
    healthPath: opts.healthPath,
    schedule: opts.schedule,
    env: [],
    ownership: "managed",
  };
}

const res = (name: string, kind: ResourceKind, size: ServiceSize = "small"): Resource => ({ id: name, name, kind, config: {}, size, ownership: "managed" });
const route = (host: string): Route => ({ id: "public-route", host, pathPrefix: "/", tls: true, managedDns: true });
const bind = (from: { id: string }, to: { id: string }, capability: BindingCapability, note: string): Binding => ({ id: `${from.id}-${to.id}`, from: from.id, to: to.id, capability, note });
const manifest = (parts: { services: Service[]; resources?: Resource[]; routes?: Route[]; bindings: Binding[] }): Manifest => ({
  version: 1,
  services: parts.services,
  resources: parts.resources ?? [],
  routes: parts.routes ?? [],
  bindings: parts.bindings,
});

const BLUEPRINT_DEFS: BlueprintDef[] = [
  {
    id: "saas-standard",
    name: "Standard SaaS",
    summary: "The shape most products end up with: a web app, a background worker, Postgres, Redis, a job queue and transactional email.",
    tags: ["web + worker", "Postgres + Redis", "queue + email", "public route with TLS"],
    manifest(slug) {
      const web = svc("web", "web", { size: "standard", replicas: 2, port: 3000, healthPath: "/healthz" });
      const worker = svc("worker", "worker");
      const pg = res("postgres", "postgres", "standard");
      const redis = res("cache", "redis");
      const queue = res("jobs", "queue");
      const email = res("mail", "email");
      const r = route(`app.${slug}.zenith.app`);
      return manifest({
        services: [web, worker],
        resources: [pg, redis, queue, email],
        routes: [r],
        bindings: [
          bind(r, web, "http", "Public traffic reaches web over HTTPS."),
          bind(web, pg, "sql", "web reads and writes application data in postgres."),
          bind(web, redis, "cache", "web caches sessions and hot reads in cache."),
          bind(web, queue, "queue_publish", "web enqueues background work on jobs."),
          bind(web, email, "smtp", "web sends transactional mail through mail."),
          bind(worker, pg, "sql", "worker reads and writes the same data as web."),
          bind(worker, queue, "queue_consume", "worker drains jobs and runs them."),
          bind(worker, email, "smtp", "worker sends digests and receipts."),
        ],
      });
    },
  },
  {
    id: "api-worker",
    name: "API + worker",
    summary: "A JSON API with an async worker behind a queue. No frontend, no cache — the smallest honest backend.",
    tags: ["HTTP API", "queue-backed worker", "Postgres", "public route with TLS"],
    manifest(slug) {
      const api = svc("api", "web", { size: "standard", replicas: 2, port: 8080, healthPath: "/health" });
      const worker = svc("worker", "worker");
      const pg = res("postgres", "postgres", "standard");
      const queue = res("jobs", "queue");
      const r = route(`api.${slug}.zenith.app`);
      return manifest({
        services: [api, worker],
        resources: [pg, queue],
        routes: [r],
        bindings: [
          bind(r, api, "http", "Public traffic reaches api over HTTPS."),
          bind(api, pg, "sql", "api reads and writes application data in postgres."),
          bind(api, queue, "queue_publish", "api enqueues work instead of blocking a request."),
          bind(worker, queue, "queue_consume", "worker drains jobs."),
          bind(worker, pg, "sql", "worker writes results back to postgres."),
        ],
      });
    },
  },
  {
    id: "static-api",
    name: "Static site + API",
    summary: "A prebuilt frontend served as static files, calling a small API with a database behind it.",
    tags: ["static frontend", "HTTP API", "Postgres", "public route with TLS"],
    manifest(slug) {
      const site = svc("site", "static");
      const api = svc("api", "web", { port: 8080, healthPath: "/health" });
      const pg = res("postgres", "postgres");
      const r = route(`app.${slug}.zenith.app`);
      return manifest({
        services: [site, api],
        resources: [pg],
        routes: [r],
        bindings: [
          bind(r, api, "http", "Public traffic reaches api over HTTPS; api serves the site's data."),
          bind(site, api, "http", "site calls api from the browser; its URL is injected at build time."),
          bind(api, pg, "sql", "api reads and writes application data in postgres."),
        ],
      });
    },
  },
  {
    id: "ai-app",
    name: "AI application",
    summary: "A chat or generation app: web front door, a worker for long-running model calls, Postgres for history, object storage for artifacts and a queue between them.",
    tags: ["web + inference worker", "Postgres + object storage", "queue for long jobs", "public route with TLS"],
    manifest(slug) {
      const web = svc("web", "web", { size: "standard", replicas: 2, port: 3000, healthPath: "/healthz" });
      const worker = svc("inference", "worker", { size: "performance" });
      const pg = res("postgres", "postgres", "standard");
      const bucket = res("artifacts", "object_store", "standard");
      const queue = res("jobs", "queue");
      const r = route(`app.${slug}.zenith.app`);
      return manifest({
        services: [web, worker],
        resources: [pg, bucket, queue],
        routes: [r],
        bindings: [
          bind(r, web, "http", "Public traffic reaches web over HTTPS."),
          bind(web, pg, "sql", "web stores conversations and prompts in postgres."),
          bind(web, queue, "queue_publish", "web queues generation requests so requests never block."),
          bind(web, bucket, "blob", "web serves generated files from artifacts."),
          bind(worker, queue, "queue_consume", "inference picks up generation jobs."),
          bind(worker, pg, "sql", "inference writes results and token usage back."),
          bind(worker, bucket, "blob", "inference uploads generated files to artifacts."),
        ],
      });
    },
  },
  {
    id: "internal-tool",
    name: "Internal tool",
    summary: "One web service and a database. The right size for an admin panel or an ops dashboard.",
    tags: ["single web service", "Postgres", "public route with TLS", "cheapest to run"],
    manifest(slug) {
      const web = svc("app", "web", { port: 3000, healthPath: "/healthz" });
      const pg = res("postgres", "postgres");
      const r = route(`tools.${slug}.zenith.app`);
      return manifest({
        services: [web],
        resources: [pg],
        routes: [r],
        bindings: [bind(r, web, "http", "Public traffic reaches app over HTTPS."), bind(web, pg, "sql", "app reads and writes its data in postgres.")],
      });
    },
  },
  {
    id: "cron-automation",
    name: "Scheduled automation",
    summary: "A job on a schedule, a database to keep state, and email to report what it did. No public surface at all.",
    tags: ["cron job (hourly)", "Postgres", "email reports", "no public route"],
    manifest() {
      const job = svc("job", "cron", { schedule: "0 * * * *" });
      const pg = res("postgres", "postgres", "nano");
      const email = res("mail", "email", "nano");
      return manifest({
        services: [job],
        resources: [pg, email],
        bindings: [bind(job, pg, "sql", "job records each run and its results in postgres."), bind(job, email, "smtp", "job emails a summary when it finishes.")],
      });
    },
  },
  {
    id: "local-resources",
    name: "Local resources starter",
    summary: "A managed S3 bucket and SQS queue—the resources LocalStack can provision and read back here. No simulated app services or public routes.",
    tags: ["S3 bucket", "SQS queue", "LocalStack supported", "no public endpoint"],
    manifest() {
      return manifest({ services: [], resources: [res("assets", "object_store"), res("jobs", "queue")], bindings: [] });
    },
  },
];

export function blueprintCatalog(): Blueprint[] {
  return BLUEPRINT_DEFS.map((def) => {
    const m = def.manifest("your-project");
    return { id: def.id, name: def.name, summary: def.summary, services: m.services.length, resources: m.resources.length, estMonthlyUsd: monthlyCostUsd(m), tags: def.tags };
  });
}

/** The working manifest a blueprint starts a project with; undefined for an unknown id. */
export function blueprintManifest(blueprintId: string, slug: string): Manifest | undefined {
  return BLUEPRINT_DEFS.find((b) => b.id === blueprintId)?.manifest(slug);
}

export const blueprintName = (blueprintId: string): string => BLUEPRINT_DEFS.find((b) => b.id === blueprintId)?.name ?? blueprintId;

/* ----------------------------- action catalog ------------------------------ */

const entry = (id: string, title: string, category: string, risk: ActionCatalogEntry["risk"], requiredRole: ActionCatalogEntry["requiredRole"]): ActionCatalogEntry => ({ id, title, category, risk, requiredRole });

/** The actions people and the Navigator share. If the Navigator can do it, you can do it by hand. */
export const ACTION_CATALOG: ActionCatalogEntry[] = [
  entry("project.create", "Create project", "project", "low", "editor"),
  entry("project.applyBlueprint", "Start from a blueprint", "project", "low", "editor"),
  entry("system.addService", "Add service", "system", "low", "editor"),
  entry("system.addResource", "Add resource", "system", "low", "editor"),
  entry("system.bind", "Connect two nodes", "system", "low", "editor"),
  entry("system.setEnvVar", "Set environment variable", "system", "low", "editor"),
  entry("system.setSecret", "Store secret", "system", "medium", "editor"),
  entry("ops.scaleService", "Scale service", "ops", "low", "editor"),
  entry("ops.restartService", "Restart service", "ops", "medium", "editor"),
  entry("ops.investigate", "Investigate the last failure", "ops", "low", "viewer"),
  entry("deploy.plan", "Plan deploy", "deploy", "low", "viewer"),
  entry("deploy.apply", "Deploy", "deploy", "high", "editor"),
  entry("deploy.approve", "Approve deployment", "deploy", "high", "admin"),
  entry("deploy.cancel", "Cancel deployment", "deploy", "medium", "editor"),
  entry("deploy.rollback", "Roll back", "deploy", "high", "editor"),
  entry("env.create", "Create environment", "environment", "low", "editor"),
  entry("env.setBudget", "Set budget", "environment", "low", "admin"),
  entry("env.updatePolicies", "Update environment policies", "environment", "medium", "admin"),
  entry("security.resolveFinding", "Resolve finding", "security", "medium", "editor"),
  entry("alerts.acknowledge", "Acknowledge alert", "alerts", "low", "editor"),
  entry("alerts.updateRule", "Update alert rule", "alerts", "low", "editor"),
  entry("connection.verify", "Verify connection", "connection", "low", "editor"),
  entry("workspace.setAutonomy", "Set Navigator autonomy", "workspace", "medium", "admin"),
];
