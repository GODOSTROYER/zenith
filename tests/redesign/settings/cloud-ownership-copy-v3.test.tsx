import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CloudAccountsScreen } from "@/app/(product)/p/[slug]/cloud-accounts/_components/cloud-accounts-screen";
import { mount, text, click } from "../../screens/platform/render";

/** A labelled, synthetic account directory. No cloud service, no auth or live plans. */
const { fixture }=vi.hoisted(()=>({ fixture:{route:"workspace",role:"admin",mode:"none",request:vi.fn()} }));
const ws="demo-ws", projectId="portfolio", envId="draft-environment";
const products=[
  {id:"billing-one",label:"Design team",provider:"aws",workspaceId:ws,region:"us-east-1",platformConnectionId:"managed-link-a"},
  {id:"billing-two",label:"Review lab",provider:"aws",workspaceId:ws,region:"us-west-2",platformConnectionId:"managed-link-b"},
].map(p=>({...p,status:"healthy",grantedPermissions:[],createdAt:"2026-01-01T00:00:00Z",lastCheckedAt:"2026-02-01T00:00:00Z"}));
const stale={id:"old-host",label:"Previous connection",provider:"gcp",workspaceId:ws,region:"us-east1",status:"healthy",grantedPermissions:[],createdAt:"2026-01-01T00:00:00Z"};
const views=products.map((p,i)=>({id:p.platformConnectionId,productId:p.id,provider:"aws",workspaceId:ws,status:"verified",label:p.label,region:p.region,
  verifiedAt:"2026-02-01T00:00:00Z",eligible:true,accountSuffix:i?"4545":"4321"}));
const providers=["aws","gcp","azure","kubernetes","zenith"].map(id=>({id,displayName:({aws:"AWS",gcp:"Google Cloud",azure:"Microsoft Azure",kubernetes:"Kubernetes",zenith:"Zenith"} as Record<string,string>)[id],availability:id==="aws"?"available":"planned",regions:[]}));
vi.mock("@/app/(product)/p/[slug]/cloud-accounts/_components/use-cloud-data",()=>({
  useCloudData:()=>({loading:false,ready:true,refresh:fixture.request,workspace:{id:ws},
    project:fixture.route==="project"?{id:projectId,workspaceId:ws,slug:"portfolio",name:"Portfolio"}:undefined,
    env:fixture.route==="project"?{id:envId,projectId,workspaceId:ws,name:"Demo preview",connectionId:fixture.mode==="legacy"?stale.id:"",region:"us-east-1"}:undefined,
    role:fixture.role,providers,connections:fixture.mode==="none"?[]:fixture.mode==="legacy"?[...products,stale]:products,
    views:undefined,pickerViews:fixture.mode==="none"?[]:fixture.mode==="mismatched"?views.map(v=>v.productId==="billing-two"?{...v,productId:"unrelated-product"}:v):views}),
  useCloudHref:()=>({scope:fixture.route,explicitEnv:fixture.route==="project",invalidRequestedEnv:false,href:(sub:string="")=>"/"+fixture.route+"/cloud-accounts"+(sub?"/"+sub:""),
    carry:(s:string)=>s,handoff:undefined}),
}));
// Assert the real parent's selection + confirmation wording, without creating an action plan.
vi.mock("@/components/screens/action-confirm",async original=>({...await original<typeof import("@/components/screens/action-confirm")>(),
  ActionConfirm:({title,description,confirmLabel}:{title:string;description:string;confirmLabel:string})=>
    <section role="dialog" aria-label="Review pending choice"><h2>{title}</h2><p>{description}</p><button>{confirmLabel}</button></section>}));
