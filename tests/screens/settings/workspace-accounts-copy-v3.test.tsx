import { act, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ConnectionsSection } from "@/app/(product)/p/[slug]/settings/connections";
import type { ProviderInfo } from "@/app/(product)/p/[slug]/settings/shared";
import type { CloudConnection } from "@/lib/domain/types";
import { captureReviewFragment } from "../../redesign/capture-review-fragment";

(globalThis as {IS_REACT_ACT_ENVIRONMENT?:boolean}).IS_REACT_ACT_ENVIRONMENT=true;
vi.mock("@/app/(product)/p/[slug]/settings/access", async importOriginal=>{
  const real=await importOriginal<typeof import("@/app/(product)/p/[slug]/settings/access")>();
  return {...real,useGate:()=>real.gate};
});
const providers:ProviderInfo[]=(["aws","localstack","sandbox"] as const).map(id=>({id,displayName:id,availability:"available",tagline:"",regions:[]}));
const base={awsOnly:true,connections:[],providers,providerById:new Map(providers.map(p=>[p.id,p])),loaded:true,
  error:undefined,role:"admin" as const,projectId:"p",workspaceId:"current",refresh:vi.fn()};
const rec=(id:string,provider:CloudConnection["provider"],overrides:Partial<CloudConnection>={}):CloudConnection=>({
  id,label:"Imported identity",provider,workspaceId:"current",region:"us-east-1",status:"healthy",
  createdAt:"2026-01-01T00:00:00Z",grantedPermissions:[],...overrides,
});
let root:Root|undefined,node:HTMLDivElement|undefined;
afterEach(()=>{if(root)act(()=>root!.unmount());node?.remove();root=undefined;node=undefined;});
function overview(props:Partial<ComponentProps<typeof ConnectionsSection>>={}){
  node=document.createElement("div"); root=createRoot(node);
  act(()=>root!.render(<ConnectionsSection {...base} {...props}/>));
  const heading=[...node.querySelectorAll("h2,h3,h4")].find(h=>/workspace cloud accounts/i.test(h.textContent??""));
  expect(heading).toBeTruthy();
  const section=heading!.closest("section")!;
  const text=(section.textContent??"").replace(/\s+/g," ");
  return {text,action:section.querySelector("a")?.textContent};
}
describe("workspace inventory copy answers ownership, count and next action",()=>{
  it("describes an empty BYO beta without promising account activation or deployment",()=>{
    const {text,action}=overview();
    expect(text).toMatch(/no (?:saved )?AWS connections?/i);
    expect(text).toMatch(/your(?: own)? AWS account/i);
    expect(text).toMatch(/(?:connect\w*[^.]{0,30}(?:doesn.t|does not|won.t|will not)[^.]{0,20}deploy)|(?:separate from deploy)/i);
    expect(action).toMatch(/manage workspace accounts/i);
    expect(text).not.toMatch(/use the managed platform|ready to deploy/i);
  });
  it("does not turn local rehearsals or another workspace’s real provider record into a local AWS account",()=>{
    const {text,action}=overview({role:"viewer",connections:[
      rec("dev","sandbox"),rec("stack","localstack"),rec("foreign","aws",{workspaceId:"elsewhere"}),
    ]});
    expect(text).toMatch(/no (?:saved )?AWS connections?/i);
    expect(text).not.toMatch(/(?:[1-9]\d* AWS (?:accounts?|connections?)|ready to deploy)/i);
    expect(action).toMatch(/view workspace accounts/i);
  });
  it("uses view-only wording without affirmative workspace admin authority",()=>{
    const {action}=overview({role:null});
    expect(action).toMatch(/view workspace accounts/i);
  });
  it("counts saved connections, not unique AWS accounts or a deployment-readiness decision",()=>{
    const {text}=overview({connections:[
      rec("present","aws",{lastCheckedAt:"2026-01-02T00:00:00Z",platformConnectionId:"platform-a"}),
      rec("revoked","aws",{revokedAt:"2026-01-03T00:00:00Z",platformConnectionId:"platform-b"}),
      rec("dev","localstack"),
    ]});
    expect(text).toMatch(/(?:2 (?:saved )?AWS connections?|AWS connections?[^.]{0,20}2)/i);
    expect(text).not.toMatch(/2 (?:verified |usable )?AWS accounts?|ready to deploy/i);
    expect(text).toMatch(/attention|revoked/i);
    captureReviewFragment("workspace-cloud-mixed",node!);
  });
});
