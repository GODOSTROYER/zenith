/** A deployed AWS environment in two workspaces, over PGlite and mocked AWS clients. No cloud is contacted. */
import type { CapabilityGrantClaims, Sql } from "@/lib/controlplane/types";
import type { CredentialBroker, CredentialRequest } from "@/lib/credentials/types";
import type { CloudConnection, Deployment, Environment, Manifest, Member, Project, Revision, Workspace } from "@/lib/domain/types";
import { ARN, fakeAwsSession, node } from "../observability/_fixtures";

export const NOW = Date.parse("2026-12-20T12:00:00.000Z");
export const at = (msAgo: number) => new Date(NOW - msAgo).toISOString();
export const MIN = 60_000;
export const GROUP = "/zenith/zenith-env-a-api";
export const ADA = { id: "u-ada", email: "ada@zenith.test", name: "Ada" };
export const BO = { id: "u-bo", email: "bo@zenith.test", name: "Bo" };

const service = (id: string, name: string, kind: "web" | "worker" = "web") => ({ id, name, kind, source: { type: "image" as const, image: "nginx" }, size: "small" as const, replicas: 2,
  ...(kind === "web" ? { port: 3000 } : {}), env: [], ownership: "managed" as const });
export const manifest = (): Manifest => ({ version: 1, services: [service("svc-api", "api"), service("svc-jobs", "jobs", "worker")], resources: [],
  routes: [{ id: "rt-api", host: "api.test.example", pathPrefix: "/", tls: true, managedDns: true }],
  bindings: [{ id: "bd-api", from: "rt-api", to: "svc-api", capability: "http" }] }) as Manifest;

export function seedProduct() {
  const side = (s: "a" | "b") => ({
    workspace: { id: `ws-${s}`, name: s, slug: s, createdAt: at(99 * MIN) } as Workspace,
    connection: { id: `conn-${s}`, workspaceId: `ws-${s}`, provider: "aws", label: "AWS", region: "us-east-1", status: "healthy", grantedPermissions: [], createdAt: at(99 * MIN) } as CloudConnection,
    project: { id: `p-${s}`, workspaceId: `ws-${s}`, name: s, slug: s, workingManifest: manifest(), createdAt: at(99 * MIN), origin: { type: "blank" } } as Project,
    environment: { id: `env-${s}`, projectId: `p-${s}`, name: "production", class: "production", connectionId: `conn-${s}`, region: "us-east-1", deployedRevisionId: `rev-${s}`,
      policies: { approvalRequired: false, allowStatefulDeletion: false }, baseDomain: "test.example", createdAt: at(99 * MIN) } as unknown as Environment,
    revision: { id: `rev-${s}`, projectId: `p-${s}`, number: 3, manifest: manifest(), message: "r3", author: { type: "user", ...ADA }, createdAt: at(90 * MIN) } as Revision,
    deployment: { id: `dep-${s}`, projectId: `p-${s}`, environmentId: `env-${s}`, revisionId: `rev-${s}`, status: "succeeded", executor: "workflow", operationId: `op-${s}`, steps: [], outputs: [], changeSummary: "",
      estCostDeltaUsd: 0, actor: { type: "user", ...ADA }, createdAt: at(81 * MIN), workflowStartedAt: at(80 * MIN), endedAt: at(70 * MIN) } as Deployment,
  });
  const a = side("a"), b = side("b");
  const pick = <K extends keyof typeof a>(k: K) => [a[k], b[k]];
  const member = (u: typeof ADA, ws: string): Member => ({ ...u, workspaceId: ws, role: "viewer" }) as Member;
  return { workspaces: pick("workspace"), connections: pick("connection"), projects: pick("project"), environments: pick("environment"), revisions: pick("revision"), deployments: pick("deployment"),
    members: [member(ADA, "ws-a"), member(BO, "ws-b")] };
}

