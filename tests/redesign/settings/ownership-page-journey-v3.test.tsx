/** Actual server /platform/environments/:id page and its client ownership/resources sections.
 * The only fakes are the authenticated page loader and same-origin stored reads. No AWS or writes.
 */
import {act} from "react";
import {afterEach,beforeEach,describe,expect,it,vi} from "vitest";
import EnvironmentPage from "@/app/(product)/platform/environments/[id]/page";
import {captureReviewFragment} from "../capture-review-fragment";
import {click,flush,mount,rerender,text} from "../../screens/platform/render";

const {session,nav,loader}=vi.hoisted(()=>({
  session:{workspace:"studio-ws",actor:"studio-admin",role:"admin" as "admin"|"viewer"|"editor"|"none",env:"env-stage",connection:"account-studio",project:"portfolio-project",
    missing:false,notListed:false,generation:2,observationKey:"snapshot-a"}, nav:{refresh:vi.fn(),prefetch:vi.fn(),push:vi.fn(),replace:vi.fn()},loader:vi.fn(),
}));
vi.mock("@/app/(product)/platform/_lib/loaders",()=>({loadEnvironment:loader,
  one:(search:Record<string,unknown>,k:string)=>typeof search[k]==="string"?search[k]:undefined}));
vi.mock("next/navigation",()=>({useRouter:()=>nav,usePathname:()=>"/platform/environments/"+session.env,useSearchParams:()=>new URLSearchParams()}));
const at=Date.parse("2026-12-22T10:00:00.000Z");
const showTime=(ms:number)=>new Date(ms).toISOString();
function load(id:string){const name=session.env==="env-stage"?"Staging":"Preview",workspaceId=session.workspace,environmentId=session.env;
  if(session.missing||session.role==="none"||id!==session.env)return {error:"Environment unavailable.",missing:true};
  const context={workspaceId,principal:{kind:"user",id:session.actor,name:"Reviewer"},role:session.role,
    environments:session.notListed?[]:[{id:environmentId,name,class:"staging",projectId:session.project,connectionId:session.connection}]};
  const resources={environmentId,rows:[],evidence:"contract"};
  const autonomy={workspaceId,environmentId,environmentClass:"staging",level:2,defaulted:false,defaultForClass:2,version:1,name:"Plan",summary:"Review first",unattended:"None",navigator:"approve"};
  return {context,data:{ownershipSelection:{projectId:session.project,owner:"customer-owned",connectionId:session.connection,generation:session.generation,observationKey:session.observationKey},resources,drift:{report:null,truncated:false,evidence:"contract"},autonomy}};
}
const page=()=>EnvironmentPage({params:Promise.resolve({id:session.env}),searchParams:Promise.resolve({})});
const card=(el:ParentNode)=>el.querySelector<HTMLElement>('section[aria-label="AWS hosting check"], section[aria-label="Hosting ownership"],section[aria-label="AWS hosting ownership"],section[aria-labelledby*=ownership]')||
  [...el.querySelectorAll<HTMLElement>("section")].find(s=>[...s.querySelectorAll("h2")].some(h=>text(h)==="Hosting ownership"));
const button=(el:ParentNode,re:RegExp)=>[...el.querySelectorAll<HTMLButtonElement>("button")].find(b=>re.test(b.getAttribute("aria-label")??text(b)));
const readButton=(el:HTMLElement)=>button(el,/^(?:load|refresh|recheck|reload) (?:the |saved )?(?:ownership|hosting) (?:review|records)$/i);
const resourcesRefresh=(el:HTMLElement)=>button(el,/^(?:refresh|reload|recheck) (?:stored |saved )?resource records$/i);
const affirmative=(el:HTMLElement)=>[...el.querySelectorAll("h2,h3,h4,strong,p,span")].some(n=>text(n)==="Saved ownership matches");
const noMode=()=>({dispatchEnabled:false,principalId:session.actor,scope:{workspaceId:session.workspace,projectId:session.project,environmentId:session.env,connectionId:session.connection,generation:session.generation,observationKey:session.observationKey},
   checkedAt:showTime(at),identity:"unconfirmed",ownership:null,reason:"choose_aws_ownership"});
