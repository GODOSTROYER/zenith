import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@/components/ui/toast";
import { backups } from "@/lib/stubs/backups";
import { BACKUP_VIEWS, backupUtc, backupView, priorBackupView, restorePreviewDestination } from "@/lib/view/backup-surface";
import BackupsPanel from "@/components/panels/backups";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const state=vi.hoisted(()=>({set:vi.fn(),open:vi.fn(),role:"admin"}));
vi.mock("@/components/shell/project-context",()=>({
  useProjectData:()=>({project:{name:"Atlas",workspaceId:"workspace",workingManifest:{version:1,services:[{id:"api",name:"API"}],resources:[{id:"db",kind:"postgres",name:"ledger"}],routes:[],bindings:[{from:"api",to:"db"}]}},selectedEnvId:"production",selectedEnv:{id:"production",name:"Production",region:"test-region",connectionId:"sim"},changesets:{}}),
}));
vi.mock("@/components/canvas/use-panel-route",()=>({usePanelRoute:()=>({set:state.set,open:state.open})}));
vi.mock("@/components/shell/shell-context",()=>({useShell:()=>({boot:{role:state.role,connections:[{id:"sim",workspaceId:"workspace",provider:"sandbox"}]},catalog:[]}),requiredRoleOf:(_:unknown,__:unknown,fallback:string)=>fallback}));
let root:Root, host:HTMLElement;
beforeEach(()=>{state.role="admin";state.set.mockClear();state.open.mockClear();host=document.createElement("div");document.body.appendChild(host);root=createRoot(host);});
afterEach(()=>{act(()=>root.unmount());host.remove();});
async function mount(params:Record<string,string>) {
  await act(async()=>root.render(<ToastProvider renderToaster={false}><BackupsPanel close={()=>{}} params={{resource:"db",...params}}/></ToastProvider>));
  await act(async()=>{});
}
const b=(label:string)=>Array.from(host.querySelectorAll("button")).find(el=>el.textContent?.trim()===label);
describe("backups recovery preview",()=>{
  it("all ten frames are routable against the real panel, marked as examples and never assert live protection",async()=>{
    for(const view of BACKUP_VIEWS){
      await mount({view});
      expect(host.querySelector("[data-provenance=example]")).not.toBeNull();
      expect(host.textContent).toContain("No data, schedule, or connection will change");
      expect(host.textContent).not.toContain("Protected");
    }
  });
  it("offers a separate stopped example for archived recovery points and refuses a foreign backup ID",async()=>{
    const p=(await backups.list("production","db")).data.backups.find(x=>x.tier==="archived")!;
    await mount({view:"restore",backup:p.id});
    await act(async()=>b("Preview create copy")!.click());
    expect(state.set).toHaveBeenCalledWith({view:"stopped",backup:p.id});
    expect(await backups.restoreToCopy("production","db",{backupId:p.id,newName:"copy"})).toMatchObject({ok:false,reason:"not_available"});
    await mount({view:"restore",backup:"not-this-database"});
    expect(host.textContent).toContain("Recovery point not found");
  });
  it("gates the connection switch on acknowledgment and never calls a live API",async()=>{
    const fetchSpy=vi.spyOn(globalThis,"fetch");
    try {
      await mount({view:"switch"});expect(b("Preview approval")?.disabled).toBe(true);
      await act(async()=>host.querySelector<HTMLInputElement>("input[type=checkbox]")!.click());
      expect(b("Preview approval")?.disabled).toBe(false);
      await act(async()=>b("Preview approval")!.click());
      expect(state.set).toHaveBeenCalledWith(expect.objectContaining({view:"approval"}));
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {fetchSpy.mockRestore();}
  });
  it("does not offer an editor owner approval, or a viewer write action",async()=>{
    state.role="editor";await mount({view:"approval"});expect(b("Review as owner")!.disabled).toBe(true);
    state.role="viewer";await mount({view:"list"});expect(b("Preview backup")!.disabled).toBe(true);
  });
  it("keeps unknown views at the list and recovery times explicitly UTC",()=>{expect(backupView("bogus")).toBe("list");expect(priorBackupView("switch")).toBe("verify");expect(restorePreviewDestination(true)).toBe("stopped");expect(backupUtc("bad")).toBe("Not available");expect(backupUtc("2026-12-14T02:00:00Z")).toContain("02:00 UTC");});
});
