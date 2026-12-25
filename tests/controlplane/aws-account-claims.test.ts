/** One AWS account belongs to one workspace. PGlite checks the rule; only PostgreSQL proves it between independent transactions. No AWS call. */
import { randomInt } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PlatformDbHandle } from "@/lib/controlplane/db";
import * as repos from "@/lib/controlplane/db/repos";
import type { Sql } from "@/lib/controlplane/types";
import type { AwsConnectionConfig } from "@/lib/credentials/types";
import { LANES, PG_URL, newWorkspace, openLane } from "./_support/harness";

const newAccount = () => String(randomInt(100_000_000_000, 999_999_999_999));
const config = (accountId: string, over: Partial<AwsConnectionConfig> = {}): AwsConnectionConfig => ({
  provider: "aws", mode: "aws_assume_role", accountId, region: "us-east-1", externalId: "zenith-0123456789abcdef",
  observeRoleArn: `arn:aws:iam::${accountId}:role/ZenithObserveRole`, deployRoleArn: `arn:aws:iam::${accountId}:role/ZenithDeployRole`, ...over,
} as AwsConnectionConfig);
const connect = (sql: Sql, workspaceId: string, value: AwsConnectionConfig) => repos.connections.create(sql, { workspaceId, config: value, createdBy: "u1" });
const verify = (sql: Sql, workspaceId: string, id: string, ok = true) => repos.connections.recordVerification(sql, { workspaceId, id, ok, detail: "roles checked" });
const holderOf = async (sql: Sql, accountId: string) => (await sql.query<{ workspace_id: string }>("select workspace_id from platform.aws_account_claims where account_id = $1", [accountId])).map((r) => r.workspace_id);