type Repos = typeof import("@/lib/controlplane/db")["repos"];
export async function seedPlatform(sql: Sql, repos: Repos) {
  for (const s of ["a", "b"]) {
    const c = await repos.connections.create(sql, { id: `platform-${s}`, workspaceId: `ws-${s}`, legacyConnectionId: `conn-${s}`, createdBy: "test",
      config: { provider: "aws", mode: "oidc_web_identity", accountId: "123456789012", region: "us-east-1", observeRoleArn: "arn:aws:iam::123456789012:role/Observe", deployRoleArn: "arn:aws:iam::123456789012:role/Deploy" } });
    await repos.connections.recordVerification(sql, { workspaceId: `ws-${s}`, id: c.id, ok: true, detail: "Mocked." });
    for (const name of ["api", "jobs"]) {
      const r = await repos.resources.upsertDesired(sql, { workspaceId: `ws-${s}`, projectId: `p-${s}`, environmentId: `env-${s}`,
        node: node(`container_service/${name}`, "container_service", "aws", { specDigest: "0".repeat(64) }) });
      await repos.observations.appendObservation(sql, { workspaceId: `ws-${s}`, resourceId: r.id, observation: { address: `container_service/${name}`, presence: "present", externalId: ARN.ecsService(`zenith-env-${s}-${name}`, name),
        attributes: { memoryMb: { state: "known", value: 512, observedAt: at(5 * MIN) } } as never, native: { logGroupName: `/zenith/zenith-env-${s}-${name}`, ...(name === "api" ? { targetGroupArns: [ARN.tg()] } : {}) },
        observedAt: at(5 * MIN), source: "test", simulated: false } });
    }
    const lb = await repos.resources.upsertDesired(sql, { workspaceId: `ws-${s}`, projectId: `p-${s}`, environmentId: `env-${s}`,
      node: node("load_balancer/public", "load_balancer", "aws", { specDigest: "0".repeat(64) }) });
    await repos.observations.appendObservation(sql, { workspaceId: `ws-${s}`, resourceId: lb.id, observation: { address: "load_balancer/public", presence: "present", externalId: ARN.alb(),
      attributes: {}, native: {}, observedAt: at(5 * MIN), source: "test", simulated: false } });
  }
}

export function fakeCredentials(requests: CredentialRequest[], fail?: () => Error | undefined): CredentialBroker {
  return {
    async withSession(req, fn) {
      requests.push(req);
      const error = fail?.();
      if (error) throw error;
      return fn(fakeAwsSession());
    },
    verifyConnection: async () => ({ ok: true, detail: "test" }),
  };
}
export const claims = (capability: string, scope: { workspaceId: string; projectId: string; environmentId: string }): CapabilityGrantClaims =>
  ({ jti: "j", sub: "u", iss: "zenith", aud: "worker", iat: 0, exp: Math.floor(Date.now() / 1000) + 900, ws: scope.workspaceId, proj: scope.projectId, env: scope.environmentId, cap: capability, op: "read", digest: "0".repeat(64) }) as CapabilityGrantClaims;

export interface FakeEvent { timestamp: number; message: string; logStreamName?: string; eventId?: string }
/** FilterLogEvents as documented: oldest first, inclusive times, `limit` per page, and a token while more remain. */
export function filterLogEvents(groups: Record<string, FakeEvent[]>) {
  return (input: { logGroupName?: string; startTime?: number; endTime?: number; limit?: number; nextToken?: string }) => {
    const all = groups[input.logGroupName ?? ""];
    if (!all) { const e = new Error("no group"); e.name = "ResourceNotFoundException"; throw e; }
    const hits = all.map((e, i) => ({ logStreamName: "ecs/api/0123abcd0123abcd0123abcd0123abcd", eventId: `e${i}`, ...e }))
      .filter((e) => e.timestamp >= input.startTime! && e.timestamp <= input.endTime!).sort((a, b) => a.timestamp - b.timestamp);
    const start = Number(input.nextToken ?? 0), end = start + (input.limit ?? 10_000);
    return { events: hits.slice(start, end), ...(end < hits.length ? { nextToken: String(end) } : {}) };
  };
}