const missing=()=>({...noMode(),ownership:"customer-owned",reason:"current_ownership_evidence_required"});
const match=()=>({...noMode(),ownership:"customer-owned",identity:"matched_records",reason:"identity_only_not_deployable",validUntil:showTime(at+120_000)});
type Reply=Record<string,unknown>;
let reply:()=>Reply=missing, http:ReturnType<typeof vi.fn<typeof fetch>>,status=200;
const ownershipPath=()=>"/api/platform/v1/environments/"+session.env+"/aws-target-preflight";
const countOwnership=()=>http.mock.calls.filter(([u])=>String(u).split("?")[0].endsWith("/aws-target-preflight")).length;
const noWrites=()=>{expect(http.mock.calls.every(([raw,init])=>String(raw).startsWith("/api/platform/v1/environments/")&&(init?.method??"GET").toUpperCase()==="GET"&&!init?.body)).toBe(true)};
const capture=(id:"aws-hosting-ownership-review"|"aws-hosting-ownership-recorded",mounted:HTMLElement)=>{
  expect(mounted.innerHTML).not.toContain("UNPRINTED-UPSTREAM");captureReviewFragment(id,mounted);
};
const safeJson=(v:unknown,s=200)=>new Response(JSON.stringify(v),{status:s,headers:{"content-type":"application/json"}});
beforeEach(()=>{Object.assign(session,{workspace:"studio-ws",actor:"studio-admin",role:"admin",env:"env-stage",connection:"account-studio",project:"portfolio-project",missing:false,notListed:false,generation:2,observationKey:"snapshot-a"});
  nav.refresh.mockClear();loader.mockReset().mockImplementation(async(id:string)=>load(id));status=200;reply=missing;
  vi.stubEnv("ZENITH_BETA_PROFILE","aws-private");vi.useFakeTimers({toFake:["Date"]});vi.setSystemTime(at);
  http=vi.fn<typeof fetch>().mockImplementation(async(raw,init)=>{
    const u=new URL(String(raw),window.location.origin);
    if(u.origin!==window.location.origin||(init?.method??"GET").toUpperCase()!=="GET"||init?.body)throw Error("No live resources, changes or external requests.");
    if(u.pathname.endsWith("/teardown-review"))return safeJson({review:null});
    if(u.pathname!==ownershipPath())throw Error("Unexpected ownership fixture read "+u.pathname);
    expect(init?.cache).toBe("no-store");expect(init?.credentials).toBe("same-origin");expect(new Headers(init?.headers).get("x-zenith-workspace")).toBe(session.workspace);
    return status===200?safeJson(reply()):safeJson({error:{message:"UNPRINTED-UPSTREAM",fix:"Do not contact provider."}},status);
  });vi.stubGlobal("fetch",http);
});
afterEach(()=>{vi.useRealTimers();vi.unstubAllGlobals();vi.unstubAllEnvs()});
async function readCard(root:HTMLElement){const box=card(root);expect(box).toBeTruthy();const r=readButton(box!);expect(r).toBeTruthy();click(r!);await flush();return card(root)!;}

