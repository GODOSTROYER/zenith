/** Actual terminal HTTP handler projection; synthetic browser identity and records only. */
import { afterEach, describe, expect, it, vi } from "vitest";
import type { NextRequest } from "next/server";

const local = vi.hoisted(() => ({role:vi.fn(),read:vi.fn(),sql:vi.fn()}));
vi.mock("@/app/api/platform/v1/_lib/http",()=>({platformRoute:(fn:unknown)=>fn}));
vi.mock("@/app/api/platform/v1/_lib/browser",()=>({assertBrowserSession:async()=>({workspaceId:"w",principal:{kind:"user",id:"person"}})}));
vi.mock("@/lib/capabilities/current-product-roles",()=>({currentProductRoleResolver:()=>({resolve:local.role})}));
vi.mock("@/lib/beta/aws-target-preflight",()=>({readAwsTargetPreflight:local.read}));
vi.mock("@/lib/controlplane/db/open",()=>({platformDb:local.sql,platformDbConfigFromEnv:()=>({kind:"pglite"})}));
vi.mock("@/lib/server/workspace",()=>({requireWorkspace:()=>({id:"w"})}));
vi.mock("@/lib/db/store",()=>({db:()=>({projects:[{id:"p",workspaceId:"w"}],environments:[{id:"e",projectId:"p",region:"ap-south-1",
  connectionId:"c",managementMode:"zenith_managed",target:{provider:"aws",region:"ap-south-1"}}],connections:[{id:"c",workspaceId:"w",
  region:"ap-south-1",provider:"aws",status:"healthy",platformConnectionId:"platform-c"}]})}));
import {GET} from "@/app/api/platform/v1/environments/[id]/aws-target-preflight/route";
const get=GET as unknown as (request:NextRequest,params:{id:string})=>Promise<{body:Record<string,unknown>}>;
afterEach(()=>{vi.useRealTimers();vi.unstubAllEnvs();vi.resetAllMocks();});

describe("ownership result expiry across the final current authorization read",()=>{
  it.each([-1,0,200])("rewinds no validity when the second access read finishes at expiry plus %d ms",async(delta)=>{
    vi.stubEnv("ZENITH_BETA_PROFILE","aws-private");
    vi.useFakeTimers({toFake:["Date"]});
    const expiry=Date.parse("2026-12-22T12:05:00.000Z"),checked=expiry-1000;
    vi.setSystemTime(checked);
    const initial={ownership:"customer-owned",identity:"matched_records",reason:"identity_only_not_deployable",dispatchEnabled:false,
      checkedAt:new Date(checked).toISOString(),validUntil:new Date(expiry).toISOString()};
    local.read.mockResolvedValue(initial);
    let calls=0; local.role.mockImplementation(async()=>{if(++calls===2)vi.setSystemTime(expiry+delta);return {role:"admin"};});
    const {body}=await get({headers:new Headers(),nextUrl:new URL("https://local.test/api/platform/v1/environments/e/aws-target-preflight")} as NextRequest,{id:"e"});
    expect(calls).toBe(2); expect(local.read).toHaveBeenCalledTimes(1); expect(local.sql).not.toHaveBeenCalled();
    expect(body.dispatchEnabled).toBe(false);
    if(delta<0)expect(body).toMatchObject(initial);
    else{
      expect(body).toMatchObject({identity:"unconfirmed",ownership:"customer-owned",reason:"current_ownership_evidence_required",
        checkedAt:new Date(expiry+delta).toISOString()});
      expect(body).not.toHaveProperty("validUntil");
    }
  });
});
