/** Deploy routing for an AWS connection whose permission check says it cannot deploy. PGlite and a scripted verifier; no cloud. */
import { afterAll, beforeAll, expect, it } from "vitest";
import type { PlatformDbHandle } from "@/lib/controlplane/db";
import { tempDataDir } from "../_support/data-dir";
tempDataDir("zenith-review2-connection-", { fast: true });
const { ctx, seed } = await import("./support");
const { db, q } = await import("@/lib/db/store");
const { runAction } = await import("@/lib/actions/core");
const { ensureEngine } = await import("@/lib/engine/engine");
const { openPlatformDb, repos } = await import("@/lib/controlplane/db");
const { setBridgeDepsForTests } = await import("@/lib/bridge/deps");
const { executionRoute } = await import("@/lib/bridge/deploy");
const { deployPermissionsPassed } = await import("../credentials/helpers");
await import("@/lib/actions/defs");

process.env.ZENITH_OIDC_ISSUER = "https://zenith.test/api/oidc";
let sql: PlatformDbHandle;
let permissions = deployPermissionsPassed;
beforeAll(async () => {
  ensureEngine();
  seed();
  sql = await openPlatformDb({ kind: "pglite" });
  setBridgeDepsForTests({
    connectionSql: async () => sql,
    credentialBroker: async () => ({ verifyConnection: async (_id, opts) => ({ ok: true, detail: "Synthetic.", ...(opts.role === "deploy" ? { permissions } : {}) }) }),
    readiness: async (provider) => ({ provider, ready: true, checks: [], checkedAt: new Date().toISOString() }),
    platformConnection: async (workspaceId, id) => repos.connections.get(sql, workspaceId, id),
  });
});
afterAll(async () => { setBridgeDepsForTests(null); await sql.close(); });
const exec = async (action: string, input: unknown) => (await runAction(action, ctx, input, { mode: "execute" })).result!;

it("does not route a deployment through a connection Zenith reported as unable to deploy", async () => {
  const created = await exec("connection.createAws", { accountId: "123456789012", region: "us-east-1", observeRoleArn: "arn:aws:iam::123456789012:role/ZenithObserve", deployRoleArn: "arn:aws:iam::123456789012:role/ZenithDeploy" });
  expect(created.ok, created.error).toBe(true);
  const connectionId = (created.data as { connectionId: string }).connectionId;
  db().environments[0].connectionId = connectionId;
  expect((await exec("connection.verifyAws", { connectionId })).ok).toBe(true);
  expect((await executionRoute(db().environments[0])).kind).toBe("workflow");

  permissions = { ...deployPermissionsPassed, outcome: "failed", missing: [{ action: "ecs:UpdateService", via: ["aws_ecs_service"] }] };
  const verified = await exec("connection.verifyAws", { connectionId });
  expect(verified.data).toMatchObject({ canDeploy: false });
  expect(q.connection(connectionId)!.status).toBe("degraded");
  expect((await executionRoute(db().environments[0])).kind).not.toBe("workflow");
});
