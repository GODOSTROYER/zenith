import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConnectionDetailScreen } from "@/app/(product)/p/[slug]/cloud-accounts/_components/connection-detail-screen";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const fixture = vi.hoisted(()=>({
  role:"admin",
  revoked:false,
  connectionId:"synthetic-aws",
  execute:vi.fn(),
  refresh:vi.fn(),
}));

vi.mock("@/components/screens/use-run-action",()=>({
  useRunAction:()=>({run:fixture.execute,busy:false}),
}));
vi.mock("@/app/(product)/p/[slug]/cloud-accounts/_components/use-cloud-data",()=>({
  useCloudData:()=>({ready:true,role:fixture.role,refresh:fixture.refresh,providers:[],views:[],connections:[{
    id:fixture.connectionId,provider:"aws",label:"Synthetic account",region:"fixture",status:"degraded",grantedPermissions:[],
    revokedAt:fixture.revoked?"2026-12-17T00:00:00Z":undefined,
  }]}),
  useCloudHref:()=>({href:()=>"/workspace/cloud-accounts/health"}),
}));

let root:Root, host:HTMLDivElement;
beforeEach(()=>{
  fixture.role="admin";
  fixture.revoked=false;
  fixture.execute.mockReset();
  host=document.createElement("div");
  document.body.append(host);
  root=createRoot(host);
});
afterEach(()=>{act(()=>root.unmount());host.remove();vi.restoreAllMocks();});

const mount=()=>act(()=>root.render(<ConnectionDetailScreen connectionId={fixture.connectionId}/>));
const button=(label:string)=>Array.from(host.querySelectorAll("button")).find(b=>b.textContent?.trim()===label);

describe("connection reconnect review",()=>{
  it("shows recorded-state guidance and the independent administration route without triggering providers",()=>{
    const fetchSpy=vi.spyOn(globalThis,"fetch");
    mount();
    act(()=>button("Review reconnect")?.click());
    expect(host.querySelector("#reconnect-review")?.textContent).toContain("No verification or rotation was started");
    expect(host.querySelector("#reconnect-review a")?.getAttribute("href")).toBe("/platform/connections");
    expect(fixture.execute).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("makes reconnect review controls read-only for viewers and unavailable for revoked connections",()=>{
    fixture.role="viewer";
    mount();
    expect(button("Review reconnect")?.disabled).toBe(true);
    fixture.role="admin";
    fixture.revoked=true;
    mount();
    expect(button("Review reconnect")).toBeUndefined();
  });
});
