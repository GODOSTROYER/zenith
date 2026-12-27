/**
 * One process of scripts/reviewed-deployment-live.mjs. It runs the product's own
 * code (action, dispatcher, durable relay, operator release) against that
 * rehearsal's disposable stores and prints one JSON line.
 *
 * `--kill=<place>` names the place where this process sends itself SIGKILL:
 *   before:<rpc>[:<step>]  after:<rpc>[:<step>]   around one product-store call
 *   temporal-accepted                             Temporal took the start; nobody was told
 *   start-acknowledged                            the start is recorded; the reservation is not
 * `--stop=<place>` names a place in the same way; the process suspends itself there with SIGSTOP and goes on when the
 *   rehearsal sends SIGCONT, as a frozen host does.
 * `--lose-ack` drops Temporal's answer and every later read by this process.
 */
import assert from "node:assert/strict";

const given = process.argv.slice(2);
const [command, ...args] = given.filter((arg) => !arg.startsWith("--"));
const loseAck = given.includes("--lose-ack");
assert(/^http:\/\/127\.0\.0\.1:/.test(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "") && /@127\.0\.0\.1:/.test(process.env.ZENITH_PLATFORM_DB_URL ?? "")
  && /^127\.0\.0\.1:/.test(process.env.ZENITH_TEMPORAL_ADDRESS ?? ""), "Only scripts/reviewed-deployment-live.mjs starts this, against its own loopback stores.");

const killAt = given.find((arg) => arg.startsWith("--kill="))?.slice("--kill=".length);
/** Once: a resumed process may come past the same place again. */
let stopAt = given.find((arg) => arg.startsWith("--stop="))?.slice("--stop=".length);
const die = async (): Promise<never> => { process.kill(process.pid, "SIGKILL"); return new Promise<never>(() => undefined); };
const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = input instanceof Request ? input.url : String(input);
  const rpc = /\/rpc\/zenith_(\w+)$/.exec(url)?.[1];
  const step = rpc && typeof init?.body === "string" ? (JSON.parse(init.body) as { p_request?: { step?: string } }).p_request?.step : undefined;
  const point = (when: string) => rpc && killAt === `${when}:${rpc}${step ? `:${step}` : ""}`;
  if (point("before")) await die();
  const response = await realFetch(input, init);
  if (point("after")) await die();
  if (stopAt && stopAt === `after:${rpc}${step ? `:${step}` : ""}`) { stopAt = undefined; process.kill(process.pid, "SIGSTOP"); }
  return response;
};

