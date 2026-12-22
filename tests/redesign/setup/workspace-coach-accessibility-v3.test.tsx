/** @vitest-environment jsdom */
import {act,useRef,useState} from "react";import {beforeEach,afterEach,expect,it,vi} from "vitest";
import {CoachMark} from "@/components/ui/coach-mark";import {coachClearanceBounds,coachElementLayout} from "@/components/ui/coach-placement";
import {button,click,mount,rerender as draw} from "../../screens/platform/render";

const actions={start:vi.fn(),move:vi.fn(),temporary:vi.fn(),durable:vi.fn(),engine:vi.fn()};
const msg=(e:Element|null)=>e?.textContent?.replace(/\s+/g,' ').trim();
function Entry({implicit=false,valid=true,ambient=false,hideLauncher=false,show=true}:{implicit?:boolean;valid?:boolean;ambient?:boolean;hideLauncher?:boolean;show?:boolean}){
 const [open,setOpen]=useState(implicit),[step,setStep]=useState(1),start=useRef<HTMLButtonElement>(null),actual=useRef<HTMLButtonElement>(null);
 const close=()=>{actions.temporary();setOpen(false);};
 return <main><h1 tabIndex={-1}>Workspace</h1>{!hideLauncher&&<button ref={start} onClick={()=>{actions.start();setStep(1);setOpen(true);}}>Workspace tour</button>}<button ref={actual} type="button" onClick={actions.engine}>Import</button><button>Other work</button>
 {show&&<CoachMark open={open} onClose={close} returnFocusTo={start.current} canRestoreFocus={()=>valid} focusOnOpen={!ambient} focusStepKey={"step-"+step} anchor={actual} title={step===1?"Review a draft":"See usage"} context="Workspace tour" step={{current:step,total:2}} closeLabel="Close for now"
 secondary={{label:"Skip tour",onClick:()=>{actions.durable();setOpen(false)}}} primary={{label:step===1?"Next: Usage":"Got it",onClick:()=>{actions.move();if(step===1)setStep(2);else setOpen(false);}}}>This tip does not deploy.</CoachMark>}
 </main>;
}
const dialog=()=>document.querySelector<HTMLElement>('[role=dialog]')!;
const tip=()=>{const node=dialog()?.querySelector<HTMLElement>('h2');if(!node)throw Error('Expected a mounted coach heading');return node;};
function key(el:Element,code:string){const event=new KeyboardEvent('keydown',{key:code,bubbles:true,cancelable:true});act(()=>{el.dispatchEvent(event)});return event.defaultPrevented;}
beforeEach(()=>{Object.values(actions).forEach(m=>m.mockClear());});afterEach(()=>expect(actions.engine).not.toHaveBeenCalled());

it("the deliberately opened non-modal coach focuses and names the new step heading once, while the actual entry remains reachable",()=>{
 const h=mount(<Entry/>),op=button(h,"Workspace tour");expect(dialog()).toBeNull();op.focus();click(op);
 const d=dialog(),a=tip();expect(d.getAttribute('aria-modal')).toBe("false");expect(msg(document.getElementById(d.getAttribute('aria-labelledby')!))).toBe("Workspace tour");
 expect(document.activeElement).toBe(a);expect(a.getAttribute('tabindex')).toBe("-1");expect(msg(a)).toBe("Step 1 of 2: Review a draft");expect(msg(document.getElementById(a.getAttribute('aria-describedby')!))).toBe("This tip does not deploy.");expect(d.querySelector('[aria-live],[role=status]')).toBeNull();
 expect(d.querySelector('[data-coach-count]')?.getAttribute('aria-hidden')).toBe("true");const next=button(d,"Next: Usage");next.focus();click(next);
 expect(tip()).not.toBe(a);expect(document.activeElement).toBe(tip());expect(msg(tip())).toBe("Step 2 of 2: See usage");expect(actions.move).toHaveBeenCalledOnce();
 click(button(d,"Got it"));expect(dialog()).toBeNull();expect(document.activeElement).toBe(op);expect(actions.durable).not.toHaveBeenCalled();
});
it.each(["Close for now","Escape","Skip tour"])("restores the explicit connected launcher on %s without equivocating skip with close",how=>{
 const h=mount(<Entry/>),op=button(h,"Workspace tour");op.focus();click(op);
 if(how==="Escape")expect(key(tip(),"Escape")).toBe(true);else {const action=button(dialog(),how);action.focus();click(action);}
 expect(dialog()).toBeNull();expect(document.activeElement).toBe(op);expect(actions.temporary).toHaveBeenCalledTimes(how==="Skip tour"?0:1);expect(actions.durable).toHaveBeenCalledTimes(how==="Skip tour"?1:0);
});
it("body, hidden and disconnected launchers fall back only to a live action; a signed-scope change forbids focus restoration",()=>{
 const h=mount(<Entry implicit hideLauncher/>);expect(document.activeElement).toBe(tip());key(tip(),"Escape");
 expect(document.activeElement).toBe(button(h,"Import"));
 const opTree=(valid:boolean,show:boolean)=><Entry key="manual" valid={valid} show={show}/>;draw(h,opTree(true,true));const op=button(h,"Workspace tour");op.focus();click(op);draw(h,opTree(false,true));draw(h,opTree(false,false));
 expect(document.activeElement).not.toBe(op);expect(document.activeElement).not.toBe(button(h,"Import"));
});
it("an ambient tip does not steal typing focus, a non-modal Escape and passive cleanup do not intercept another control",()=>{
 const h=mount(<Entry implicit ambient/>);expect(dialog()).not.toBeNull();expect(document.activeElement).not.toBe(tip());const other=button(h,"Other work");other.focus();
 expect(key(other,"Escape")).toBe(false);expect(dialog()).not.toBeNull();draw(h,<Entry implicit ambient show={false}/>);expect(document.activeElement).toBe(other);expect(actions.temporary).not.toHaveBeenCalled();
});
it("clears an entire group when possible and moves below it for compact or 200% widths rather than covering links",()=>{
 const anchor={top:280,left:120,width:145,height:44},box={top:160,left:50,width:500,height:266},card={width:352,height:206};
 const wide=coachElementLayout(anchor,card,{width:1440,height:900},"right",box);expect(wide.side).toBe("right");expect(wide.left).toBeGreaterThanOrEqual(550);expect(wide.arrow).toBe(-1);expect(wide.ring?.width).toBe(153);
 const compact=coachElementLayout({...anchor,left:28},card,{width:380,height:450},"bottom",{top:20,left:20,width:340,height:410} );expect(compact.top).toBeGreaterThan(430);expect(compact.left).toBeGreaterThanOrEqual(12);expect(compact.arrow).toBe(-1);
});
it("a display:contents clearance wraps its real descendants without protecting hidden siblings elsewhere",()=>{
 const h=mount(<div data-protect><h1>Title</h1><button>Here</button><a hidden>Hidden</a></div>),heading=h.querySelector('h1')!,actual=button(h,"Here");
 const rect=(left:number,top:number,width:number,height:number)=>({x:left,y:top,left,top,right:left+width,bottom:top+height,width,height,toJSON:()=>({})});
 for(const [el,r] of [[heading,rect(12,20,210,46)],[actual,rect(12,100,170,44)]] as const){vi.spyOn(el,'getClientRects').mockReturnValue([r] as unknown as DOMRectList);vi.spyOn(el,'getBoundingClientRect').mockReturnValue(r);}
 expect(coachClearanceBounds(actual,'[data-protect]')).toEqual({top:20,left:12,width:210,height:124});
});
