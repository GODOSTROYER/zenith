import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { tempDataDir } from "../_support/data-dir";
import type { Environment, Workspace, Project } from "@/lib/domain/types";
import { importEnvironment } from "@/lib/view/github-import-scope";

// Isolate this scoped read from provider registries, timers or real auth services.
tempDataDir("zenith-import-scope-", {fast:true});
process.env.ZENITH_SERVERLESS = "1";
delete process.env.ZENITH_PLATFORM_DB;
process.env.NEXT_PUBLIC_SUPABASE_URL = "http://127.0.0.1:54321";
process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "test-publishable";
vi.mock("@/lib/supabase/route",()=>({sessionUserFromRequest:async()=>({id:"viewer",name:"Current viewer",email:"viewer@fixture.invalid"})}));
vi.mock("@/lib/server/boot",()=>({ensureBoot:async()=>undefined}));
vi.mock("@/lib/ops/admission",()=>({beginRequest:async()=>({
  traceparent:"00-00000000000000000000000000000001-0000000000000001-01",bindWorkspace:async()=>undefined,
  run:(fn:()=>Promise<unknown>)=>fn(),finish:()=>{},
}),bindRequestWorkspace:async()=>undefined}));
const { emptyManifest } = await import("@/lib/domain/types");
const { resetDb } = await import("@/lib/db/store");
const { GET } = await import("@/app/api/projects/[id]/github-import-scope/route");

function project(id: string, workspaceId: string): Project {
  const m = emptyManifest();
  m.services.push({ id: "svc-other", name: "zz-sibling-name", source: {type:"image", image:"zz-source-image"}, env: [
    {key: "zz-sibling-variable", value: "zz-literal-token"}, {key:"zz-credential-key", secretRef:"zz-vault-handle"}],
    command: "zz-internal-command",
  } as unknown as typeof m.services[number]);
  return {id, workspaceId, name: id, slug: id, workingManifest: m, origin: {type:"blank"}, createdAt:"2026-12-01"};
}
beforeEach(() => resetDb({
  workspaces: [{id:"w1",name:"One",slug:"one"},{id:"w2",name:"Two",slug:"two"}] as Workspace[],
  members: [{id:"viewer",workspaceId:"w1",name:"Current viewer",email:"viewer@fixture.invalid",role:"viewer"}],
  projects: [project("portfolio","w1"),project("sibling","w1"),project("outsider","w2")],
  environments: [
    {id: "env1", projectId: "portfolio", name:"zz-env-name", connectionId:"zz-cloud-account", baseDomain:"zz-tenant-host", target:{region:"zz-aws-region",monthlyUsd:876543}},
    {id:"zz-sibling-env",projectId:"sibling"}, {id:"zz-foreign-env",projectId:"outsider"},
  ] as unknown as Environment[],
}));
function get(id: string) {
  return GET(new NextRequest(`http://localhost/api/projects/${id}/github-import-scope`),{params:Promise.resolve({id})});
}
describe("focused GitHub import project wire",()=>{
  it("serializes only the selected project identity, allowed environment IDs and caller role",async()=>{
    const res = await get("portfolio"); expect(res.status).toBe(200);
    const wire = await res.text();
    expect(wire).not.toContain("zz-"); expect(wire).not.toContain("876543");
    expect(JSON.parse(wire)).toEqual({project:{id:"portfolio",slug:"portfolio",name:"portfolio",workspaceId:"w1"},environmentIds:["env1"],role:"viewer",authConfigured:true});
    expect(res.headers.get("cache-control")).toContain("no-store");
  });
  it("does not return another workspace's project",async()=>{expect((await get("outsider")).status).toBe(404);});
  it("accepts only environment breadcrumbs for this project",()=>{
    expect(importEnvironment(["a","b"],"b","a")).toBe("b");expect(importEnvironment(["a","b"],"foreign","b")).toBe("b");
    expect(importEnvironment(["a","b"],"foreign","foreign")).toBe("a");expect(importEnvironment([],null,null)).toBe("");
  });
});
