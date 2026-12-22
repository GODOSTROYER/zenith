// @vitest-environment jsdom
import {act} from "react";
import {afterEach,beforeEach,describe,expect,it,vi} from "vitest";
import {GuideProvider} from "@/components/guide/guide-provider";
import {useGuide} from "@/components/guide/guide-context";
import {defaultGuideState} from "@/lib/guide/progress";
import {button,click,flush,mount,rerender,text} from "../../screens/platform/render";

const ctx=vi.hoisted(()=>({role:"admin",actor:"person-a",ready:true,projects:[] as {id:string;workspaceId:string}[],update:vi.fn()}));
vi.mock("next/navigation",()=>({usePathname:()=>location.pathname,useSearchParams:()=>new URLSearchParams(location.search)}));
vi.mock("@/components/shell/shell-context",()=>({useShell:()=>({boot:{workspace:{id:"workspace-a"},user:{id:ctx.actor},role:ctx.role,projects:ctx.projects,auth:{configured:true}}})}));
vi.mock("@/components/guide/use-guide-progress-sync",()=>({useGuideProgressSync:()=>({state:defaultGuideState(),ready:ctx.ready,deviceOnly:false,update:ctx.update})}));
function Entry({importVisible=true}:{importVisible?:boolean}){
  const g=useGuide()!;
  return <>
    <button data-tour="get-access">Read workspace access</button>
    {importVisible && <button data-tour="first-github-import">Import</button>}
    <button data-tour="new-project">New project</button><a href="/usage" data-tour="workspace-usage">Usage</a>
    <a href="/workspace" data-tour="workspace-settings">Settings</a>
    <button onClick={e=>g.startTour("projects",e.currentTarget)} disabled={!g.canStartWorkspaceTour}>Open requested audience</button>
  </>;
}
const app=(show?:boolean)=><GuideProvider><Entry importVisible={show}/></GuideProvider>;
const dialog=()=>document.querySelector('[role=dialog]');
async function ready(){await flush();await flush();}
beforeEach(()=>{
  history.replaceState({},"","/overview");
  ctx.role="admin";ctx.actor="person-a";ctx.ready=true;ctx.projects=[];ctx.update.mockReset();
  vi.spyOn(HTMLElement.prototype,"getClientRects").mockImplementation(function(){
    const rect={x:20,y:20,top:20,left:20,bottom:40,right:110,width:90,height:20,toJSON(){return {};}};
    return Object.assign([rect],{item:(i:number)=>i===0?rect:null}) as unknown as DOMRectList;
  });
});
afterEach(()=>{vi.restoreAllMocks();});
describe("real GuideProvider manual interaction authority (isolated progress store)",()=>{
  it("a hand-written request for another audience can show only the current viewer's first target",async()=>{
    ctx.role="viewer";history.replaceState({},"","/overview?tour=projects&marker=1");
    mount(app());await ready();expect(text(dialog()!)).toContain("Project access comes from your workspace");expect(text(dialog()!)).not.toMatch(/Import starts|Open a project/);
    expect(location.search).toBe("?marker=1");expect(ctx.update).not.toHaveBeenCalled();
  });
  it("losing the selected anchor closes without a next target, action, or focus restoration into a stale choice",async()=>{
    const host=mount(app());await ready();const opener=button(host,"Open requested audience");opener.focus();click(opener);await ready();
    expect(text(dialog()!)).toContain("Import starts a draft");
    rerender(host,app(false));await ready();expect(dialog()).toBeNull();
    expect(document.activeElement).not.toBe(opener);expect(ctx.update).not.toHaveBeenCalled();
    rerender(host,app(true));await ready();expect(dialog()).toBeNull(); // A control reappearing is not a fresh opt-in.
    click(opener);await ready();expect(text(dialog()!)).toContain("Import starts a draft");
    click(button(dialog()!,"Close for now"));await ready();expect(document.activeElement).toBe(opener);expect(ctx.update).not.toHaveBeenCalled();
  });
  it("does not classify a contradictory workspace project list as new or offer import from unrelated chrome",async()=>{
    ctx.projects=[{id:"project-x",workspaceId:"another-workspace"}];
    history.replaceState({},"","/overview?tour=workspace");
    const host=mount(app());await ready();expect(button(host,"Open requested audience").disabled).toBe(true);expect(dialog()).toBeNull();expect(ctx.update).not.toHaveBeenCalled();
  });
  it("stale Next cannot mutate when its actual target is disabled before observer delivery",async()=>{
    const host=mount(app());await ready();click(button(host,"Open requested audience"));await ready();
    const target=host.querySelector<HTMLButtonElement>('[data-tour=first-github-import]')!, primary=button(dialog()!,"Next: Usage");
    act(()=>{target.disabled=true;primary.click();});await ready();expect(ctx.update).not.toHaveBeenCalled();expect(dialog()).toBeNull();
  });
});
