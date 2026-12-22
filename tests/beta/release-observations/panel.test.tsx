import {act} from "react";
import {mount,rerender,flush,text,button,click} from "../../screens/platform/render";
import {afterEach,beforeEach,expect,it,vi} from "vitest";
import {BetaReleaseObservations} from "@/components/deploy/run/beta-release-observation";
const {request,shell}=vi.hoisted(()=>({request:vi.fn(),shell:vi.fn()}));
vi.mock("@/lib/client/api",()=>({api:request}));vi.mock("@/components/shell/shell-context",()=>({useShellOptional:shell}));
const subject={projectId:"p",environmentId:"e",revisionId:"r",deploymentId:"d"};
const scope={...subject,workspaceId:"w",principalId:"viewer",role:"viewer"};
const raw={scope,observation:{scope:{workspaceId:"w",...subject},mode:"customer-owned",available:1,origin:"local-rehearsal",entries:[
  {source:"https",code:"identity_correlated",sequence:1,observedAt:"2026-02-09T00:00:00Z"}],capped:false,
 publicServing:"not-verified",providerOutput:"not-collected",cleanup:"not-verified",rollback:"not-verified"}};
beforeEach(()=>{shell.mockReset().mockReturnValue({boot:{user:{id:"viewer"},role:"viewer",workspace:{id:"w"}}});request.mockReset();});
afterEach(()=>vi.clearAllMocks());
async function open(host:HTMLElement){
 const el=host.querySelector("details")!;
 await act(async()=>{el.open=true;el.dispatchEvent(new Event("toggle"));});
 await flush();
}
it("reads only on explicit open; a matching rehearsal has no publish link or cloud claim",async()=>{
 request.mockResolvedValue(raw);const host=mount(<BetaReleaseObservations subject={subject}/>);expect(request).not.toHaveBeenCalled();await open(host);
 expect(text(host)).toContain("Probe and revision matched in rehearsal");const [url,opts]=request.mock.calls[0];expect(url).toBe("/api/deployments/d/release-observation?workspace=w&principal=viewer&project=p&env=e&revision=r");expect(opts.method).toBeUndefined();
 expect(host.querySelector("a")).toBeNull();expect(text(host)).toContain("don’t confirm live HTTPS");
});
it("withdraws stale records immediately on principal/role switch, discards an in-flight result, and does not ask the former scope again",async()=>{
 let done!:(v:unknown)=>void;request.mockImplementationOnce(()=>new Promise(r=>done=r));const host=mount(<BetaReleaseObservations subject={subject}/>);await open(host);
 shell.mockReturnValue({boot:{user:{id:"other"},role:"viewer",workspace:{id:"w"}}});rerender(host,<BetaReleaseObservations subject={subject}/>);
 await act(async()=>done(raw));expect(text(host)).not.toContain("Probe and revision");expect(request).toHaveBeenCalledOnce();
});
it("rejects foreign-scope response or a claimed link; never prints the raw record or diagnostic",async()=>{
 request.mockResolvedValueOnce({...raw,scope:{...scope,principalId:"different"},secret:"PRIVATE"});const host=mount(<BetaReleaseObservations subject={subject}/>);await open(host);expect(text(host)).toMatch(/couldn’t be confirmed/);
 request.mockResolvedValueOnce({...raw,observation:{...raw.observation,url:"https://private.invalid"}});click(button(host,"Retry read"));await flush();expect(request).toHaveBeenCalledTimes(2);
 expect(text(host)).toContain("Retry read");expect(host.querySelector("a")).toBeNull();expect(text(host)).not.toMatch(/PRIVATE|private.invalid|Probe and revision matched/);
});