const normal=(s:string)=>(s??"").replace(/\s+/g," ").trim();
const links=(host:HTMLElement)=>[...host.querySelectorAll("a")];
const label=(el:HTMLElement)=>normal(el.getAttribute("aria-label")??text(el));
const beforeAll=(s:string,terms:string[])=>terms.every(t=>s.toLowerCase().includes(t.toLowerCase()));
beforeEach(()=>{Object.assign(fixture,{route:"workspace",role:"admin",mode:"none"});fixture.request.mockReset();vi.stubGlobal("fetch",fixture.request);});
afterEach(()=>{expect(fixture.request).not.toHaveBeenCalled();vi.unstubAllGlobals();});
describe("AWS ownership and assignment are different user choices",()=>{
  it("workspace states ownership and the effect before setup; managed availability and upcoming clouds are not duplicate promises",()=>{
    const host=mount(<CloudAccountsScreen awsOnly/>),copy=normal(text(host));
    const connect=links(host).find(a=>a.getAttribute("href")?.startsWith("/platform/connections/aws"));
    expect(connect).toBeDefined();expect(label(connect!)).toMatch(/connect.*AWS account/i);
    expect(copy).toMatch(/your AWS account/i);expect(copy).toMatch(/(?:doesn.t|does not|won.t|nothing) deploy|no deploy/i);
    expect(copy).not.toMatch(/choose where your services run/i);
    expect(copy.match(/coming soon/gi)).toHaveLength(1);
    const held=[...host.querySelectorAll<HTMLButtonElement>("button")].find(b=>/zenith.managed AWS/i.test(label(b)));
    expect(held?.disabled).toBe(true);
    expect(links(host).some(a=>/zenith.managed AWS/i.test(label(a)))).toBe(false);
  });
  it("a populated workspace has distinct account names, masked IDs and Add another, but no project selection",()=>{
    fixture.mode="two";const host=mount(<CloudAccountsScreen awsOnly/>),copy=normal(text(host));
    expect(beforeAll(copy,["Design team","Review lab","us-east-1","us-west-2"])).toBe(true);
    expect(copy).toMatch(/(?:••••|ending in)\s*4321/i);expect(copy).toMatch(/(?:••••|ending in)\s*4545/i);
    expect(copy).not.toMatch(/111122224(?:321|545)|ready to deploy|already deployed/i);
    expect(label(links(host).find(a=>a.getAttribute("href")?.startsWith("/platform/connections/aws"))!)).toMatch(/add another/i);
    expect(host.querySelector('[role="dialog"]')).toBeNull();
    expect([...host.querySelectorAll("button")].some(b=>/select|use this account/i.test(label(b))&&!b.disabled)).toBe(false);
  });
  it("does not show the account evidence of another product record under a named connection",()=>{
    fixture.route="project";fixture.mode="mismatched";const host=mount(<CloudAccountsScreen awsOnly/>);
    const row=[...host.querySelectorAll("li")].find(el=>text(el).includes("Review lab"))!;
    expect(row).toBeTruthy();const copy=normal(text(row));
    expect(copy).not.toMatch(/4545|identity last verified/i);
    expect(copy).toMatch(/not confirmed|unconfirmed|not verified|not available/i);
    expect(row.querySelector("button:not([disabled])")).toBeNull();
  });
  it("an unavailable existing target stays distinct from the future list and never claims active serving",()=>{
    fixture.route="project";fixture.mode="legacy";const host=mount(<CloudAccountsScreen awsOnly/>),copy=normal(text(host));
    expect(copy).toMatch(/existing target|assigned target/i);
    expect(copy).toMatch(/unavailable for new (?:deploys|deployments)|no new deployments/i);
    expect(copy).not.toMatch(/currently running|\bIn use\b/i);
    expect(copy).toMatch(/next deployment/i);
  });
  it("choosing a named AWS account previews only the selected environment’s next deployment",()=>{
    fixture.route="project";fixture.mode="two";const host=mount(<CloudAccountsScreen awsOnly/>);
    const target=[...host.querySelectorAll<HTMLButtonElement>("button")].find(b=>!b.disabled&&/review lab/i.test(label(b))&&/select|choose|use/i.test(label(b)));
    expect(target).toBeDefined();click(target!);
    const dialog=host.querySelector<HTMLElement>('[role="dialog"]');
    expect(dialog).toBeTruthy();const copy=normal(text(dialog!));
    expect(beforeAll(copy,["Review lab","Demo preview","next deployment"])).toBe(true);
    expect(copy).toMatch(/(?:nothing|doesn.t|does not|won.t|not moved|no workload)/i);
  });
});
