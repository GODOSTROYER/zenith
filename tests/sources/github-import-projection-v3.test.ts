/** Product request guards and draft persistence are real; GitHub inspection and identity are synthetic. */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { PlatformDb } from "@/lib/controlplane/types";
import type { SourceInspection } from "@/lib/sources/github/inspect";
import { Manifest } from "@/lib/domain/types";
import { tempDataDir } from "../_support/data-dir";

tempDataDir("github-import-projection-route-", { fast: true });
process.env.ZENITH_STORE = "file";
const state = vi.hoisted(() => ({
  identity: { id: "admin", name: "Admin", email: "admin@zenith.test" },
  db: undefined as PlatformDb | undefined, inspect: vi.fn<() => Promise<SourceInspection>>(),
}));
vi.mock("@/lib/server/boot", () => ({ ensureBoot: async () => undefined }));
vi.mock("@/lib/supabase/env", async original => ({ ...await original<typeof import("@/lib/supabase/env")>(),
  SUPABASE_URL: "http://auth.test", SUPABASE_PUBLIC_KEY: "synthetic-key", isSupabaseConfigured: () => true }));
vi.mock("@supabase/ssr", () => ({ createServerClient: () => ({ auth: {
  getClaims: async () => ({ data: { claims: { sub: state.identity.id, aal: "aal2", exp: Date.now() / 1000 + 600,
    amr: [{ method: "totp", timestamp: Date.now() / 1000 }] } }, error: null }),
  getUser: async () => ({ data: { user: { id: state.identity.id, email_confirmed_at: new Date().toISOString(),
    factors: [{ factor_type: "totp", status: "verified" }] } }, error: null }),
} }) }));
vi.mock("@/lib/supabase/route", () => ({ sessionUserFromRequest: async () => state.identity }));
vi.mock("@/lib/waitlist/enforcement", () => ({ requireProductRequestAccess: async () => undefined }));
vi.mock("@/lib/hosted/access/identity", () => ({ verifyRequestIdentity: async () => ({
  subject: state.identity.id, email: state.identity.email, emailVerified: true,
}) }));
vi.mock("@/lib/controlplane/db/open", async original => ({ ...await original<typeof import("@/lib/controlplane/db/open")>(), platformDb: async () => state.db! }));
vi.mock("@/lib/sources/github/inspect", async original => ({ ...await original<typeof import("@/lib/sources/github/inspect")>(),
  createGithubSourceInspector: () => state.inspect }));

const {db,resetDb}=await import("@/lib/db/store");
const {NextRequest}=await import("next/server");
const {openPlatformDb}=await import("@/lib/controlplane/db");
const {GET}=await import("@/app/api/platform/v1/github/inspect/route");
const {draftImportServiceId}=await import("@/lib/view/import-configuration");
const {githubImportIdentity}=await import("@/lib/sources/github/import-identity");
const projectId="portfolio",workspaceId="team", bindingId="github-binding",branch="main";
const id=await draftImportServiceId(githubImportIdentity(projectId,bindingId,branch,""));
const manifest=Manifest.parse({version:1,services:[
  {id,name:"web",kind:"web",source:{type:"image",image:"test"},env:[{key:"TOKEN",secretRef:"vault:SENTINEL_PRIVATE"},{key:"TITLE",value:"SENTINEL_PRIVATE_LITERAL"}]},
  {id:"other",name:"other",kind:"web",source:{type:"image",image:"test"},env:[{key:"SENTINEL_SIBLING_KEY",value:"SENTINEL_PRIVATE"}]}
]});
const candidate={root:"",strategy:"dockerfile",dockerfile:"Dockerfile",needsDockerfile:false,confidence:"high",note:"SENTINEL_NOTE"} as const;
const fixture: SourceInspection={owner:"acme",repo:"web",repositoryId:7,bindingId,bindingVersion:1,commitSha:"a".repeat(40),viaBinding:true,
  monorepo:false,truncated:false,execution:"static_only",candidates:[candidate],selected:candidate,unknowns:["SENTINEL_RAW"],plan:{
    apps:[],multiApp:false,needsAppChoice:false,services:[{name:"web",kind:"web",root:"",confidence:"high",startCommand:"SENTINEL_COMMAND",healthPath:"/SENTINEL_ENDPOINT"}],
    datastores:[],envVars:[{name:"TOKEN",classification:"secret",roots:[""]},{name:"TITLE",classification:"config",roots:[""]},{name:"SENTINEL_OTHER_APP_NAME",classification:"config",roots:["other"]}],
    builds:[],migrations:[{root:"",tool:"prisma",command:"SENTINEL_MIGRATE"}],risks:["SENTINEL_RAW"],unknowns:["SENTINEL_OTHER"],proposal:{manifest,confidence:"high",unresolved:["SENTINEL_RAW"],explanations:["SENTINEL_OTHER"]}}};
const context={params:Promise.resolve({})};
async function read(overrides:Record<string,string>={}) {
  const q=new URLSearchParams({repository:"acme/web",accessKind:"installed",ref:branch,importProject:projectId,importBranch:branch,...overrides});
  return GET(new NextRequest("https://zenith.test/api/platform/v1/github/inspect?"+q,{headers:{"x-zenith-workspace":workspaceId}}),context);
}
beforeAll(async()=>{state.db=await openPlatformDb({kind:"pglite"});});
afterAll(async()=>{await state.db?.close();});
afterEach(()=>{vi.unstubAllEnvs();});
beforeEach(()=>{
  vi.stubEnv("ZENITH_PLATFORM_ORIGIN","https://zenith.test");vi.stubEnv("ZENITH_HOSTED_MODE","0");
  resetDb({workspaces:[{id:workspaceId,name:"Team",slug:workspaceId,createdAt:new Date(0).toISOString()}],members:[{...state.identity,workspaceId,role:"admin"}],
    projects:[{id:projectId,workspaceId,name:"Portfolio",slug:projectId,workingManifest:structuredClone(manifest),createdAt:new Date(0).toISOString(),origin:{type:"blank"}}]});
  state.inspect.mockReset().mockResolvedValue(structuredClone(fixture));
});
describe("scoped import inspection through real role, project and HTTP serialization boundaries",()=>{
  it("sends only inspected names/draft statuses; no command, comparison value, reference, raw signal, sibling name or proposed manifest", async()=>{
    const response=await read();
    expect(response.status).toBe(200);
    const text=await response.text();
    expect(text).not.toContain("SENTINEL");expect(text).not.toContain("vault:");expect(text).not.toContain('"manifest"');
    const data=JSON.parse(text);
    expect(data.importConfiguration).toEqual({state:"ready",serviceId:id,otherAppCount:1,rows:[
      {name:"TITLE",classification:"config",status:"Value staged"},{name:"TOKEN",classification:"secret",status:"Secret reference staged"}]});
    expect(data.unknowns[0]).toBe(data.plan.risks[0]);expect(data.plan.proposal.unresolved[0]).toBe(data.unknowns[0]);
    expect(data.plan.unknowns[0]).not.toBe(data.unknowns[0]);
  });
  it("rejects a foreign/missing project or public mode before GitHub, and rechecks role after inspection",async()=>{
    expect((await read({importProject:"other"})).status).toBe(404);
    expect((await read({accessKind:"public"})).status).toBe(400);
    expect(state.inspect).not.toHaveBeenCalled();
    state.inspect.mockImplementationOnce(async()=>{db().members[0].role="editor";return fixture;});
    expect((await read()).status).toBe(403);
    expect((await read()).status).toBe(403);
    expect(state.inspect).toHaveBeenCalledTimes(1);
  });
});
