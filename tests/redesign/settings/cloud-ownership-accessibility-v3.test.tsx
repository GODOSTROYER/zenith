import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AwsOwnershipPanel } from "@/app/(product)/p/[slug]/cloud-accounts/_components/aws-ownership-panel";
import type { AwsOwnershipModel } from "@/lib/view/aws-ownership";
import { CloudAccountsScreen } from "@/app/(product)/p/[slug]/cloud-accounts/_components/cloud-accounts-screen";
import { click, mount, nameOf, rerender, text } from "../../screens/platform/render";

const fixture=vi.hoisted(()=>({role:"admin",refresh:vi.fn(),net:vi.fn()}));
const providers=[{id:"aws",displayName:"Amazon Web Services",availability:"available",regions:[]},
  {id:"gcp",displayName:"Google Cloud",availability:"planned",regions:[]},
  {id:"azure",displayName:"Microsoft Azure",availability:"planned",regions:[]}];
const boot=()=>({workspace:{id:"own-ws",name:"Sandbox workspace"},projects:[],environments:[],role:fixture.role,providers,connections:[]});
vi.mock("next/navigation",()=>({usePathname:()=>"/workspace/cloud-accounts",useSearchParams:()=>new URLSearchParams(),useRouter:()=>({push:vi.fn()})}));
vi.mock("@/components/shell/shell-context",()=>({useShell:()=>({boot:boot(),loading:false,refresh:fixture.refresh}),useShellOptional:()=>({boot:boot(),loading:false,refresh:fixture.refresh})}));
vi.mock("@/components/shell/project-context",()=>({useProjectDataOptional:()=>null}));
vi.mock("@/lib/client/api",async orig=>({...await orig<object>(),useJson:()=>({data:{connections:[]},loading:false,refresh:fixture.refresh})}));
beforeEach(()=>{fixture.role="admin";fixture.net.mockClear();vi.stubGlobal("fetch",fixture.net);fixture.refresh.mockClear();});
afterEach(()=>vi.unstubAllGlobals());
const regionName=(el:Element)=>{const ids=(el.getAttribute("aria-labelledby")??"").split(/\s+/).filter(Boolean);return (ids.length?ids.map(id=>document.getElementById(id)?.textContent??"").join(" "):el.getAttribute("aria-label")??"").replace(/\s+/g," ").trim();};
const controls='a[href],button:not(:disabled),input:not(:disabled),[tabindex]:not([tabindex="-1"])';

describe("AWS beta ownership, keyboard and scope",()=>{
  it("exposes upcoming vendors together and names their availability; neither vendor is a live choice or a tab stop",()=>{
    const el=mount(<CloudAccountsScreen awsOnly/>);
    const groups=[...el.querySelectorAll("ul,[role='list']")];
    const upcoming=groups.find(g=>/other providers|future providers|other clouds|upcoming providers/i.test(regionName(g)));
    expect(upcoming,"a visible and programmatically named vendor group").toBeTruthy();
    expect(text(upcoming!)).toMatch(/Google Cloud/);expect(text(upcoming!)).toMatch(/Azure/);
    expect(text(upcoming!)).not.toMatch(/Zenith.managed|LocalStack|Sandbox/i);
    expect(upcoming!.querySelectorAll(controls)).toHaveLength(0);
    const future=[...upcoming!.querySelectorAll<HTMLButtonElement>("button")];
    expect(future.some(b=>/Google Cloud/.test(nameOf(b)) && b.disabled)).toBe(true);
    expect(future.some(b=>/Azure/.test(nameOf(b)) && b.disabled)).toBe(true);
    const managed=[...el.querySelectorAll<HTMLButtonElement>("button")].find(b=>/Zenith.managed AWS/i.test(nameOf(b)));
    expect(managed?.disabled).toBe(true);expect(upcoming!.contains(managed??null)).toBe(false);
    expect(managed!.closest('[aria-label="AWS hosting options"],section')).toBeTruthy();
    const label=regionName(upcoming!);const description=(upcoming!.getAttribute('aria-describedby')??'').split(/\s+/).map(id=>document.getElementById(id)?.textContent??'').join(' ');
    expect(label+' '+description).toMatch(/coming soon|unavailable|not available/i);
    expect(fixture.net).not.toHaveBeenCalled();
  });
  it("the customer account link has a meaningful name, is focusable, and does not present a deployment or grant the same admin action to viewers",()=>{
    const el=mount(<CloudAccountsScreen awsOnly/>);
    const links=el.querySelectorAll<HTMLAnchorElement>('a[href^="/platform/connections/aws"]');
    expect(links).toHaveLength(1);const a=links[0];expect(nameOf(a)).toMatch(/connect.*aws|add.*aws/i);
    expect([null,'','_self']).toContain(a.getAttribute('target'));a.focus();expect(document.activeElement).toBe(a);
    expect([...el.querySelectorAll('p')].filter(e=>!e.closest('details')).some(p=>/deploy|assign|workload/i.test(text(p)))).toBe(true);
    fixture.role="viewer";rerender(el,<CloudAccountsScreen awsOnly/>);
    expect(el.querySelector('a[href^="/platform/connections/aws"]')).toBeNull();
    expect(el.querySelectorAll('form')).toHaveLength(0);expect(fixture.net).not.toHaveBeenCalled();expect(fixture.refresh).not.toHaveBeenCalled();
  });
  it("duplicate saved names have distinct link/button names; speech users can match each visible action label",()=>{
    const model:AwsOwnershipModel={scope:"project",environmentName:"Preview",canConnect:true,accounts:[
      {id:"one",label:"Client",region:"ap-south-1",maskedId:"•••• 0101",status:"Identity last verified",assigned:false,canSelect:true},
      {id:"two",label:"Client",region:"us-east-1",maskedId:"•••• 0202",status:"Identity last verified",assigned:false,canSelect:true}
    ],upcoming:[],local:[]};
    const onSelect=vi.fn();const el=mount(<AwsOwnershipPanel model={model} connectHref="/platform/connections/aws" healthHref={id=>"/workspace/cloud-accounts/health/"+id} onSelect={onSelect}/>);
    const saved=el.querySelector('ul[aria-label="Saved AWS connections"]')!;expect(saved).toBeTruthy();
    const buttons=[...saved.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];const links=[...saved.querySelectorAll<HTMLAnchorElement>('a[href]')];
    for(const nodes of [buttons,links]){expect(nodes).toHaveLength(2);expect(new Set(nodes.map(nameOf)).size).toBe(2);
      for(const node of nodes){expect(nameOf(node).toLowerCase()).toContain(text(node).toLowerCase());expect(nameOf(node)).toContain('Client');}}
    expect(links.map(x=>x.getAttribute('href'))).toEqual(['/workspace/cloud-accounts/health/one','/workspace/cloud-accounts/health/two']);
    buttons[1].focus();expect(document.activeElement).toBe(buttons[1]);click(buttons[1]);expect(onSelect.mock.calls).toEqual([['two']]);expect(fixture.net).not.toHaveBeenCalled();
  });
});