describe("AWS hosting ownership on the real stored environment page",()=>{
  it("loads admin evidence on deliberate request only; separates the missing operator action from re-reading either set of records",async()=>{
    const root=mount(await page());await flush();expect(text(root.querySelector("h1")!)).toBe("Staging");expect(countOwnership()).toBe(0);expect(text(card(root)!)).toMatch(/Your AWS account/i);
    const ownership=await readCard(root);expect(countOwnership()).toBe(1);expect(text(ownership)).toMatch(/your AWS account/i);expect(text(ownership)).toMatch(/read[ -]only/i);
    const handoff=[...ownership.querySelectorAll<HTMLElement>("summary")].find(el=>/request (?:an? |the )?ownership review/i.test(text(el)));
    expect(handoff).toBeTruthy();const d=handoff!.closest("details")!;expect(d.open).toBe(false);
    expect(ownership.querySelector('[role=radio],input,select')).toBeNull();capture("aws-hosting-ownership-review",root);
    click(handoff!);expect(d.open).toBe(true);expect(text(d)).toMatch(/operator/i);expect(text(d)).toMatch(/environment/i);expect(text(d)).toMatch(/connection|account/i);
    expect(countOwnership()).toBe(1);expect(text(d)).not.toMatch(/request sent|we.*notified/i);
    const reload=resourcesRefresh(root);expect(reload).toBeTruthy();click(reload!);expect(nav.refresh).toHaveBeenCalledOnce();expect(countOwnership()).toBe(1);
    expect(text(root)).toMatch(/no (?:stored |recorded )?resource records|no resources (?:are )?recorded/i);expect(text(root)).not.toMatch(/no resources in this environment yet|no AWS resources/i);
    await readCard(root);expect(countOwnership()).toBe(2);expect(nav.refresh).toHaveBeenCalledOnce();noWrites();
  });
  it("a matching stored review labels owner and expiry without claiming deployment access; there is no interaction to switch ownership",async()=>{
    reply=match;const root=mount(await page());await flush();const box=await readCard(root);expect(affirmative(box)).toBe(true);
    expect(text(box)).toMatch(/expir|valid (?:until|through)/i);const times=[...box.querySelectorAll("time")].map(e=>e.getAttribute("datetime"));
    expect(times).toContain(showTime(at+120_000));expect(text(box)).toMatch(/permission|not.*deploy|deploy.*not/i);
    expect(box.querySelector('[role=radio],select,input,form')).toBeNull();expect([...box.querySelectorAll("button")].some(b=>/^(?:deploy|switch mode|apply|enable|connect AWS|send request)$/i.test(text(b)))).toBe(false);
    capture("aws-hosting-ownership-recorded",root);noWrites();
  });
  it("withdraws an expired visual match when the operator returns to a sleeping tab, without calling a provider",async()=>{
    reply=match;const root=mount(await page());await flush();const box=await readCard(root);expect(affirmative(box)).toBe(true);
    vi.setSystemTime(at+120_001);act(()=>{window.dispatchEvent(new Event("focus"));document.dispatchEvent(new Event("visibilitychange"))});await flush();
    expect(affirmative(card(root)!)).toBe(false);expect(text(card(root)!)).toMatch(/expir|renew|unconfirmed|review needed/i);noWrites();
  });
  it("after five minutes the app asks for a fresh lookup, but does not report a still-future operator review as already expired",async()=>{
    reply=()=>({...match(),validUntil:showTime(at+60*60_000)});const root=mount(await page());await flush();await readCard(root);
    vi.setSystemTime(at+5*60_000+500);act(()=>{window.dispatchEvent(new Event("focus"));document.dispatchEvent(new Event("visibilitychange"));});await flush();
    const box=card(root)!;expect(affirmative(box)).toBe(false);expect(text(box)).not.toMatch(/ownership review expired/i);
    expect(text(box)).toMatch(/fresh|refresh|recheck|older|stale|out of date/i);noWrites();
  });
  it.each(["viewer","editor","none"] as const)("does not mount or offer an ownership action for a %s",async role=>{
    session.role=role;const root=mount(await page());await flush();expect(card(root)).toBeUndefined();expect(countOwnership()).toBe(0);noWrites();
  });
  it("role loss removes the prior admin result; a new administrator must make their own read",async()=>{
    reply=match;const root=mount(await page());await flush();await readCard(root);expect(countOwnership()).toBe(1);
    session.role="viewer";rerender(root,await page());await flush();expect(card(root)).toBeUndefined();session.actor="another-admin";session.role="admin";
    rerender(root,await page());await flush();const fresh=card(root)!;expect(readButton(fresh)).toBeTruthy();expect(affirmative(fresh)).toBe(false);
    expect(countOwnership()).toBe(1);noWrites();
  });
  it("a positive report does not transfer to the next admin merely because role, workspace and environment are unchanged",async()=>{
    reply=match;const root=mount(await page());await flush();await readCard(root);session.actor="different-admin";rerender(root,await page());await flush();
    expect(affirmative(card(root)!)).toBe(false);expect(countOwnership()).toBe(1);noWrites();
  });
  it("switching to a different environment does not preserve the earlier result or account handoff",async()=>{
    reply=match;const root=mount(await page());await flush();await readCard(root);session.env="preview";session.connection="preview-acct";
    rerender(root,await page());await flush();expect(text(root.querySelector("h1")!)).toBe("Preview");
    expect(affirmative(card(root)!)).toBe(false);expect(text(card(root)!)).not.toContain("account-studio");expect(countOwnership()).toBe(1);noWrites();
  });
  it.each(["changed connection","same connection new generation","same connection new observation"] as const)("a saved %s withdraws the former review until explicitly re-read",async change=>{
    reply=match;const root=mount(await page());await flush();await readCard(root);expect(countOwnership()).toBe(1);
    if(change==="changed connection")session.connection="other-approved-account";else if(change==="same connection new generation")session.generation++;else session.observationKey="snapshot-b";
    rerender(root,await page());await flush();expect(affirmative(card(root)!)).toBe(false);
    expect(readButton(card(root)!)).toBeTruthy();expect(countOwnership()).toBe(1);noWrites();
  });
  it.each(["wrong scope","wrong account","wrong actor","expired","no expiry","failed"] as const)("ineligible positive (%s) never verifies the saved connection or starts an operation",async testCase=>{
    reply=()=>{const v:Reply=match();if(testCase==="wrong scope")v.scope={...match().scope,environmentId:"other-environment"};
      if(testCase==="wrong account")v.scope={...match().scope,connectionId:"unrelated-account"};if(testCase==="wrong actor")v.principalId="unrelated-actor";
      if(testCase==="expired")v.validUntil=showTime(at-1);if(testCase==="no expiry")delete v.validUntil;return v;};if(testCase==="failed")status=503;
    const root=mount(await page());await flush();const box=await readCard(root);
    expect(affirmative(box)).toBe(false);expect(text(box)).toMatch(/unavailable|expired|unconfirmed|review needed|renew|could not be read|status is unknown/i);
    expect(box.innerHTML).not.toContain("UNPRINTED-UPSTREAM");expect(countOwnership()).toBe(1);noWrites();
  });
  it("a scoped authorization denial hides saved owner, operator references and retry instead of exposing the last readable details",async()=>{
    const root=mount(await page());await flush();const first=await readCard(root);expect(text(first)).toContain(session.connection);
    status=403;await readCard(root);const blocked=card(root)!;expect(text(blocked)).toMatch(/unavailable|not available|access/i);
    expect(text(blocked)).not.toContain(session.connection);expect(text(blocked)).not.toContain("Your AWS account");
    expect(blocked.querySelector("time, summary, button")).toBeNull();expect(countOwnership()).toBe(2);noWrites();
  });
  it("outside the AWS beta and on missing page records there is no ownership panel and no preflight GET",async()=>{
    vi.stubEnv("ZENITH_BETA_PROFILE","off");const root=mount(await page());await flush();expect(card(root)).toBeUndefined();expect(countOwnership()).toBe(0);
    vi.stubEnv("ZENITH_BETA_PROFILE","aws-private");session.missing=true;rerender(root,await page());await flush();expect(card(root)).toBeUndefined();expect(countOwnership()).toBe(0);noWrites();
  });
});
