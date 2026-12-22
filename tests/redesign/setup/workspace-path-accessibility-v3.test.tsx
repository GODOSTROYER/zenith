/** @vitest-environment jsdom */
import {expect,it,vi} from "vitest";
import {renderToStaticMarkup} from "react-dom/server";
import {WorkspaceEntryArt} from "@/app/(product)/overview/workspace-entry-art";
import {EmptyHero} from "@/components/ui/empty-hero";
import {button,click,mount,rerender} from "../../screens/platform/render";
import {FirstProject} from "@/app/(product)/overview/first-project";
const auth=vi.hoisted(()=>({actor:"fixture-person",fail:503 as number|null,loading:false,reload:vi.fn(async()=>{})}));
vi.mock("@/components/shell/shell-context",()=>({useShellOptional:()=>({boot:{workspace:{id:"demo"},user:{id:auth.actor},role:"admin",auth:{configured:true}},loading:auth.loading,error:auth.fail?{status:auth.fail,message:"omitted-diagnostic"}:undefined,reload:auth.reload})}));

vi.mock("next/link",()=>({default:({children,...props}:React.ComponentProps<"a">)=><a {...props}>{children}</a>}));
const listName="Steps from GitHub to deployment";

it("keeps the meaningful static sequence after the actual heading and operator actions in accessibility reading order",()=>{
 const host=mount(<EmptyHero title="Create a project" primary={<a href="/projects/new?source=github">Name a project</a>} illustration={<WorkspaceEntryArt repository/>} illustrationInteractive illustrationAfterCopy>Choose what GitHub can read.</EmptyHero>);
 const main=host.querySelector("h1")!,action=host.querySelector("a")!,list=host.querySelector(`ol[aria-label="${listName}"]`)!;
 expect(main.compareDocumentPosition(list)&Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();expect(action.compareDocumentPosition(list)&Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
 expect(list.closest('[aria-hidden=true], [role=img], [hidden]')).toBeNull();expect(list.getAttribute("role")).toBe("list");expect(list.children).toHaveLength(4);
 const visibleWords=[...list.querySelectorAll("li")].map(row=>[...row.children].filter(n=>n.getAttribute("aria-hidden")!=="true").map(n=>n.textContent).join(""));
 expect(visibleWords).toEqual(["Name a project","Choose a repository and branch","Review the draft","Approve deployment"]);
 expect(list.querySelector('a,button,input,[role=button],[aria-live],[tabindex]')).toBeNull();expect([...list.querySelectorAll('svg')].every(n=>n.getAttribute('aria-hidden')==="true"&&n.getAttribute('focusable')==="false")).toBe(true);
});

it("does not offer a guessed setup sequence for roles without permission or turn other callers’ decorative images into announcements",()=>{
 expect(renderToStaticMarkup(<WorkspaceEntryArt/>)).toBe("");
 const host=mount(<EmptyHero title="Read-only view" illustration={<svg role="img" aria-label="Decorative"/>}>Ask your admin.</EmptyHero>);
 const art=host.querySelector('[data-empty-art]')!;
 expect(art.getAttribute('aria-hidden')).toBe("true");expect(host.querySelector('ol')).toBeNull();
 expect(art.compareDocumentPosition(host.querySelector('h1')!)&Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

it("the mounted error panel only restores a keyboard retry to the same actor’s real recovered FirstProject heading",()=>{
 auth.actor="fixture-person";auth.fail=503;auth.loading=false;auth.reload.mockClear();const page=()=> <><FirstProject expectedWorkspaceId="demo"/><button>Other</button></>;
 const h=mount(page());expect(h.querySelector('[data-tour=first-github-import]')).toBeNull();expect(h.textContent).not.toContain("omitted-diagnostic");
 const retry=button(h,"Reload workspace access");retry.focus();click(retry);expect(auth.reload).toHaveBeenCalledTimes(1);
 auth.fail=null;auth.loading=true;rerender(h,page());auth.loading=false;rerender(h,page());
 expect(h.querySelector("h1")?.textContent).toBe("Create your first project");expect(document.activeElement).toBe(h.querySelector("h1"));
 expect(h.querySelector('ol[aria-label="Steps from GitHub to deployment"]')?.closest('[aria-hidden=true]')).toBeNull();expect(h.textContent).not.toContain("fixture-person");expect(h.querySelector('a[href="/samples"]')).not.toBeNull();
 auth.fail=503;rerender(h,page());const again=button(h,"Reload workspace access");again.focus();click(again);auth.actor="other-person";auth.fail=null;rerender(h,page());
 expect(document.activeElement).not.toBe(h.querySelector("h1"));expect(auth.reload).toHaveBeenCalledTimes(2);
});
