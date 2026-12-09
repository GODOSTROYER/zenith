/**
 * What each deployment step says and produces — the sandbox provider's log
 * lines and outputs (src/lib/providers/sandbox/provider.ts), as pure functions.
 * The live engine paces them out; seeded history replays the same script, so a
 * deployment from last week reads exactly like one that just ran.
 */
import type { DeploymentPhase, Environment, Manifest, Output } from "@/lib/types";

import { exposed } from "./diff";
import { SIZE_SPECS } from "./pricing";
import { fnv1a, hex, jitter } from "./prng";

export type ScriptLine = [line: string, stream: "info" | "provider"];

export interface StepScript {
  lines: ScriptLine[];
  outputs: Output[];
}

export interface StepContext {
  deploymentId: string;
  revisionId: string;
  revisionNumber: number;
  env: Environment;
  manifest: Manifest;
  step: { phase: DeploymentPhase; targetId: string };
  /** the step ends in failure: its script stops where the failure happened */
  failed?: boolean;
}

/** The address a service is given in an environment. */
export const serviceUrl = (env: Environment, serviceName: string): string => `https://${serviceName}.${env.baseDomain}`;

const resourceHost = (env: Environment, resourceName: string): string => `${resourceName}.internal.${env.baseDomain}`;

function connectionString(env: Environment, kind: string, name: string): string {
  const host = resourceHost(env, name);
  if (kind === "postgres") return `postgres://${host}:5432/${name.replace(/-/g, "_")}`;
  if (kind === "redis") return `redis://${host}:6379`;
  return `https://${host}`;
}

