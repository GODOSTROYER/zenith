import {afterAll,beforeAll,beforeEach, describe, expect, it, vi} from "vitest";
import {mkdtempSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {NextRequest} from "next/server";
const {list,session}=vi.hoisted(()=>({list:vi.fn(),session:vi.fn()}));
vi.mock("@/lib/connections/service",async imp=>({...await imp<object>(),listConnections:list}));
vi.mock("@/app/api/platform/v1/_lib/connections",async imp=>({...await imp<object>(),personOrCredentialCaller:session}));
let GET:typeof import("@/app/api/platform/v1/connections/route").GET;
const ctx={params:Promise.resolve({})};
const base={id:"link-a",provider:"aws",label:"SECRET_LABEL 123456789012",mode:"aws_assume_role",status:"verified",verifiedAt:"2026-12-20T12:00:00Z",
  region:"us-east-1",assignmentIdentityConfirmed:true,assignmentProductId:"prod-a",identity:{accountId:"123456789012",deployRole:"SECRET_ROLE"},verificationDetail:"SECRET_DETAIL"};
const req=(suffix:string)=>new NextRequest("https://example.test/api/platform/v1/connections?"+suffix);
describe("read-only picker scoped wire",()=>{
  const dataDir=mkdtempSync(join(tmpdir(),"zenith-picker-wire-"));
  beforeAll(async()=>{vi.stubEnv("ZENITH_DATA",dataDir);({GET}=await import("@/app/api/platform/v1/connections/route"));});
  afterAll(()=>{vi.unstubAllEnvs();rmSync(dataDir,{recursive:true,force:true});});
  beforeEach(()=>{session.mockReset().mockResolvedValue({ctx:{workspaceId:"ours"}});list.mockReset().mockResolvedValue([base,{...base,id:"gcp",provider:"gcp"}]);});
  it("returns masked identity and exact product link, never permissions, role, arbitrary labels, raw account IDs or other providers",async()=>{
    const res=await GET(req("view=aws-picker&workspace=ours"),ctx); expect(res.status).toBe(200);
    const wire=await res.text();expect(wire).not.toMatch(/SECRET_|123456789012|deployRole|gcp|aws_assume_role/);
    expect(JSON.parse(wire)).toEqual({workspaceId:"ours",connections:[{id:"link-a",productId:"prod-a",status:"verified",region:"us-east-1",
      accountSuffix:"9012",eligible:true,verifiedAt:"2026-12-20T12:00:00.000Z"}]});
  });
  it("rejects an absent, duplicate or foreign workspace without fetching records",async()=>{
    for(const query of ["view=aws-picker","view=aws-picker&workspace=other","view=aws-picker&workspace=ours&workspace=other"]){
      const res=await GET(req(query),ctx);expect(res.status).toBe(404);
    }
    expect(list).not.toHaveBeenCalled();
  });
  it("revocation and malformed identity cannot yield eligibility or a leaked suffix",async()=>{
    list.mockResolvedValue([{...base,identity:{accountId:"not-an-id-SECRET"},assignmentProductId:undefined},
      {...base,id:"revoked",revokedAt:"2026-03-01T00:00:00Z",assignmentIdentityConfirmed:false}]);
    const res=await GET(req("view=aws-picker&workspace=ours"),ctx);const wire=await res.text();
    expect(wire).not.toContain("SECRET");const {connections}=JSON.parse(wire);
    expect(connections.every((v:{eligible:boolean})=>v.eligible===false)).toBe(true);
    expect(connections[0].accountSuffix).toBeUndefined();expect(connections[1].status).toBe("revoked");
  });
});