describe.each(LANES)("AWS account claims [$name]", (lane) => {
  let db: PlatformDbHandle, db2: PlatformDbHandle, close: () => Promise<void>;
  beforeAll(async () => { ({ db, db2, close } = await openLane(lane)); }, 120_000);
  afterAll(async () => { await close?.(); });

  it("lets one workspace share its account and refuses every other without naming the holder", async () => {
    const accountId = newAccount(), a = newWorkspace(), b = newWorkspace();
    const [first, second, foreign] = [await connect(db, a, config(accountId)), await connect(db, a, config(accountId, { region: "eu-west-1" })), await connect(db, b, config(accountId))];
    expect(await holderOf(db, accountId)).toEqual([]);
    expect(await verify(db, a, first.id)).toMatchObject({ status: "verified" });
    expect(await verify(db, a, second.id)).toMatchObject({ status: "verified" });
    const refused = (await verify(db, b, foreign.id))!;
    expect(refused).toMatchObject({ status: "failed", verificationDetail: repos.awsAccounts.AWS_ACCOUNT_UNAVAILABLE });
    expect(refused.verifiedAt).toBeUndefined();
    expect(JSON.stringify(refused)).not.toContain(a);
    expect(await holderOf(db, accountId)).toEqual([a]);
    expect(await repos.awsAccounts.usable(db, first)).toBe(true);
    expect(await repos.awsAccounts.usable(db, foreign)).toBe(false);
  });

  it("keeps the account while any connection to it is left, and passes it on after the last is revoked", async () => {
    const accountId = newAccount(), a = newWorkspace(), b = newWorkspace();
    const [first, second, foreign] = [await connect(db, a, config(accountId)), await connect(db, a, config(accountId)), await connect(db, b, config(accountId))];
    await verify(db, a, first.id);
    await verify(db, a, first.id, false); // a failed check does not give the account away
    expect(await verify(db, b, foreign.id)).toMatchObject({ status: "failed" });
    await verify(db, a, second.id);
    await repos.connections.revokeAudited(db, { workspaceId: a, id: first.id, actorId: "u1" });
    expect(await verify(db, b, foreign.id)).toMatchObject({ status: "failed" });
    await repos.connections.revokeAudited(db, { workspaceId: a, id: second.id, actorId: "u1" });
    expect(await verify(db, b, foreign.id)).toMatchObject({ status: "verified" });
    expect(await holderOf(db, accountId)).toEqual([b]);
    const late = await connect(db, a, config(accountId));
    expect(await verify(db, a, late.id)).toMatchObject({ status: "failed" });
  });

  it("does not take an account for a failed check, a pending connection or a runner that only names it", async () => {
    const accountId = newAccount(), a = newWorkspace(), b = newWorkspace();
    const runner = config(accountId, { mode: "runner", runnerId: "run-1" });
    await verify(db, a, (await connect(db, a, config(accountId))).id, false);
    const named = await connect(db, a, runner);
    expect(await verify(db, a, named.id)).toMatchObject({ status: "verified" });
    expect(await holderOf(db, accountId)).toEqual([]);
    expect(await repos.awsAccounts.usable(db, named)).toBe(true);
    // Once a workspace proves access, a runner elsewhere can no longer be used for that account.
    expect(await verify(db, b, (await connect(db, b, config(accountId))).id)).toMatchObject({ status: "verified" });
    expect(await repos.awsAccounts.usable(db, named)).toBe(false);
    expect(await verify(db, a, named.id)).toMatchObject({ status: "failed" });
  });

  it("refuses to promote a rotation for an account that belongs to another workspace", async () => {
    const accountId = newAccount(), a = newWorkspace(), b = newWorkspace();
    const foreign = await connect(db, b, config(accountId));
    const rotation = (await repos.connectionRotations.stage(db, { workspaceId: b, connectionId: foreign.id, createdBy: "u1", candidateConfig: config(accountId, { externalId: "zenith-fedcba9876543210" }) }))!;
    await repos.connectionRotations.recordCandidateVerification(db, { workspaceId: b, id: rotation.id, ok: true });
    await verify(db, a, (await connect(db, a, config(accountId))).id);
    expect(await repos.connectionRotations.promote(db, { workspaceId: b, id: rotation.id, actorId: "u1" })).toEqual({ ok: false, reason: "account_unavailable" });
    expect(await repos.connections.get(db, b, foreign.id)).toMatchObject({ status: "pending_verification" });
  });

  it("counts a connection that was verified before claims were recorded", async () => {
    const accountId = newAccount(), a = newWorkspace(), b = newWorkspace();
    const [old, foreign] = [await connect(db, a, config(accountId)), await connect(db, b, config(accountId))];
    await db.query("update platform.provider_connections set status = 'verified', verified_at = clock_timestamp() where id = $1", [old.id]);
    expect(await repos.awsAccounts.usable(db, old)).toBe(false); // unknown until it is verified again
    expect(await repos.awsAccounts.usable(db, await connect(db, b, config(accountId, { mode: "runner", runnerId: "run-1" })))).toBe(false);
    expect(await verify(db, b, foreign.id)).toMatchObject({ status: "failed" });
    expect(await verify(db, a, old.id)).toMatchObject({ status: "verified" });
    expect(await repos.awsAccounts.usable(db, old)).toBe(true);
  });

  it("gives a contested account to exactly one workspace", async () => {
    for (let round = 0; round < 10; round++) {
      const accountId = newAccount();
      const contenders = await Promise.all(Array.from({ length: 6 }, async (_, i) => {
        const workspaceId = newWorkspace(), handle = i % 2 ? db2 : db;
        return { workspaceId, handle, id: (await connect(handle, workspaceId, config(accountId))).id };
      }));
      const results = await Promise.all(contenders.map((c) => verify(c.handle, c.workspaceId, c.id)));
      const won = contenders.filter((_, i) => results[i]!.status === "verified");
      expect(won).toHaveLength(1);
      expect(await holderOf(db, accountId)).toEqual([won[0].workspaceId]);
      // The same race for an account whose holder has just left.
      await repos.connections.revokeAudited(db, { workspaceId: won[0].workspaceId, id: won[0].id, actorId: "u1" });
      const rest = contenders.filter((c) => c !== won[0]);
      const again = await Promise.all(rest.map((c) => verify(c.handle, c.workspaceId, c.id)));
      expect(again.filter((r) => r!.status === "verified")).toHaveLength(1);
    }
  }, 60_000);
});

describe.skipIf(!PG_URL)("AWS account claims wait for an open transaction [postgres]", () => {
  it("decides only after the competing verification commits or rolls back", async () => {
    const { db, db2, close } = await openLane(LANES.find((l) => l.name === "postgres")!);
    try {
      for (const commits of [true, false]) {
        const accountId = newAccount(), a = newWorkspace(), b = newWorkspace();
        const [first, second] = [await connect(db, a, config(accountId)), await connect(db, b, config(accountId))];
        let settled = false;
        let competing!: Promise<unknown>;
        await db.tx(async (tx) => {
          expect(await verify(tx, a, first.id)).toMatchObject({ status: "verified" });
          competing = verify(db2, b, second.id).finally(() => { settled = true; });
          await new Promise((resolve) => setTimeout(resolve, 300));
          expect(settled).toBe(false);
          if (!commits) throw new Error("roll back");
        }).catch((error: Error) => { if (commits || error.message !== "roll back") throw error; });
        expect(await competing).toMatchObject({ status: commits ? "failed" : "verified" });
        expect(await holderOf(db, accountId)).toEqual([commits ? a : b]);
      }
    } finally { await close(); }
  }, 60_000);
});
