import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach,beforeEach,it,expect,vi } from "vitest";
import { ExplainMode } from "@/components/guide/explain-mode";

let host:HTMLDivElement,root:Root;
beforeEach(()=>{(globalThis as {IS_REACT_ACT_ENVIRONMENT?:boolean}).IS_REACT_ACT_ENVIRONMENT=true;host=document.createElement("div");document.body.append(host);root=createRoot(host);});
afterEach(()=>{act(()=>root.unmount());host.remove();});
it("intercepts the underlying control, reads the explanation, moves the tip and exits by keyboard",async()=>{
 const click=vi.fn(),exit=vi.fn();await act(async()=>root.render(<><button data-tour="add-service" onClick={click}>Add it</button><ExplainMode pathname="/p/atlas" search={new URLSearchParams()} close={exit}/></>));
 act(()=>host.querySelector<HTMLButtonElement>("[data-tour]")!.click());expect(click).not.toHaveBeenCalled();expect(host.textContent).toContain("Opens the catalog");
 const tip=host.querySelector<HTMLDivElement>("[role=dialog]")!;expect(tip).not.toBeNull();
 act(()=>Array.from(tip.querySelectorAll("button")).find(e=>e.textContent==="Move tip")!.click());expect(tip.dataset.moved).toBe("true");
 act(()=>window.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true,cancelable:true})));expect(exit).toHaveBeenCalledOnce();
});
it("blocks undescribed controls rather than triggering them",async()=>{
 const hit=vi.fn();await act(async()=>root.render(<><button onClick={hit}>Deploy</button><ExplainMode pathname="/overview" search={new URLSearchParams()} close={vi.fn()}/></>));
 act(()=>host.querySelector("button")!.click());expect(hit).not.toHaveBeenCalled();expect(host.textContent).toContain("Nothing was changed.");
});

it("suppresses global canvas and palette shortcuts while focus is already in the explanation",async()=>{
 const pageShortcut=vi.fn();
 await act(async()=>root.render(<ExplainMode pathname="/p/atlas" search={new URLSearchParams()} close={vi.fn()}/>));
 document.addEventListener("keydown",pageShortcut);
 try {
   const tip=host.querySelector<HTMLElement>("[role=dialog]")!;
   for (const init of [{key:"/"},{key:"k",ctrlKey:true}]) {
     const e=new KeyboardEvent("keydown",{...init,bubbles:true,cancelable:true});tip.dispatchEvent(e);
     expect(e.defaultPrevented).toBe(true);
   }
   expect(pageShortcut).not.toHaveBeenCalled();
 } finally { document.removeEventListener("keydown",pageShortcut); }
});
