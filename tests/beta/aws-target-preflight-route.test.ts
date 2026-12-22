/** Handler-level scope tests; browser identity and the product store are injected, not live. */
import type { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
const seam = vi.hoisted(() => ({
  session: vi.fn(), role: vi.fn(), selectWorkspace: vi.fn(), data: vi.fn(), sql: vi.fn(),
}));
vi.mock("@/app/api/platform/v1/_lib/http", () => ({ platformRoute: (handler: unknown) => handler }));
vi.mock("@/app/api/platform/v1/_lib/browser", () => ({ assertBrowserSession: seam.session }));
vi.mock("@/lib/capabilities/current-product-roles", () => ({ currentProductRoleResolver: () => ({ resolve: seam.role }) }));
vi.mock("@/lib/server/workspace", () => ({ requireWorkspace: seam.selectWorkspace }));
vi.mock("@/lib/db/store", () => ({ db: seam.data }));
vi.mock("@/lib/controlplane/db/open", () => ({ platformDb: seam.sql, platformDbConfigFromEnv: () => ({ kind: "postgres" }) }));
import { GET } from "@/app/api/platform/v1/environments/[id]/aws-target-preflight/route";
import { afterEach } from "vitest";
const run = GET as unknown as (request: NextRequest, params: { id: string }) => Promise<{ body: unknown }>;
const request = {} as NextRequest;
const records = {
  projects: [{ id: "p", workspaceId: "w" }, { id: "p-other", workspaceId: "foreign" }],
  environments: [
    { id: "e", projectId: "p", connectionId: "c", managementMode: "fully_managed", region: "ap-south-1" },
    { id: "e-other", projectId: "p-other", connectionId: "c", region: "ap-south-1" },
  ],
  connections: [{ id: "c", workspaceId: "w", provider: "zenith", region: "ap-south-1", status: "healthy" }],
};
beforeEach(() => {
  vi.resetAllMocks(); vi.stubEnv("ZENITH_BETA_PROFILE", "aws-private");
  seam.session.mockResolvedValue({ principal: { kind: "user", id: "alice" }, workspaceId: "w" });
  seam.selectWorkspace.mockReturnValue({ id: "w" });
  seam.role.mockResolvedValue({ role: "admin" }); seam.data.mockReturnValue(records);
});
afterEach(() => vi.unstubAllEnvs());
describe("authenticated AWS ownership read handler", () => {
  it("requires a browser identity before reading scopes or evidence", async () => {
    seam.session.mockRejectedValueOnce(new Error("signed out"));
    await expect(run(request, { id: "e" })).rejects.toThrow("signed out");
    expect(seam.session).toHaveBeenCalledExactlyOnceWith(request, { mutation: false });
    expect(seam.data).not.toHaveBeenCalled(); expect(seam.sql).not.toHaveBeenCalled();
  });
  it.each(["viewer", "editor", "none"])("refuses role %s before inspecting the environment", async role => {
    seam.role.mockResolvedValue({ role });
    await expect(run(request, { id: "e" })).rejects.toMatchObject({ code: role === "none" ? "not_found" : "role_insufficient" });
    expect(seam.data).not.toHaveBeenCalled(); expect(seam.sql).not.toHaveBeenCalled();
  });
  it("does not expose foreign or missing IDs, or an enabled feature in a disabled profile", async () => {
    for (const id of ["e-other", "not-present", "bad/id"]) await expect(run(request, { id })).rejects.toMatchObject({ code: "not_found" });
    vi.stubEnv("ZENITH_BETA_PROFILE", "off");
    await expect(run(request, { id: "e" })).rejects.toMatchObject({ code: "not_found" });
    expect(seam.sql).not.toHaveBeenCalled();
  });
  it("reports the exact local scope and observation time, not provider identifiers or deployment authority", async () => {
    const {body}=await run(request, {id:"e"});
    expect(body).toEqual({
      principalId:"alice",scope:{workspaceId:"w",projectId:"p",environmentId:"e",connectionId:"c",generation:0,observationKey:expect.any(String)},
      checkedAt:expect.stringMatching(/^\d{4}-\d{2}-\d{2}T.*Z$/),identity: "unconfirmed", ownership: "zenith-managed", reason: "managed_aws_runtime_not_bound", dispatchEnabled: false,
    });
    expect(seam.sql).not.toHaveBeenCalled();
  });
  it("discards the first read when current role or binding changes before emission",async()=>{
    seam.role.mockResolvedValueOnce({role:"admin"}).mockResolvedValueOnce({role:"viewer"});
    await expect(run(request,{id:"e"})).rejects.toMatchObject({code:"role_insufficient"});
    seam.data.mockReturnValueOnce(records).mockReturnValueOnce({...records,environments:records.environments.map(e=>({...e,connectionGeneration:2}))});
    await expect(run(request,{id:"e"})).rejects.toMatchObject({code:"conflict"});
    expect(seam.sql).not.toHaveBeenCalled();
  });
  it("refuses non-user principals, ambiguous product identity and foreign selected workspace",async()=>{
    seam.session.mockResolvedValueOnce({principal:{kind:"service",id:"job"},workspaceId:"w"});
    await expect(run(request,{id:"e"})).rejects.toMatchObject({code:"not_found"});
    seam.data.mockReturnValueOnce({...records,environments:[...records.environments,records.environments[0]]});
    await expect(run(request,{id:"e"})).rejects.toMatchObject({code:"not_found"});
    seam.selectWorkspace.mockReturnValueOnce({id:"wrong-workspace"});
    await expect(run(request,{id:"e"})).rejects.toMatchObject({code:"not_found"});
    expect(seam.sql).not.toHaveBeenCalled();
  });
});
