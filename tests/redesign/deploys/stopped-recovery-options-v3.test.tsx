import {renderToStaticMarkup} from "react-dom/server";
import {describe,it,expect} from "vitest";
import {StoppedRecoveryOptions,type StoppedRecoveryOptionsProps} from "@/app/(product)/p/[slug]/deploys/[deploymentId]/stopped-recovery";
import {releaseLinks} from "@/components/deploy/run/release-links";
const {journal,details}=releaseLinks("demo","stage","run-3",3);
const draft="/p/demo?env=stage&panel=review", resource="/platform/environments/stage#resource-records";
const base:StoppedRecoveryOptionsProps={revision:3,environment:"Staging",attemptId:"run-3",draftHref:draft,journalHref:journal,inspectHref:details,resourcesHref:resource,retry:{state:"blocked",reason:"Exact retry requires a healthy local Sandbox."}};
function receipt(props:Partial<StoppedRecoveryOptionsProps>={}){
 const el=document.createElement("div");el.innerHTML=renderToStaticMarkup(<StoppedRecoveryOptions {...base} {...props}/>);return el;
}
const anchors=(el:Element)=>[...el.querySelectorAll("a")].map(a=>[a.textContent,a.getAttribute("href")]);
describe("recovery choices were reviewed for this attempt, not merely a role",()=>{
 it("makes repairing today's draft primary when historical AWS retry is blocked, with the reason in view and no disabled trap",()=>{
   const el=receipt({retry:{...base.retry!,control:<button>Should not be present</button>}});expect(el.querySelector("h2")?.textContent).toBe("Recovery options");expect(el.querySelector("header")?.textContent).toContain("Attempt ID: run-3");
   expect(el.querySelector('[role="status"]')?.textContent).toMatch(/healthy local Sandbox/);expect(el.querySelector("button")).toBeNull();
   expect(anchors(el)).toEqual([["Review current draft",draft],["Open recorded run journal",journal],["Inspect this attempt",details],["View environment resource records",resource]]);
 });
 it("promotes a positively scoped repair destination to the exact service in the user’s current draft",()=>{
   const service="/p/demo?env=stage&panel=service&service=web&tab=configuration";
   const n=receipt({serviceHref:service});expect(anchors(n)[0]).toEqual(["Review current service settings",service]);expect(anchors(n).filter(a=>a[1]===service)).toHaveLength(1);expect(anchors(n)).toContainEqual(["Review current draft",draft]);
   const viewer=receipt({draftHref:undefined,serviceHref:service});expect(anchors(viewer)[0]).toEqual(["Open recorded run journal",journal]);expect(anchors(viewer).some(a=>a[1]===service)).toBe(false);
 });
 it("uses the exact journal once when draft review is not available",()=>{
   const el=receipt({draftHref:undefined});expect(anchors(el).map(a=>a[0])).toEqual(["Open recorded run journal","Inspect this attempt","View environment resource records"]);
 });
 it("only offers the genuine review control for an eligible exact attempt; a role alone gives no write affordance",()=>{
   const yes=receipt({retry:{state:"eligible",reason:"Ready for review",control:<button>Review retry of revision 3</button>}});expect(yes.querySelector("button")?.textContent).toBe("Review retry of revision 3");
   const pending=receipt({retry:{state:"checking",reason:"Checking",control:<button>Must not surface</button>}});expect(pending.querySelector("button")).toBeNull();expect(pending.querySelector('[role="status"]')?.textContent).toBe("Checking");
 });
 it("binds fallback and supporting navigation to the actual project, run and environment",()=>{
   const el=receipt({draftHref:"/p/foreign?env=stage&panel=review",resourcesHref:"/platform/environments/other#resource-records",inspectHref:releaseLinks("other","stage","run-3",3).details});
   expect(anchors(el)).toEqual([["Open recorded run journal",journal]]);
   const bad=receipt({journalHref:releaseLinks("demo","stage","same-revision-other",3).journal,retry:{state:"eligible",reason:"Ready",control:<button>Hidden</button>}});expect(bad.querySelector("a,button")).toBeNull();
 });
 it("preserves exact internal links for a long opaque record ID without echoing the raw ID as copy",()=>{
   const opaque="record-"+Array.from({length:80},(_,i)=>(i%16).toString(16)).join(""), l=releaseLinks("demo","stage",opaque,3);
   const el=receipt({attemptId:opaque,journalHref:l.journal,inspectHref:l.details});expect(anchors(el).map(a=>a[1])).toContain(l.journal);expect(el.textContent).not.toContain(opaque);
   const credential="sk_live_notarealcredential", bad=releaseLinks("demo","stage",credential,3);const denied=receipt({attemptId:credential,journalHref:bad.journal,inspectHref:bad.details});expect(denied.innerHTML).not.toContain(credential);
 });
 it("provides one explicitly described eligibility reload for stale evidence, and no retry for a rolled-back receipt",()=>{
   const el=receipt({retry:{state:"stale",reason:"This check needs refreshing.",reload:()=>{},control:<button>Not eligible</button>}}), b=el.querySelector("button")!;
   expect(b.textContent).toBe("Recheck retry eligibility");expect(el.querySelector('[role="status"]')?.id).toBe(b.getAttribute("aria-describedby"));expect(el.textContent).not.toContain("Not eligible");
   expect(receipt({retry:undefined}).textContent).not.toMatch(/Exact retry|Recheck retry eligibility/);
 });
});
