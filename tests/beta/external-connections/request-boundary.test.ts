import {describe,expect,it} from "vitest";
import {externalRequestBoundary,externalRequestIngress,externalRequestProject} from "@/lib/beta/external-connections/request-ingress";
import {orderWrite,orderReply} from "@/lib/view/external-request-wire";
const origin="https://beta.example.test",path="/api/projects/proj/external-connection-requests";
const env={NODE_ENV:"production",ZENITH_BETA_PROFILE:"aws-private",ZENITH_WAITLIST_GATE_ENABLED:"1",ZENITH_DEMO_MODE:"0",ZENITH_STORE:"postgres",ZENITH_PLATFORM_DB:"postgres",
 ZENITH_PLATFORM_ORIGIN:origin,ZENITH_BETA_EXECUTION_INTAKE:"review",ZENITH_BETA_EXTERNAL_CONNECTION_REQUESTS:"request"};
describe("external order intake is server-enrolled and exact",()=>{
 it("stays off by default; a separate record-order gate never enables cloud execution or broadens the approved origin",()=>{
  expect(externalRequestIngress(env)).toEqual({origin,stage:"request"});expect(externalRequestIngress({...env,ZENITH_BETA_EXTERNAL_CONNECTION_REQUESTS:"review"})).toEqual({origin,stage:"review"});
  for(const change of [{ZENITH_BETA_EXTERNAL_CONNECTION_REQUESTS:undefined},{ZENITH_BETA_EXTERNAL_CONNECTION_REQUESTS:"1"},{ZENITH_BETA_EXECUTION_INTAKE:""},{ZENITH_DEMO_MODE:"1"},
   {ZENITH_PLATFORM_ORIGIN:"https://beta.example.test/foreign"},{ZENITH_PLATFORM_ORIGIN:"http://localhost"},{ZENITH_WAITLIST_GATE_ENABLED:"0"},{ZENITH_STORE:"file"}])expect(externalRequestIngress({...env,...change})).toBeUndefined();
 });
 it("accepts only the exact canonical ID/path, same origin and requested verb, rejecting adjacent, encoded-slash or bearer variants",()=>{
  const cfg=externalRequestIngress(env)!,req=(method:string,pathname:string,headers:Record<string,string>)=>({method,nextUrl:{origin,pathname},headers:new Headers(headers)});
  expect(externalRequestProject("/api/projects/p%3Aa/external-connection-requests")).toBe("p:a");
  for(const p of [path+"/other",path.replace("proj/","proj%2Fchild/"),path+"-review",path.replace("/proj/","/%70roj/"),path.replace("/proj/","/../"),path.replace("/api/","/platform/")])expect(externalRequestBoundary(req("POST",p,{origin}),"POST",cfg)).toBe(false);
  expect(externalRequestBoundary(req("POST",path,{origin}),"POST",cfg)).toBe(true);expect(externalRequestBoundary(req("GET",path,{}),"POST",cfg)).toBe(false);expect(externalRequestBoundary(req("POST",path,{}),"POST",cfg)).toBe(false);
  expect(externalRequestBoundary(req("GET",path,{}),"GET",cfg)).toBe(true);const wrongHeaders:Record<string,string>[]=[{origin:"null"},{origin:"https://evil.test"},{"sec-fetch-site":"same-site"},{"x-zenith-actor":"x"},{authorization:"Bearer fixture"}];for(const h of wrongHeaders)expect(externalRequestBoundary(req("GET",path,h),"GET",cfg)).toBe(false);
 });
 it("refuses mixed Auth project prefixes, broad profiles, unbounded versions, arbitrary key names or addresses; present keys still do not qualify a missing setup",()=>{
  const scope={workspaceId:"w",principalId:"u",projectId:"p",environmentId:"e",serviceId:"s"},requestId="11111111-1111-4111-8111-111111111111",p={profile:"supabase-auth",environmentId:"e",serviceId:"s",operation:"submit",requestId,proposalToken:"a".repeat(64)};
  const a="NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",b="NEXT_PUBLIC_SUPABASE_URL";
  expect(orderWrite.safeParse({...p,selectedKeys:[a,b]}).success).toBe(true);
  for(const patch of [{selectedKeys:[b,a]},{selectedKeys:[a,"VITE_SUPABASE_URL"]},{selectedKeys:[b,b]},{selectedKeys:["SUPABASE_SERVICE_ROLE_KEY"]},{selectedKeys:[a,b],secret:"x"},{profile:"postgres-transaction-pooler",selectedKeys:["DATABASE_URL"]}])expect(orderWrite.safeParse({...p,...patch}).success).toBe(false);
  expect(orderWrite.safeParse({operation:"withdraw",environmentId:"e",serviceId:"s",profile:"postgres-direct",requestId,expectedVersion:3}).success).toBe(false);
  const now=new Date().toISOString();const request={requestId,profile:"supabase-auth",selectedKeys:[a,b],state:"requested",version:1,requestedAt:now,updatedAt:now,canWithdraw:true,effect:"none",setup:"metadata-missing",keyStates:[{key:a,state:"metadata-present"},{key:b,state:"metadata-present"}]};
  const data={ok:true,profile:"supabase-auth",scope,requestEnabled:true,view:"status",request};expect(orderReply.safeParse(data).success).toBe(true);
  expect(orderReply.safeParse({...data,request:{...request,setup:"metadata-present-unverified",keyStates:[{key:a,state:"draft-only"},{key:b,state:"metadata-present"}]}}).success).toBe(false);
 });
});
