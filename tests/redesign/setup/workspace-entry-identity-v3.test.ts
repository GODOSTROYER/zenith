import {beforeEach,describe,expect,it,vi} from "vitest";
import {currentWorkspaceEntryIdentity} from "@/lib/server/workspace";

const f=vi.hoisted(()=>({
  readUser:vi.fn(),readStore:vi.fn(),configured:vi.fn(),demo:vi.fn(),hosted:vi.fn(),
  ensureMember:vi.fn(),getCookie:vi.fn()
}));
vi.mock("@/lib/auth/session",()=>({getSessionUser:f.readUser}));
vi.mock("@/lib/db/store",()=>({db:f.readStore,isPostgres:()=>false}));
vi.mock("@/lib/server/membership",()=>({ensureMember:f.ensureMember}));
vi.mock("@/lib/hosted/config",()=>({hostedMode:f.hosted}));
vi.mock("@/lib/supabase/env",()=>({isDemoMode:f.demo,isSupabaseConfigured:f.configured}));
vi.mock("next/headers",()=>({cookies:async()=>({get:f.getCookie})}));
const workspace=(id:string)=>({id,name:id,slug:id,createdAt:"2026-01-01T00:00:00.000Z"});
beforeEach(()=>{
  vi.resetAllMocks();f.configured.mockReturnValue(true);f.demo.mockReturnValue(false);f.hosted.mockReturnValue(false);
  f.readUser.mockResolvedValue({id:"alice",name:"Alice",email:"alice@example.test"});
  f.readStore.mockReturnValue({workspaces:[workspace("alpha"),workspace("other")],members:[{id:"alice",workspaceId:"alpha"},{id:"bob",workspaceId:"other"}]});
});
describe("Workspace overview binds existing membership and a single principal",()=>{
  it("returns only the verified member’s workspace even when a stale cookie names someone else’s; doesn't claim a membership",async()=>{
    f.getCookie.mockReturnValue({value:"other"});
    expect(await currentWorkspaceEntryIdentity()).toEqual({workspace:workspace("alpha"),principalId:"alice",loginRequired:false});
    expect(f.readUser).toHaveBeenCalledTimes(1); expect(f.ensureMember).not.toHaveBeenCalled();
  });
  it("an admitted account without a member has no private workspace and accepts no pending offer on a read",async()=>{
    f.readUser.mockResolvedValue({id:"new-person",name:"New",email:"alice@example.test"});
    expect(await currentWorkspaceEntryIdentity()).toEqual({workspace:undefined,principalId:"new-person",loginRequired:false});
    expect(f.ensureMember).not.toHaveBeenCalled();
  });
  it.each([[true,false,false,true],[false,false,false,false],[false,true,true,false]])(
    "unknown actor stays out (configured=%s,demo=%s,hosted=%s)",async(configured,demo,hosted,loginRequired)=>{
      f.readUser.mockResolvedValue(null);f.configured.mockReturnValue(configured);f.demo.mockReturnValue(demo);f.hosted.mockReturnValue(hosted);
      expect(await currentWorkspaceEntryIdentity()).toEqual({workspace:undefined,loginRequired});
      expect(f.readStore).not.toHaveBeenCalled();expect(f.ensureMember).not.toHaveBeenCalled();
    });
  it("does not accept a claimed hosted user from an unconfigured server, even in local demo",async()=>{
    f.configured.mockReturnValue(false);f.demo.mockReturnValue(true);
    expect(await currentWorkspaceEntryIdentity()).toEqual({workspace:undefined,loginRequired:false});
    expect(f.readStore).not.toHaveBeenCalled();
  });
  it("uses local identity only under the declared non-hosted demo branch",async()=>{
    f.readUser.mockResolvedValue(null);f.configured.mockReturnValue(false);f.demo.mockReturnValue(true);
    expect(await currentWorkspaceEntryIdentity()).toEqual({workspace:workspace("alpha"),principalId:"local",loginRequired:false});
    expect(f.ensureMember).not.toHaveBeenCalled();
  });
});