export function stepScript(c: StepContext): StepScript {
  const { env, manifest: m, step } = c;
  const service = m.services.find((s) => s.id === step.targetId);
  const resource = m.resources.find((r) => r.id === step.targetId);
  const route = m.routes.find((r) => r.id === step.targetId);
  const lines: ScriptLine[] = [];
  const outputs: Output[] = [];

  if (step.phase === "prepare" && !service) {
    lines.push(
      [`graph: ${m.services.length} services, ${m.resources.length} resources, ${m.routes.length} routes`, "provider"],
      [`graph: ${m.bindings.length} bindings resolved, no cycles`, "provider"],
      [`revision r${c.revisionNumber} locked for ${env.name} (${env.region})`, "info"],
    );
    return { lines, outputs };
  }

  if (step.phase === "prepare" && service) {
    const seed = `${service.id}:${c.revisionId}`;
    const digest = `sha256:${hex(seed)}${hex(service.name)}`;
    if (service.source.type === "image") {
      const layers = jitter(`layers:${seed}`, 4, 16);
      const cached = jitter(`cached:${seed}`, 0, layers);
      const mb = (jitter(`bytes:${seed}`, 900, 240_000) / 1000).toFixed(1);
      lines.push([`pull ${service.source.image}`, "provider"], [`layers: ${cached} cached, ${layers - cached} downloaded (${mb} MB)`, "provider"], [`digest ${digest}`, "provider"]);
    } else {
      const total = jitter(`steps:${seed}`, 4, 9);
      lines.push(
        [`builder: sandbox-buildkit v0.14 (${SIZE_SPECS[service.size].vcpu} vCPU)`, "provider"],
        [`step 1/${total} detect runtime`, "provider"],
        [`step ${Math.max(2, Math.round(total / 2))}/${total} install dependencies`, "provider"],
        [`step ${total}/${total} export image`, "provider"],
        [`digest ${digest}`, "provider"],
      );
    }
    lines.push([`Image for ${service.name} is ready.`, "info"]);
    return { lines, outputs };
  }

  if (step.phase === "provision" && resource) {
    if (resource.ownership !== "managed") {
      lines.push(
        [`probe ${resource.kind} ref=${resource.externalRef ?? "unset"} — simulated`, "provider"],
        [`no check performed: the sandbox has no credentials for ${resource.name} and contacted nothing`, "provider"],
        [`${resource.name} is referenced, not managed — Zenith reads it and never mutates it.`, "info"],
      );
      return { lines, outputs };
    }
    const port = resource.kind === "postgres" ? 5432 : resource.kind === "redis" ? 6379 : 443;
    const attempts = jitter(`attempts:${resource.id}:${c.deploymentId}`, 1, 3);
    lines.push(
      [`allocate ${resource.kind}/${resource.size} in ${env.region}`, "provider"],
      [attempts === 1 ? "waiting for endpoint (ready on first attempt)" : `waiting for endpoint (ready on attempt ${attempts} of ${attempts})`, "provider"],
      [`endpoint ${resourceHost(env, resource.name)}:${port} ready`, "provider"],
      ["snapshot policy: daily, 7 day retention (simulated)", "provider"],
    );
    outputs.push({ key: `conn:${resource.id}`, label: resource.name, value: connectionString(env, resource.kind, resource.name), kind: "connection", targetId: resource.id, simulated: true });
    return { lines, outputs };
  }

  if (step.phase === "provision" && route) {
    if (route.tls)
      lines.push(
        [`edge: claim host ${route.host}`, "provider"],
        ["acme: order placed, dns-01 challenge", "provider"],
        ["acme: certificate issued, 90 day validity (simulated)", "provider"],
        [`edge: listener :443 → ${route.pathPrefix}`, "provider"],
      );
    else
      lines.push(
        [`edge: claim host ${route.host}`, "provider"],
        [`edge: listener :80 → ${route.pathPrefix} (plaintext)`, "provider"],
        [`${route.host} serves plaintext HTTP. Enable TLS on the route to encrypt traffic.`, "info"],
      );
    outputs.push({ key: `host:${route.id}`, label: "Public address", value: route.host, kind: "hostname", targetId: route.id, simulated: true });
    return { lines, outputs };
  }

  if (step.phase === "release" && service) {
    const spec = SIZE_SPECS[service.size];
    lines.push([`rollout ${service.name}: surge 1, maxUnavailable 0`, "provider"], [`scheduling ${service.replicas} replica(s) @ ${spec.vcpu} vCPU / ${spec.memoryMb} MB`, "provider"]);
    for (const e of service.env)
      if (e.secretRef) lines.push([`inject ${e.key} ← ${e.secretRef} (from the Zenith secret store)`, "provider"]);
    lines.push([`replica 1/${Math.max(1, service.replicas)} started`, "provider"]);
    if (c.failed) {
      lines.push(["replica 1 exited (code 1) — restarting", "provider"], ["replica 1 exited (code 1) — CrashLoopBackOff", "provider"]);
      return { lines, outputs };
    }
    if (service.replicas > 1) lines.push([`replica ${service.replicas}/${service.replicas} started`, "provider"]);
    lines.push(["traffic shifted to the new revision", "provider"]);
    if (exposed(service)) {
      const url = serviceUrl(env, service.name);
      outputs.push({ key: `url:${service.id}`, label: service.name, value: url, kind: "url", targetId: service.id, simulated: true });
      lines.push([`${service.name} is reachable at ${url} (simulated).`, "info"]);
    }
    return { lines, outputs };
  }

  if (step.phase === "verify" && service) {
    const path = service.healthPath ?? "/";
    const latency = 8 + (fnv1a(`${service.id}:${c.deploymentId}`) % 90);
    const replicas = Math.max(1, service.replicas);
    lines.push([`probe GET ${path} → 200 in ${latency}ms`, "provider"], [`probe GET ${path} → 200 in ${latency + 3}ms`, "provider"], [`${replicas}/${replicas} replicas ready`, "provider"]);
    return { lines, outputs };
  }

  // verify, whole system
  const ready = m.services.filter((s) => s.ownership === "managed").length;
  lines.push(
    [`summary: ${ready} service(s) ready, ${m.resources.length} resource(s) healthy`, "provider"],
    [`edge: ${m.routes.length} route(s) serving`, "provider"],
    ["Simulated deployment complete — this is the Zenith Sandbox, not real cloud infrastructure.", "info"],
  );
  return { lines, outputs };
}
