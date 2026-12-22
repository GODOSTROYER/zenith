import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NewEnvironmentForm } from "@/app/(product)/p/[slug]/settings/environments/new-environment-form";
import {LOCAL_REHEARSAL_TARGET,type NewEnvironmentTarget} from "@/lib/view/environment-create-targets";

vi.mock("@/app/(product)/p/[slug]/settings/access", () => ({ useGate: () => () => undefined }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const local:NewEnvironmentTarget={id:LOCAL_REHEARSAL_TARGET,label:"Local sandbox",region:"local",kind:"sandbox",selectable:true};
const aws:NewEnvironmentTarget={id:"cloud-a",label:"Team account",region:"us-east-1",kind:"aws",selectable:true,observation:"observed-a"};
const other:NewEnvironmentTarget={id:"cloud-b",label:"Second account",region:"ap-south-1",kind:"aws",selectable:true,observation:"observed-b"};
let host:HTMLDivElement,root:Root;
beforeEach(()=>{host=document.createElement("div");document.body.append(host);root=createRoot(host);});
afterEach(()=>{act(()=>root.unmount());host.remove();});
const submit=vi.fn();
beforeEach(()=>submit.mockClear());
const draw=(targets:readonly NewEnvironmentTarget[],extra:{role?:"admin"|"editor";accountsHref?:string;resetKey?:number;checkingAws?:boolean}={})=>
  act(()=>root.render(<NewEnvironmentForm targets={targets} awsOnly role="admin" onSubmit={submit} {...extra}/>));
const button=(text:string)=>[...host.querySelectorAll<HTMLButtonElement>("button")].find(b=>b.textContent?.trim()===text)!;
const field=()=>[...host.querySelectorAll<HTMLButtonElement>('button[role="combobox"]')].find(el=>el.getAttribute("aria-required")==="true")!;
const click=(e:HTMLElement)=>act(()=>e.click());
const choose=(match:string)=>{
  click(field());const item=[...document.querySelectorAll<HTMLElement>('[role="option"]')].find(el=>el.textContent?.includes(match))!;
  expect(item).toBeTruthy();click(item);
};
function typeName(value:string) {
  const el=host.querySelector<HTMLInputElement>("input[placeholder]")!;
  act(()=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value")!.set!.call(el,value);el.dispatchEvent(new Event("input",{bubbles:true}));});
}
const start=()=>{click(button("New environment"));typeName("staging-2");};

describe("intentional target for an environment metadata draft",()=>{
  it.each([
    {label:"no targets",targets:[]},{label:"only AWS",targets:[aws]},
    {label:"sandbox first",targets:[local,aws]},{label:"two AWS before local",targets:[other,aws,local]},
  ])("never selects a target based on count or order ($label)",({targets})=>{
    draw(targets);start();expect(field().textContent).toContain("Choose a target");
    expect(button("Review environment").disabled).toBe(true);click(button("Review environment"));expect(submit).not.toHaveBeenCalled();
  });
  it("chooses local rehearsal only on purpose, then can review a real named account with its displayed region",()=>{
    draw([local,aws,other]);start();choose("Local sandbox");expect(field().textContent).toContain("rehearsal only");
    click(button("Review environment"));expect(submit).toHaveBeenLastCalledWith({name:"staging-2",class:"staging"});
    choose("Team account");expect(field().textContent).toContain("us-east-1");
    draw([other,local,aws]);expect(field().textContent).toContain("Team account");click(button("Review environment"));
    expect(submit).toHaveBeenLastCalledWith({name:"staging-2",class:"staging",connectionId:"cloud-a"});
  });
  it("keeps local rehearsal selectable while reading AWS, without claiming missing accounts or losing an intentional prior choice",()=>{
    draw([aws,local],{checkingAws:true,accountsHref:"/workspace/cloud-accounts"});start();
    expect(host.textContent).toContain("Reading saved AWS account details");expect(host.querySelector("a")).toBeNull();
    choose("Local sandbox");click(button("Review environment"));expect(submit).toHaveBeenLastCalledWith({name:"staging-2",class:"staging"});
    draw([aws,local]);choose("Team account");draw([local],{checkingAws:true});expect(field().textContent).toBe("Reading saved AWS account");
    expect(button("Review environment").disabled).toBe(true);draw([aws,local]);expect(field().textContent).toContain("Team account");
    expect(button("Review environment").disabled).toBe(false);
  });
  it("marks unavailable choices inert, rendering the product's safe reason instead of substituting them",()=>{
    draw([aws,{...other,selectable:false,reason:"This connection was revoked."}]);start();choose("Team account");
    click(field());const held=[...document.querySelectorAll<HTMLElement>('[role="option"]')].find(el=>el.textContent?.includes("Second account"))!;
    expect(held.getAttribute("aria-disabled")).toBe("true");expect(held.textContent).toContain("revoked");click(held);
    expect(field().textContent).toContain("Team account");expect(submit).not.toHaveBeenCalled();
  });
  it("keeps a gone selection unavailable; restoring it or changing evidence requires a fresh pick",()=>{
    draw([aws,other]);start();choose("Team account");draw([other]);
    expect(field().textContent).toBe("Connection unavailable");expect(field().getAttribute("aria-invalid")).toBe("true");
    const fix=button("Choose a valid target");click(fix);expect(document.activeElement).toBe(field());
    draw([aws,other]);expect(field().textContent).toBe("Select target again");expect(button("Review environment").disabled).toBe(true);
    choose("Team account");draw([{...aws,observation:"new-connection-proof"},other]);
    expect(field().textContent).toBe("Select target again");expect(button("Review environment").disabled).toBe(true);
    choose("Second account");click(button("Review environment"));
    expect(submit).toHaveBeenLastCalledWith({name:"staging-2",class:"staging",connectionId:"cloud-b"});
  });
  it("offers scoped repair in a separate tab without losing the name; an editor gets no admin management link",()=>{
    const accountsHref="/workspace/cloud-accounts?from=project";draw([aws],{accountsHref});start();choose("Team account");draw([],{accountsHref});
    const repair=host.querySelector<HTMLAnchorElement>('a[href^="/workspace/cloud-accounts"]')!;
    expect(repair.target).toBe("_blank");expect(repair.rel.split(" ")).toContain("noopener");
    expect(host.querySelector<HTMLInputElement>("input[placeholder]")!.value).toBe("staging-2");
    draw([],{role:"editor",accountsHref});start();expect(host.querySelector('a[target="_blank"]')).toBeNull();
    expect(host.textContent).toMatch(/ask a workspace admin/i);
  });
});
