import { describe, expect, it } from "vitest";
import {
  environmentSecretScopeKey, readEnvironmentSecretStatus, type EnvironmentSecretReadContext,
  type EnvironmentSecretScope, type EnvironmentSecretSource, type EnvironmentSecretStatusWire,
} from "@/lib/view/environment-secret-status";

const now = Date.UTC(2026, 11, 22, 12);
const iso = (ms: number) => new Date(ms).toISOString();
const scope: EnvironmentSecretScope = {
  workspaceId: "ws-studio", principalId: "a1b2c3d4-a1b2-47cd-95ef-0123456789ab",
  projectId: "project-a", environmentId: "env-staging", serviceId: `git-${"a".repeat(32)}`, key: "DATABASE_URL",
};
const admin: EnvironmentSecretReadContext = { scope, epoch: 7, workspaceRole: "admin", access: "scoped-read" };
const base: EnvironmentSecretStatusWire = { format: "zenith.environment-secret.metadata.v1", scope,
  checkedAt: iso(now), validUntil: iso(now + 120_000), source: { state: "not-enrolled" },
  legacy: "project-shared-reference", delivery: "not-established", effect: "none" };
const stored: EnvironmentSecretSource = { state: "active", generation: 3, updatedAt: iso(now - 5000) };
const neutral = { kind: "unavailable" };
const read = (raw: unknown = base, ctx: EnvironmentSecretReadContext | null = admin, epoch = 7, clock = now) =>
  readEnvironmentSecretStatus(ctx, epoch, raw, clock);

describe("one source-slot metadata read, never delivery or value authority", () => {
  it("requires an exact successful slot read to report absence; a shared reference is a separate draft fact", () => {
    expect(read()).toEqual({kind: "observed", scopeKey: environmentSecretScopeKey(admin), key: scope.key,
      checkedAt: base.checkedAt, validUntil: base.validUntil, source: {state: "not-enrolled"},
      legacy: "project-shared-reference", delivery: "not-established", effect: "none"});
    for (const x of [null, {}, [], {configured: false, secrets: []}, {ok: false, status: 404}]) expect(read(x)).toEqual(neutral);
  });
  it.each(["active", "retired", "requires-reenrollment"] as const)("scopes %s to a source-slot change, not an uploaded or delivered provider version", state => {
    for (const legacy of ["project-shared-reference", "other-reference", "not-referenced", "not-checked"] as const) {
      const source = {...stored, state};
      expect(read({...base, source, legacy})).toMatchObject({kind: "observed", source, legacy, delivery: "not-established", effect: "none"});
    }
  });
  it.each(["viewer", "editor", null] as const)("refuses role %s even with a stale read grant and real body", workspaceRole => {
    const ctx = {...admin, workspaceRole};
    expect(environmentSecretScopeKey(ctx)).toBeNull(); expect(read(base, ctx)).toEqual(neutral);
  });
  it("refuses a role alone, missing context, reused epoch or principal transfer", () => {
    expect(read(base, null)).toEqual(neutral);
    expect(read(base, {...admin, access: "unconfirmed"})).toEqual(neutral);
    // A->B->A can otherwise match every id. The request-start epoch is captured independently.
    expect(read(base, {...admin, epoch: 9})).toEqual(neutral);
    expect(environmentSecretScopeKey({...admin, epoch: 9})).not.toBe(environmentSecretScopeKey(admin));
    expect(read(base, {...admin, epoch: 9}, 9)).toMatchObject({kind: "observed"});
    for (const epoch of [-1, -0, 0.5, NaN, Infinity, 2 ** 54]) expect(environmentSecretScopeKey({...admin, epoch})).toBeNull();
  });
  it.each(["workspaceId","principalId","projectId","environmentId","serviceId","key"] as const)("rejects %s disagreement and erases earlier metadata", field => {
    const different = {...scope, [field]: field === "key" ? "POSTGRES_URL" : "another-id"};
    expect(read({...base, scope: different, source: stored})).toEqual(neutral);
    expect(read({...base, source: stored}, {...admin, scope: different})).toEqual(neutral);
    expect(environmentSecretScopeKey({...admin,scope:different})).not.toBe(environmentSecretScopeKey(admin));
  });
  it("accepts an independently matched genuinely absent sibling slot, not its predecessor's stored value", () => {
    const sibling = {...scope, environmentId: "env-production"};
    const ctx = {...admin, scope: sibling, epoch: 8};
    expect(read({...base, source: stored},ctx,8)).toEqual(neutral);
    expect(read({...base, scope:sibling},ctx,8)).toMatchObject({kind:"observed",source:{state:"not-enrolled"}});
  });
  it("accepts exactly the bounded interval; rejects future, expired, invalid or misordered evidence", () => {
    expect(read(base,admin,7,now+119_999)).toMatchObject({kind:"observed"});
    expect(read(base,admin,7,now+120_000)).toEqual(neutral);
    for (const clock of [now-1, NaN, Infinity, 0.4]) expect(read(base,admin,7,clock)).toEqual(neutral);
    for (const pair of [
      {checkedAt:"2026-02-30T00:00:00.000Z"}, {checkedAt:"2026-12-22T12:00:00+00:00"},
      {validUntil:iso(now)}, {validUntil:iso(now-1)}, {validUntil:iso(now+120_001)},
      {validUntil:"malformed"}, {source:{...stored,updatedAt:iso(now+1)}},
    ]) expect(read({...base,...pair})).toEqual(neutral);
  });
  it("requires exact public variants, finite positive generations and names, not native locators/values", () => {
    for (const source of [
      {state:"stored"}, {state:"active"}, {state:"active",generation:1}, {state:"not-enrolled",generation:0},
      {...stored, state:"rotated"}, {...stored,generation:0}, {...stored,generation:NaN}, {...stored,generation:2**31},
      {...stored,generation:"1"}, {...stored,versionId:"test-private-version"}, {...stored,value:"dummy-placeholder"},
    ]) expect(read({...base,source})).toEqual(neutral);
    expect(read({...base,scope:{...scope,ref:"private-identifier"}})).toEqual(neutral);
    for(const key of ["lowercase","PRIVATE=placeholder","AKIA"+"A".repeat(16),"A9".repeat(20),"AWS_SECRET_ACCESS_KEY","NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY"]){
      const s = {...scope,key}; expect(read({...base,scope:s},{...admin,scope:s})).toEqual(neutral);
    }
    for (const v of [{format:"v2"}, {delivery:"verified"}, {targetVersion:"not-for-browser"}, {effect:"deployed"},
      {legacy:"vault:project/service/PRIVATE"}, {authorized:true}]) expect(read({...base,...v})).toEqual(neutral);
  });
  it("does not read a getter or retain hidden input on the returned public object", () => {
    let hits=0; const hidden={...base};
    Object.defineProperty(hidden,"detail",{enumerable:false,value:"must-not-be-echoed"});
    expect(read(hidden)).toEqual(neutral);
    const withGetter={...base};Object.defineProperty(withGetter,"source",{enumerable:true,get(){hits++;return stored;}});
    expect(read(withGetter)).toEqual(neutral);expect(hits).toBe(0);
    const good=read({...base,source:stored});expect(good.kind).toBe("observed");if(good.kind!=="observed")return;
    expect(Object.keys(good).sort()).toEqual(["kind","scopeKey","key","checkedAt","validUntil","source","legacy","delivery","effect"].sort());
    expect(good.source).not.toBe(stored);
  });
});
