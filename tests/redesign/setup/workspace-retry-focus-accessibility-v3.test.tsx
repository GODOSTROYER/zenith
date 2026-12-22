/** @vitest-environment jsdom */
import {act} from "react";import {afterEach,expect,it,vi} from "vitest";
import {useWorkspaceEntryFocus} from "@/app/(product)/overview/use-workspace-entry-focus";
import type {FirstEntryAccess} from "@/app/(product)/overview/new-project-button";
import {button,click,mount,rerender} from "../../screens/platform/render";

type S=FirstEntryAccess["state"];
const run=vi.fn();
function Entry({scope="workspace",actor="person",state="unavailable"}:{scope?:string;actor?:string|null;state?:S}){
 const {headingRef,rememberRetry}=useWorkspaceEntryFocus(scope,actor??undefined,state);
 return <><h1 ref={headingRef} tabIndex={-1}>Scope: {state}</h1>{state==="unavailable"&&<button onClick={e=>{rememberRetry(e.currentTarget);run();}}>Reload</button>}<button>Other work</button></>;
}
afterEach(()=>{run.mockReset();vi.useRealTimers();});
it("hands off only a keyboard-initiated read to the same signed scope heading, never to a write or guessed result",()=>{
 const h=mount(<Entry/>),start=button(h,"Reload");start.focus();click(start);expect(run).toHaveBeenCalledTimes(1);
 rerender(h,<Entry state="checking"/>);expect(document.activeElement).not.toBe(h.querySelector("h1"));rerender(h,<Entry state="admin"/>);
 expect(document.activeElement).toBe(h.querySelector("h1"));expect(h.querySelector('[data-actor], [data-token]')).toBeNull();
});
it.each(["actor","workspace","no actor","focus moved","passive","expired"] as const)("doesn't steal focus after %s",kind=>{
 vi.useFakeTimers();const h=mount(<Entry actor={kind==="no actor"?null:"A"}/>),start=button(h,"Reload");
 if(kind!=="passive"){start.focus();click(start);}
 if(kind==="focus moved"){button(h,"Other work").focus();button(h,"Other work").blur();}
 if(kind==="expired")act(()=>vi.advanceTimersByTime(10_001));
 rerender(h,<Entry state="checking" actor={kind==="actor"?"B":kind==="no actor"?null:"A"} scope={kind==="workspace"?"another":"workspace"}/>);
 rerender(h,<Entry state="editor" actor={kind==="actor"?"B":"A"} scope={kind==="workspace"?"another":"workspace"}/>);
 expect(document.activeElement).not.toBe(h.querySelector("h1"));
});