async function main(): Promise<unknown> {
  const [{ setBridgeDepsForTests, bridgeDeps }, { runAction }, { loadSnapshot, pgClient }, { runWithSnapshot }, { flushPendingAsync, q }, { workflowClient }] = await Promise.all([
    import("@/lib/bridge/deps"), import("@/lib/actions/core"), import("@/lib/db/postgres-store"), import("@/lib/db/request-snapshot"), import("@/lib/db/store"), import("@/lib/workflows/client")]);
  await import("@/lib/actions/defs");
  // One fact about a worker and one about a browser, which this rehearsal does not have. Everything else is the default.
  const started = bridgeDeps().workflows.startDeploy;
  setBridgeDepsForTests({
    readiness: async () => ({ provider: "aws", ready: true, checks: [], checkedAt: new Date().toISOString() }),
    browserSession: async (ctx) => ({ method: "browser_session", subject: ctx.actor.id, verifiedAtMs: Date.now() }),
    workflows: { ...bridgeDeps().workflows, startDeploy: async (input, reservation) => {
      const result = await started(input, reservation);
      if (killAt === "start-acknowledged") await die();
      return result;
    } },
  });
  if (killAt === "temporal-accepted" || loseAck) {
    const service = (await workflowClient()).workflowService;
    const send = service.startWorkflowExecution.bind(service);
    const lost = () => Promise.reject(Object.assign(new Error("connection reset"), { code: 14 }));
    service.startWorkflowExecution = (async (request: Parameters<typeof send>[0]) => {
      await send(request);
      if (killAt) await die();
      service.describeWorkflowExecution = lost as unknown as typeof service.describeWorkflowExecution;
      service.getWorkflowExecutionHistory = lost as unknown as typeof service.getWorkflowExecutionHistory;
      return lost();
    }) as unknown as typeof service.startWorkflowExecution;
  }

  const workspaceId = "live-w", projectId = "live-p", environmentId = "live-env";
  const asMember = async <T>(id: string, body: () => Promise<T>): Promise<T> => runWithSnapshot(await loadSnapshot(pgClient(), { id, email: "" }), async () => { const out = await body(); await flushPendingAsync(); return out; });
  const act = (action: string, input: unknown, id = "editor") => asMember(id, async () =>
    (await runAction(action, { workspaceId, projectId, environmentId, actor: { type: "user", id, name: id } }, input, { mode: "execute" })).result);
  switch (command) {
    case "key": {
      const { generateSigningJwk, serializePrivateJwk } = await import("@/lib/credentials");
      return serializePrivateJwk(await generateSigningJwk("EdDSA"));
    }
    // Stored check results only: what verifying the connection would have left behind. No AWS call.
    case "seed-connection": {
      const [{ seedVerifiedConnection }, { platformDb }] = await Promise.all([import("../tests/_support/aws-target"), import("@/lib/controlplane/db")]);
      await seedVerifiedConnection(await platformDb(), workspaceId, args[0]);
      return args[0];
    }
    case "token": {
      const { reviewToken } = await import("@/lib/actions/defs/reviewed-deploy");
      return asMember("editor", async () => reviewToken(q.project(projectId)!, q.environment(environmentId)!));
    }
    case "click": return act("deploy.apply", { reviewedToken: args[0] });
    case "cancel": return act("deploy.cancel", { deploymentId: args[0] });
    case "approve": return act("deploy.approve", { deploymentId: args[0] }, args[1] ?? "admin");
    // The platform page's approval: the ledger alone, nothing is started from here.
    case "approve-operation": return asMember("admin", async () => {
      const broker = await bridgeDeps().broker(), op = (await broker.deps.store.getOperation(workspaceId, args[0]))!;
      return (await broker.approve({ workspaceId, operationId: op.id, proposalDigest: op.proposalDigest, approver: { kind: "user", id: "admin", name: "admin" },
        session: { method: "browser_session", subject: "admin", verifiedAtMs: Date.now() } })).operation.status;
    });
    // An ordinary deployment's proposal whose process stopped before its record learned the operation.
    case "propose-unbound": return asMember(args[1], async () => (await (await bridgeDeps().broker()).propose({
      capability: "deployment.deploy", scope: { workspaceId, projectId, environmentId }, input: { revisionId: args[2], deploymentId: args[0] }, idempotencyKey: `bridge-deploy-${args[0]}`,
    }, { kind: "user", id: args[1], name: args[1] }, { via: "ui" })).operation.id);
    // A teardown that waits for its approval, in the platform ledger alone: no destroy plan and no worker exist here.
    case "propose-teardown": {
      const { platformDb, repos } = await import("@/lib/controlplane/db");
      return (await repos.operations.create(await platformDb(), { workspaceId, principal: { kind: "user", id: "admin", name: "admin" }, status: "awaiting_approval", approvalRequired: true,
        proposal: { capability: "infrastructure.destroy", scope: { workspaceId, projectId, environmentId }, input: { environmentId }, summary: "Teardown", details: [], risk: "high" } })).operation.id;
    }
    case "pass": return (await import("@/lib/bridge/reviewed-pass")).reviewedDeploymentPass();
    case "relay": return (await import("@/lib/controlplane/outbox/temporal")).runIntentRelay({ adoptGraceMs: 0 });
    // Stands in for the execution worker's last write: no worker and no cloud run here.
    case "finish": return (await (await bridgeDeps().broker()).completeExecution({ workspaceId, operationId: args[0], outcome: args[1] as "succeeded" | "failed" })).status;
    case "lapse": return (await (await bridgeDeps().broker()).markUncertain({ workspaceId, operationId: args[0], reason: "The claim lapsed." })).status;
    case "release": {
      const { releaseReservation } = await import("@/lib/ops/reviewed-deployments");
      return releaseReservation({ workspaceId, deploymentId: args[0], note: "rehearsal" }, "operator").then((row) => ({ ok: true, state: row.state }), (error: Error & { status?: number }) => ({ ok: false, status: error.status, error: error.message }));
    }
    default: throw new Error("Unknown step.");
  }
}
main().then((value) => { process.stdout.write(`\nRESULT ${JSON.stringify(value ?? null)}\n`, () => process.exit(0)); },
  (error: unknown) => { process.stderr.write(`${error instanceof Error ? error.stack : String(error)}\n`, () => process.exit(1)); });
