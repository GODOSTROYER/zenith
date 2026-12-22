/** Actual product route, role admission + final member re-read. Identifiers, Auth session and local store are fixtures. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { tempDataDir } from "../_support/data-dir";
tempDataDir("github-start-readiness-", {fast:true});
process.env.ZENITH_STORE = "file";
const probe = vi.hoisted(() => ({ user:{id:"person",email:"operator@example.test",name:"Pat"}, authRead:vi.fn(), platform:vi.fn(), boot:vi.fn() }));
vi.mock("@/lib/server/boot",()=>({ensureBoot:probe.boot}));
vi.mock("@/lib/supabase/env",async orig=>({...await orig<typeof import("@/lib/supabase/env")>(), isSupabaseConfigured:()=>true,
  SUPABASE_URL:"http://test.invalid", SUPABASE_PUBLIC_KEY:"synthetic-test"}));
vi.mock("@/lib/supabase/route",()=>({sessionUserFromRequest:async()=>probe.user}));
vi.mock("@supabase/ssr",()=>({createServerClient:()=>({auth:{
  getClaims:async()=>({data:{claims:{sub:probe.user.id,aal:"aal2",exp:(Date.now()/1000)+600,amr:[{method:"totp",timestamp:Date.now()/1000}]}},error:null}),
  getUser:async()=>({data:{user:{id:probe.user.id,email_confirmed_at:"2025-01-01T00:00:00Z",factors:[{factor_type:"totp",status:"verified"}]}},error:null})
}})}));
vi.mock("@/lib/waitlist/enforcement",()=>({requireProductRequestAccess:async()=>undefined}));
vi.mock("@/lib/hosted/access/identity",()=>({verifyRequestIdentity:async()=>{
  probe.authRead(); return {subject:probe.user.id,email:probe.user.email,emailVerified:true};
}}));
vi.mock("@/lib/controlplane/db/open",async orig=>({...await orig<typeof import("@/lib/controlplane/db/open")>(),platformDb:probe.platform}));
import { NextRequest } from "next/server";
import { db, resetDb } from "@/lib/db/store";
import { GET } from "@/app/api/platform/v1/github/import-readiness/route";
const ctx={params:Promise.resolve({})};
const get=(query="workspace=team&principal=person",headers?:HeadersInit)=>GET(new NextRequest("https://zenith.test/api/platform/v1/github/import-readiness?"+query,
 {headers:{"x-zenith-workspace":"team",...headers}}),ctx);
beforeEach(()=>{
  vi.stubEnv("ZENITH_HOSTED_MODE","0"); vi.stubEnv("ZENITH_PLATFORM_ORIGIN","https://zenith.test");
  vi.stubEnv("ZENITH_GITHUB_APP_ID","123"); vi.stubEnv("ZENITH_GITHUB_APP_PRIVATE_KEY_FILE","/not-present/private-test.key");
  vi.stubEnv("ZENITH_GITHUB_APP_CLIENT_ID","syntheticclient"); vi.stubEnv("ZENITH_GITHUB_APP_CLIENT_SECRET_FILE","/not-present/client-secret-fixture");
  probe.authRead.mockReset(); probe.platform.mockReset().mockImplementation(()=>{throw Error("Binding queries are not permitted here");});
  probe.boot.mockReset().mockImplementation(()=>{throw Error("No engine start");});
  vi.stubGlobal("fetch",vi.fn().mockImplementation(async()=>{throw Error("No network in the fixture");}));
  resetDb({workspaces:[{id:"team",name:"Team",slug:"team",createdAt:new Date(0).toISOString()}],
    members:[{...probe.user,workspaceId:"team",role:"admin"}]});
});
afterEach(()=>{expect(fetch).not.toHaveBeenCalled();expect(probe.platform).not.toHaveBeenCalled();expect(probe.boot).not.toHaveBeenCalled();vi.unstubAllGlobals();vi.unstubAllEnvs();});
describe("GitHub import's declaration-only check",()=>{
  it("returns only the actor/workspace and locally declared configuration, without opening secrets, grants, or creating a project",async()=>{
    const before=JSON.stringify(db());const r=await get();
    expect(r.status).toBe(200);expect(r.headers.get("cache-control")).toBe("no-store");
    expect(await r.json()).toEqual({workspaceId:"team",principalId:"person",appConfigured:true});
    expect(JSON.stringify(db())).toBe(before);expect(probe.authRead).toHaveBeenCalledTimes(2);
  });
  it.each([["ZENITH_GITHUB_APP_ID","invalid"],["ZENITH_GITHUB_APP_CLIENT_SECRET_FILE",""],["ZENITH_GITHUB_APP_CLIENT_SECRET_FILE","relative/fixture"],
    ["ZENITH_GITHUB_APP_PRIVATE_KEY_FILE",""],["ZENITH_GITHUB_APP_CLIENT_ID","contains spaces"]])("does not report a broken declaration as configured: %s:%s",async(k,v)=>{
    vi.stubEnv(k,v);const r=await get();expect(r.status).toBe(200);expect(await r.json()).toEqual({workspaceId:"team",principalId:"person",appConfigured:false});
  });
  it("refuses a foreign actor, workspace, extra parameter or browser-agent credential without leaking configuration",async()=>{
    for(const r of [await get("workspace=team&principal=other"),await get("workspace=other&principal=person"),await get("workspace=team&principal=person&bindingId=x"),
       await get("workspace=team&principal=person&principal=person"),await get(undefined,{"x-zenith-actor":"navigator"})]){
      expect(r.status).toBeGreaterThanOrEqual(400);expect(await r.text()).not.toMatch(/appConfigured|private-test|syntheticclient|bindings/);
    }
  });
  it("does not take the first owner seat, convert an invite, or resolve ambiguous duplicate roles as part of a read",async()=>{
    db().members=[];
    db().settings.invites=[{id:"pending",workspaceId:"team",email:probe.user.email,role:"admin",createdBy:"original-owner",createdAt:new Date().toISOString()}];
    const before=JSON.stringify(db());
    const unjoined=await get();expect(unjoined.status).toBe(403);expect(await unjoined.text()).not.toContain("appConfigured");
    expect(JSON.stringify(db())).toBe(before);
    db().members=[{...probe.user,workspaceId:"team",role:"admin"},{...probe.user,workspaceId:"team",role:"viewer"}];
    const duplicate=await get();expect(duplicate.status).toBe(403);expect(await duplicate.text()).not.toContain("appConfigured");
  });
  it("requires actual admin role and withdraws the answer when membership changes during its last read",async()=>{
    db().members[0].role="viewer";const viewer=await get();expect(viewer.status).toBe(403);expect(await viewer.text()).not.toContain("appConfigured");
    db().members[0].role="admin";probe.authRead.mockReset();
    let calls=0;probe.authRead.mockImplementation(()=>{if(++calls===2)db().members[0].role="editor";});
    const changed=await get();expect(changed.status).toBe(403);expect(await changed.text()).not.toContain("appConfigured");
  });
});
