import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { readAwsTargetPreflight, type SelectedAwsEnvironment } from "@/lib/beta/aws-target-preflight";
import { openPlatformDb, type PlatformDbHandle } from "@/lib/controlplane/db";

let sql: PlatformDbHandle;
beforeAll(async () => {
  sql = await openPlatformDb({ kind: "pglite", migrate: true });
  // Three fixture-controlled sources; no tables, grants or writes are installed by the product GET.
  await sql.exec(`
    create table fixture_policy(data jsonb not null);
    create table fixture_reviews(ws text not null, p text not null, e text not null, conn text not null, target jsonb not null, valid_until timestamptz not null);
    create table fixture_bindings(ws text not null, p text not null, e text not null, conn text not null, state text not null, target jsonb not null);
    create view platform.aws_beta_target_preflight_v1 as
      select r.ws as workspace_id,r.p as project_id,r.e as environment_id,r.conn as platform_connection_id,
        policy.data as policy,r.target as reviewed_target,jsonb_build_object('state',b.state,'target',b.target) as current_binding,r.valid_until
      from fixture_reviews r join fixture_bindings b using(ws,p,e,conn) cross join fixture_policy policy;
  `);
  await sql.query("insert into fixture_policy values ($1::jsonb)", [JSON.stringify({
    region: "ap-south-1", controlPlaneAccountId: "111111111111", managedWorkloadAccountId: "222222222222", managedTargetId: "zenith-target",
  })]);
});
afterAll(async () => { await sql?.close(); });

async function setup(ws: string, mode: "fully_managed" | "zenith_managed") {
  const scope = { workspaceId: ws, projectId: "p", environmentId: "e" };
  const id = "connection-" + ws, region = "ap-south-1", managed = mode === "fully_managed";
  const accountId = managed ? "222222222222" : "333333333333";
  const selection: SelectedAwsEnvironment = { scope, managementMode: mode, region, target: { provider: "aws", region },
    connection: { id: "local-" + id, platformId: id, provider: "aws", region, revoked: false } };
  const target = { ...scope, region, accountId, bindingVersion: 1,
    ...(managed ? { kind: "zenith-managed", managedTargetId: "zenith-target" } : { kind: "customer-owned", connectionId: id }) };
  await sql.query(`insert into platform.provider_connections(id,workspace_id,provider,mode,config,status,verified_at,created_by)
    values($1,$2,'aws','aws_assume_role',$3::jsonb,'verified',now(),'fixture')`, [id, ws, JSON.stringify({
    provider: "aws", mode: "aws_assume_role", accountId, region,
  })]);
  await sql.query("insert into fixture_reviews values($1,'p','e',$2,$3::jsonb,now()+interval '1 hour')", [ws, id, JSON.stringify(target)]);
  await sql.query("insert into fixture_bindings values($1,'p','e',$2,'active',$3::jsonb)", [ws, id, JSON.stringify(target)]);
  return { id, selection };
}
describe("product AWS preflight: read-only, identifiers redacted, dispatch remains closed", () => {
  it.each(["fully_managed", "zenith_managed"] as const)("matches scoped evidence for %s but never marks the environment deployable", async mode => {
    const { selection } = await setup("ws-" + mode, mode);
    const report = await readAwsTargetPreflight(selection, async () => sql);
    expect(report).toEqual({ ownership: mode === "fully_managed" ? "zenith-managed" : "customer-owned", identity: "matched_records", reason: "identity_only_not_deployable", dispatchEnabled: false });
    const wrong = await readAwsTargetPreflight({ ...selection, scope: { ...selection.scope, projectId: "different-project" } }, async () => sql);
    expect(wrong).toMatchObject({ identity: "unconfirmed", reason: "current_ownership_evidence_required", dispatchEnabled: false });
  });
  it("distinguishes a legacy managed runtime, manual mode, missing evidence, and an AWS role that is not currently verified", async () => {
    const never = vi.fn(() => Promise.reject(new Error("no store access expected")));
    const { selection, id } = await setup("preconditions", "fully_managed");
    const conn = selection.connection!;
    expect((await readAwsTargetPreflight({ ...selection, connection: { ...conn, provider: "zenith" } }, never)).reason).toBe("managed_aws_runtime_not_bound");
    expect((await readAwsTargetPreflight({ ...selection, managementMode: "manual" }, never)).reason).toBe("choose_aws_ownership");
    expect((await readAwsTargetPreflight({ ...selection, target: undefined }, never)).reason).toBe("explicit_aws_region_required");
    expect(never).not.toHaveBeenCalled();
    expect((await readAwsTargetPreflight(selection, async () => null)).reason).toBe("ownership_evidence_unavailable");
    await sql.query("update platform.provider_connections set status='revoked',revoked_at=now() where id=$1", [id]);
    expect((await readAwsTargetPreflight(selection, async () => sql)).reason).toBe("verified_aws_connection_required");
  });
  it("fails closed on stale, duplicate, divergent, downgraded, or absent backing records", async () => {
    const { selection, id } = await setup("record-state", "zenith_managed");
    const ws = selection.scope.workspaceId;
    const report = () => readAwsTargetPreflight(selection, async () => sql);
    await sql.query("update fixture_bindings set target=jsonb_set(target,'{bindingVersion}','2') where ws=$1", [ws]);
    expect((await report()).reason).toBe("binding_mismatch");
    await sql.query("update fixture_bindings set target=jsonb_set(target,'{bindingVersion}','1'),state='revoked' where ws=$1", [ws]);
    expect((await report()).reason).toBe("binding_unavailable");
    await sql.query("update fixture_bindings set state='active' where ws=$1", [ws]);
    await sql.query("update platform.provider_connections set config=jsonb_set(config,'{accountId}','\"444444444444\"') where id=$1", [id]);
    expect((await report()).reason).toBe("environment_binding_mismatch");
    await sql.query("insert into fixture_reviews select * from fixture_reviews where ws=$1", [ws]);
    expect((await report()).reason).toBe("ambiguous_ownership_evidence");
    await sql.query("update fixture_reviews set valid_until=now()-interval '1 minute' where ws=$1", [ws]);
    expect((await report()).reason).toBe("current_ownership_evidence_required");
  });
});
