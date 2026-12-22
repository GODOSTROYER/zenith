import {act} from "react";
import {afterEach,beforeEach,expect,it,vi} from "vitest";
import {LogViewer,type LogLine} from "@/components/ui/log-viewer";
import {mount,rerender,click,button,type as inputText} from "../../screens/platform/render";
const lines:LogLine[]=[
 {seq:4,ts:"2026-12-18T23:59:53.000Z",stream:"info",line:"Build start"},
 {seq:5,ts:"2026-12-18T23:59:55.000Z",stream:"info",line:"503 ERROR words in this message are not structured evidence"},
 {seq:6,ts:"2026-12-19T00:00:02.000Z",stream:"provider",line:"A check completed",fromFailedStep:true},
 {seq:7,ts:"2026-12-19T00:00:03.000Z",stream:"provider",line:"Output from the same check",fromFailedStep:true},
];
const render=(xs:LogLine[]=lines,key="original",cap=300)=><LogViewer recordedOutput key={key} lines={xs} label="Recorded run journal" emptyTitle="No saved workflow notes" emptyMessage="No notes were retained for this build." maxLines={cap}/>;
const field=(h:Element)=>h.querySelector<HTMLInputElement>('input[type=search]')!;
const status=(h:Element)=>h.querySelector<HTMLElement>('[role=status]')!;
const rows=(h:Element)=>[...h.querySelectorAll("li")];
beforeEach(()=>vi.useFakeTimers());
afterEach(()=>{vi.runOnlyPendingTimers();vi.useRealTimers();});
async function settled(){await act(async()=>{await vi.advanceTimersByTimeAsync(280);});}
function check(h:Element,name:string){const lab=[...h.querySelectorAll("label")].find(l=>l.textContent?.includes(name))!;click(lab.querySelector('input')!);}
it("is a snapshot, with one polite/atomic bounded count linked to search; never claims or announces live output",()=>{
 const h=mount(render());expect(field(h).getAttribute("aria-label")).toBe("Search loaded entries");expect(field(h).getAttribute("aria-describedby")?.split(" ")).toContain(status(h).id);expect(document.getElementById(field(h).getAttribute("aria-controls")!)?.getAttribute("role")).toBe("region");
 expect(h.querySelector('[role=log], [role=switch], [aria-label*="Follow"]')).toBeNull();expect(h.querySelectorAll('[aria-live="polite"]')).toHaveLength(1);expect(status(h).getAttribute("aria-atomic")).toBe("true");expect(status(h).textContent).toBe("4 loaded entries");expect(status(h).textContent).not.toContain("503");
 expect(h.querySelector('ol')?.closest('[aria-live]')).toBeNull();expect(h.querySelectorAll('button, a')).toHaveLength(0);
});
it("coalesces typing into one loaded-result announcement without moving focus; a no-match can always clear back to search",async()=>{
 const h=mount(render()),inp=field(h);inp.focus();inputText(inp,"c");inputText(inp,"ch");inputText(inp,"check");
 expect(status(h).textContent).toBe("4 loaded entries");await settled();expect(status(h).textContent).toBe("2 of 4 loaded entries match");expect(rows(h)).toHaveLength(2);expect(document.activeElement).toBe(inp);
 expect(h.querySelectorAll("mark")).toHaveLength(2);inputText(inp,"older entry not in this snapshot");await settled();expect(status(h).textContent).toBe("0 of 4 loaded entries match");expect(h.textContent).toContain("No matching loaded entries");expect(h.textContent).not.toMatch(/No saved workflow notes|Nothing logged yet/);
 const reset=button(h,"Clear filters");reset.focus();click(reset);expect(document.activeElement).toBe(inp);expect(status(h).textContent).toBe("4 loaded entries");
});
it("renders exact UTC event dates without extra row tab stops; no raw invalid timestamp or artificial chronology",()=>{
 const h=mount(render([...lines,{seq:8,stream:"info",ts:"PRIVATE_TIMESTAMP?",line:"Still in journal"}]));
 const ts=[...h.querySelectorAll("time")];expect(ts).toHaveLength(4);expect(ts[0].dateTime).toBe("2026-12-18T23:59:53.000Z");expect(ts[0].textContent).toContain("18 Dec 2026, 23:59:53 UTC");
 expect(h.textContent).toContain("18 Dec 2026 · UTC");expect(h.textContent).toContain("19 Dec 2026 · UTC");expect(h.textContent).toContain("Time not recorded");expect(h.innerHTML).not.toContain("PRIVATE_TIMESTAMP?");
 expect(h.querySelectorAll('li [tabindex], li time[title]')).toHaveLength(0);expect(h.textContent).not.toContain("#4");check(h,"Show sequence numbers");expect(h.textContent).toContain("#4");
});
it("groups source once and shows a failed-step relation only from the trusted marker, never from 503 or ERROR words",()=>{
 const h=mount(render());expect(rows(h)[1].textContent).not.toContain("From a failed step");expect(rows(h)[2].textContent).toContain("From a failed step");expect(rows(h)[3].textContent).not.toContain("From a failed step");expect(h.textContent?.match(/Recorded step output/g)).toHaveLength(1);
 check(h,"Entries from failed steps only");expect(rows(h)).toHaveLength(2);expect(rows(h).every(row=>!row.textContent?.includes("503"))).toBe(true);expect(status(h).textContent).toBe("2 of 4 loaded entries match");
});
it("search cannot reveal earlier/sibling records; same-scope refresh preserves a filter but scope change discards it",async()=>{
 const h=mount(render(lines,"original",2));expect(status(h).textContent).toBe("2 loaded entries");expect(h.textContent).toContain("newest 2");inputText(field(h),"503");await settled();expect(rows(h)).toHaveLength(0);
 rerender(h,render([...lines,{seq:9,stream:"info",line:"New 503 note"}],"original",2));expect(rows(h)).toHaveLength(1);
 rerender(h,render([{seq:1,stream:"info",line:"Different run only"}],"new-run",2));expect(field(h).value).toBe("");expect(status(h).textContent).toBe("1 loaded entry");expect(h.textContent).not.toContain("New 503 note");
});
it("a terminal empty caller never promises future logs, and live subscribers keep their separate semantics",()=>{
 const h=mount(render([]));expect(h.textContent).toContain("No saved workflow notes");expect(h.textContent).not.toMatch(/Waiting|Follow|as the deployment runs/i);
 rerender(h,<LogViewer lines={lines}/>);expect(h.querySelector('[role=log]')).not.toBeNull();expect(h.querySelector('[aria-label="Follow new log lines"]')).not.toBeNull();expect(field(h)).toBeNull();
});

it("prepending an older retained page preserves the actual previously visible row and the keyboard scroll region",()=>{
 const h=mount(render(lines.slice(1))), anchor=rows(h)[0], reg=anchor.closest<HTMLElement>('[role="region"]')!;reg.focus();
 rerender(h,render(lines));expect(rows(h)[1]).toBe(anchor);expect(document.activeElement).toBe(reg);expect(rows(h)).toHaveLength(4);
});

it("announces the active filter even when every loaded entry matches, without moving search focus",async()=>{
 const h=mount(render([{...lines[0],line:"Saved note one"},{...lines[1],line:"Saved note two"}]));const inp=field(h);inp.focus();inputText(inp,"saved note");await settled();expect(rows(h)).toHaveLength(2);expect(status(h).textContent).toBe("All 2 loaded entries match");expect(document.activeElement).toBe(inp);
});
