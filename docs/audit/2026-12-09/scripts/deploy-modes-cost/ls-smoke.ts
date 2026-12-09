// Audit variant of scripts/smoke.ts: same in-process runAction path, LocalStack connection.
process.env.ZENITH_FAST = "1";
process.env.ZENITH_DATA = process.env.LS_DATA!;
import fs from "node:fs";
async function main() {
  fs.rmSync(process.env.ZENITH_DATA!, { recursive: true, force: true });
  const { resetDb, db, save, q } = await import("/home/user/zenith/src/lib/db/store");
  const { runAction } = await import("/home/user/zenith/src/lib/actions/core");
  const { registerAllActions } = await import("/home/user/zenith/src/lib/actions/defs");
  const { ensureEngine } = await import("/home/user/zenith/src/lib/engine/engine");
  registerAllActions(); ensureEngine(); resetDb();
  db().workspaces.push({ id: "ws-t", name: "LS", slug: "ls", createdAt: new Date().toISOString() }); save();
  const ctx = { workspaceId: "ws-t", actor: { type: "user" as const, id: "t", name: "Audit" } };
  const conn = await runAction("connection.create", ctx, { provider: "localstack" }, { mode: "execute" });
  console.log("connection.create:", conn.result?.ok, conn.result?.summary, conn.result?.error ?? "");
  const connectionId = db().connections.find((c) => c.provider === "localstack")!.id;
  const created = await runAction("project.applyBlueprint", ctx, { name: "LS App", blueprint: "api-worker" }, { mode: "execute" });
  const projectId = (created.result!.data as { projectId: string }).projectId;
  const env = await runAction("env.create", { ...ctx, projectId }, { name: "staging", class: "staging", connectionId }, { mode: "execute" });
  console.log("env.create:", env.result?.ok, env.result?.error ?? "");
  const environmentId = (env.result!.data as { environmentId: string }).environmentId;
  const ectx = { ...ctx, projectId, environmentId };
  const plan = await runAction("deploy.apply", ectx, {}, { mode: "plan" });
  console.log("PLAN:", JSON.stringify(plan.plan, null, 1).slice(0, 1500));
  const applied = await runAction("deploy.apply", ectx, { message: "localstack audit" }, { mode: "execute" });
  console.log("apply:", applied.result?.ok, applied.result?.summary, applied.result?.error ?? "");
  const depId = (applied.result!.data as { deploymentId: string }).deploymentId;
  const t0 = Date.now(); let d;
  for (;;) { d = q.deployment(depId)!; if (["succeeded","failed","cancelled","rolled_back"].includes(d.status) || Date.now()-t0 > 120000) break; await new Promise(r => setTimeout(r, 200)); }
  console.log("FINAL:", d.status, d.error ?? "");
  for (const s of d.steps) console.log(" step", s.status, "|", s.title, s.error ? "| " + s.error : "");
  for (const o of d.outputs) console.log(" output", o.key, o.value, o.simulated ? "(simulated)" : "");
  console.log(" estCostDeltaUsd", d.estCostDeltaUsd);
  process.exit(0);
}
main().catch((e) => { console.error("EXC", e); process.exit(1); });