export const PROJECT = "zenith-env-a-build", UUID = "11111111-2222-4333-8444-555555555555";
/** A recorded CodeBuild launch, as the build adapter leaves it. Foreign keys to the operation are off: only this record is read. */
export async function seedLaunch(sql: Sql, o: { side?: "a" | "b"; service?: string; uuid?: string; phase?: "dispatched" | "accepted" | "terminal"; status?: string; finishedAt?: string; accountId?: string } = {}) {
  const { digest } = await import("@/lib/controlplane/digest");
  const s = o.side ?? "a", name = o.service ?? "api", project = `zenith-env-${s}-build`, phase = o.phase ?? "terminal", account = o.accountId ?? "123456789012", h = "a".repeat(64);
  const binding = { workspaceId: `ws-${s}`, operationId: `op-${s}`, environmentId: `env-${s}`, serviceAddress: `container_service/${name}`, serviceSpecDigest: h, pipelineAddress: `build_pipeline/${name}`, pipelineSpecDigest: h,
    accountId: account, region: "us-east-1", projectArn: `arn:aws:codebuild:us-east-1:${account}:project/${project}`, projectName: project, sourceBucket: "zenith-sources", sourceKey: `zenith/env-${s}/${name}/${h}.zip`, sourceDigest: h, settingsDigest: h, executedSettingsDigest: h };
  const accepted = phase !== "dispatched", terminal = phase === "terminal";
  await sql.query("set session_replication_role = replica");
  await sql.query("delete from platform.build_launches where workspace_id = $1 and service_address = $2", [binding.workspaceId, binding.serviceAddress]);
  await sql.query(`insert into platform.build_launches (workspace_id, operation_id, service_address, environment_id, attempt_id, binding, binding_digest, proposal_digest, input_digest, plan_digest, fence_token,
      phase, build_id, request_ids, accepted_at, terminal_status, provider_finished_at, terminal_request_id, observed_at)
    values ($1, $2, $3, $4, 'attempt', $5::text::jsonb, $6, $7, $7, $7, 1, $8, $9, $10::text::jsonb, $11::timestamptz, $12, $13::timestamptz, $14, $13::timestamptz)`,
  [binding.workspaceId, binding.operationId, binding.serviceAddress, binding.environmentId, JSON.stringify(binding), digest(binding), h, phase, accepted ? `${project}:${o.uuid ?? UUID}` : null, accepted ? '["req"]' : null,
    accepted ? at(80 * MIN) : null, terminal ? o.status ?? "FAILED" : null, terminal ? o.finishedAt ?? at(75 * MIN) : null, terminal ? "req" : null]);
  await sql.query("set session_replication_role = origin");
}

/** GetLogEvents as documented: ascending, from the head or the tail, `endTime` excluded, and at either end the same token comes back. */
export function getLogEvents(streams: Record<string, FakeEvent[]>, pageSize = 1000) {
  return (input: { logGroupName?: string; logStreamName?: string; startTime?: number; endTime?: number; limit?: number; nextToken?: string; startFromHead?: boolean }) => {
    const all = streams[`${input.logGroupName} ${input.logStreamName}`];
    if (!all) { const e = new Error("no stream"); e.name = "ResourceNotFoundException"; throw e; }
    const hits = all.filter((e) => e.timestamp >= (input.startTime ?? 0) && e.timestamp < (input.endTime ?? Infinity)), size = Math.min(input.limit ?? 10_000, input.startFromHead ? pageSize : 10_000);
    if (input.nextToken?.startsWith("b/")) { const end = Number(input.nextToken.slice(2)), start = Math.max(0, end - size); return { events: hits.slice(start, end), nextForwardToken: `f/${end}`, nextBackwardToken: `b/${start}` }; }
    const start = input.nextToken ? Number(input.nextToken.slice(2)) : input.startFromHead ? 0 : Math.max(0, hits.length - size), end = Math.min(hits.length, start + size);
    return { events: hits.slice(start, end), nextForwardToken: `f/${end}`, nextBackwardToken: `b/${start}` };
  };
}

/** The same events as `filterLogEvents` serves, read one stream at a time. */
export function streamsOf(groups: Record<string, FakeEvent[]>): Record<string, FakeEvent[]> {
  const out: Record<string, FakeEvent[]> = {};
  for (const [group, events] of Object.entries(groups)) for (const e of [...events].sort((a, b) => a.timestamp - b.timestamp))
    (out[`${group} ${e.logStreamName ?? "ecs/api/0123abcd0123abcd0123abcd0123abcd"}`] ??= []).push(e);
  return out;
}
