import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ConfigScope } from "@/components/panels/service/config-scope";
import { EnvironmentCard } from "@/app/(product)/p/[slug]/settings/environments/environment-card";
import type { Environment, Deployment, Service } from "@/lib/domain/types";
import type { ServiceNodeContext } from "@/components/panels/service/use-service-node";

vi.mock("@/lib/client/environment-health", () => ({ useEnvironmentHealth: () => ({data:undefined,loading:false}) }));
vi.mock("@/app/(product)/p/[slug]/settings/access", () => ({ useGate: () => () => undefined }));

const env:Environment={id:"dev",projectId:"demo",name:"Staging",class:"staging",connectionId:"sandbox",region:"local",deployedRevisionId:"r1",baseDomain:"staging.example.test",createdAt:"2026-12-01T00:00:00Z",policies:{allowStatefulDeletion:true,approvalRequired:false}};
const service={id:"api",env:[{key:"VERSION",value:"2"},{key:"NEW_NAME",value:"draft-value"}]} as Service;
const ctx={project:{project:{id:"demo"}},env,deployedSnapshot:{id:"r1",projectId:"demo",number:2,manifest:{services:[{id:"api",env:[{key:"VERSION",value:"1"},{key:"OLD_REF",secretRef:"vault:never-display"}]}]}}} as unknown as Pick<ServiceNodeContext,"project"|"env"|"deployedSnapshot">;
const html=(node:React.ReactNode)=>{const el=document.createElement('div');el.innerHTML=renderToStaticMarkup(node);return el};

describe("compact desktop settings",()=>{
  it("shows accessible draft counts, not values; comparison details can be opened natively",()=>{
    const el=html(<ConfigScope ctx={ctx} service={service}/>);
    expect([...el.querySelectorAll('dt')].map(e=>e.textContent)).toEqual(['Added','Changed','Removed']);
    expect([...el.querySelectorAll('dd')].map(e=>e.textContent)).toEqual(['1','1','1']);
    expect(el.innerHTML).not.toContain('draft-value');expect(el.innerHTML).not.toContain('vault:never-display');
    const more=el.querySelector('details')!;expect(more.open).toBe(false);more.querySelector('summary')!.click();expect(more.open).toBe(true);
  });
  it("keeps an enabled destructive policy visible even when details are closed; failed retry is not a successful deploy",()=>{
    const dep={id:"deployment",projectId:"demo",environmentId:"dev",revisionId:"r1",status:"failed",createdAt:"2026-12-01T00:00:00Z"} as Deployment;
    const el=html(<EnvironmentCard env={env} connection={undefined} connections={[]} providerById={new Map()} connectionsLoaded revision={undefined} deployment={dep} onlyOne={false} role="admin" onPending={()=>{}}/>);
    expect(el.querySelector('details')?.open).toBe(false);
    const warning=[...el.querySelectorAll('p')].find(p=>p.textContent?.includes('Rollback does not restore data.'))!;
    expect(warning).toBeDefined();expect(warning.closest('details')).toBeNull();
    expect(el.textContent).toContain("Latest deployment attempt: failed");
    expect(el.querySelector("time")?.textContent ?? "").not.toContain("deployed");
  });
});
