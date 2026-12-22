import {describe,it,expect} from 'vitest';
import {generateKeyPairSync,sign} from 'node:crypto';
import {canonical,digest} from '@/lib/controlplane/digest';
import {authRelayRoutesDigest,customerAuthGateway,customerAuthRelayUpstream,customerGatewayBytes,customerGatewayReceipt,customerEgressQualified} from '@/lib/beta/customer-execution/egress';
import {supabaseAuthContract as managedContract} from '@/lib/beta/managed-aws/execution/egress';
import {isBasicSupabaseAuthPath} from '@/lib/sources/supabase-auth-contract';
const at=Date.now(),s={workspaceId:'w',projectId:'p',environmentId:'e'},pair=generateKeyPairSync('ed25519'),key=pair.publicKey.export({type:'spki',format:'der'}).toString('base64');
const body={protocol:'customer-supabase-auth-relay.v2' as const,...s,accountId:'333333333333',region:'ap-south-1',gatewayHost:'auth.workload.demo',upstreamHost:'abcdeabcdeabcdeabcde.supabase.co',vpc:'vpc-00000000000000001',securityGroup:'sg-00000000000000001',endpointId:'vpce-00000000000000001',defaultDeny:true as const,directInternet:false as const,certificateVerified:true as const,forwardRedirects:false as const,routesDigest:authRelayRoutesDigest,observedAt:new Date(at-1000).toISOString(),validUntil:new Date(at+60000).toISOString()};
const rows=[{kind:'supabase-auth' as const,host:body.gatewayHost,port:443,policyReceipt:customerGatewayReceipt(body,key)}],authGateway={body,key,signature:sign(null,customerGatewayBytes(body),pair.privateKey).toString('base64')},p={scope:s,vpc:body.vpc,securityGroup:body.securityGroup,accountId:body.accountId,region:body.region,egressSetDigest:digest(['customer-runtime.egress.v1',rows]),observers:{},authGateway};
const raw=(m:string,path:string,headers:readonly string[]=[])=>customerAuthRelayUpstream(body,body.gatewayHost,m,path,headers);
const positives:readonly [string,string][]=[['GET','/auth/v1/user'],['POST','/auth/v1/logout'],['POST','/auth/v1/token?grant_type=password'],['POST','/auth/v1/token?grant_type=refresh_token']];
describe('customer and managed Auth measurement is a finite shared contract',()=>{
 it('preserves independently enrolled Managed requirements and admits exactly four method/target pairs',()=>{
  expect(managedContract.allowed).toEqual(positives.map(([m,v])=>m+' '+v));
  expect(authRelayRoutesDigest).toBe(digest(managedContract));expect(managedContract).toMatchObject({terminateAndRevalidateTLS:true,allowMethodOverride:false,allowAlternateAuthority:false,allowOtherAuthRoutes:false,allowRedirects:false,allowUpgrade:false,allowConnect:false});
  for(const [m,path] of positives){expect(raw(m,path,['authorization','Content-Type','apikey'])).toBe('https://'+body.upstreamHost+path);expect(isBasicSupabaseAuthPath(path)).toBe(true);}
 });
 it.each([['POST','/auth/v1/signup'],['POST','/auth/v1/recover'],['POST','/auth/v1/verify'],['PUT','/auth/v1/user'],['POST','/auth/v1/token?grant_type=pkce'],
  ['GET','/auth/v1/token?grant_type=password'],['POST','/auth/v1/user'],['CONNECT','/auth/v1/user'],['GET','/storage/v1/object'],['GET','/rest/v1/data'],['POST','/rest/v1/rpc/one'],['GET','/realtime/v1/websocket'],['GET','/functions/v1/name'],
  ['GET','/auth/v1/admin/users'],['POST','/auth/v1/token?grant_type=client_credentials'],['POST','/auth/v1/token?grant_type=password&grant_type=refresh_token'],
  ['GET','/auth/v1/user?redirect_to=other'],['POST','/auth/v1/logout?'],['GET','/auth/v1/user#fragment'],['GET','/auth/v1/user/../admin'],['GET','/auth/v1/%75ser'],['get','/auth/v1/user']])('refuses %s %s at the actual resolver and under measured Managed policy',(m,url)=>{
  expect(raw(m,url)).toBeNull();expect([...managedContract.allowed] as string[]).not.toContain(m+' '+url);
 });
 it.each(['x-http-method-override','X-HTTP-Method','X-Method-Override','X-Original-URL','Forwarded','X-Forwarded-Host','Upgrade','Proxy-Authorization'])('rejects ambiguous upstream selection/overrides on the otherwise allowed GET (%s)',name=>expect(raw('GET','/auth/v1/user',[name])).toBeNull());
 it('requires exact scoped, current, separate receipt and exact TLS upstream',()=>{
  expect(customerEgressQualified(p,rows,at)).toBe(true);expect(customerEgressQualified({...p,authGateway:undefined},rows,at)).toBe(false);
  expect(customerEgressQualified({...p,scope:{...s,environmentId:'other'}},rows,at)).toBe(false);expect(customerEgressQualified(p,rows,at+60000)).toBe(false);
  expect(customerEgressQualified({...p,observers:{runtime:key}},rows,at)).toBe(false);expect(customerEgressQualified({...p,authGateway:{...authGateway,body:{...body,upstreamHost:'otherotherotherother.supabase.co'}}},rows,at)).toBe(false);
  expect(customerAuthRelayUpstream(body,'wrong.example','GET','/auth/v1/user',[])).toBeNull();
 });
 it('does not grandfather a real separately signed broad legacy v1 qualification, even if a new field or digest is swapped in',()=>{
  const oldRoutes={'/auth/v1/signup':['POST'],'/auth/v1/user':['GET','PUT'],'/auth/v1/recover':['POST'],'/auth/v1/verify':['POST'],'/auth/v1/logout':['POST'],'/auth/v1/token':['POST']};
  const oldDigest=digest(['supabase.auth.relay.routes.v1',oldRoutes,['password','refresh_token','pkce'],'no-redirect','no-forward-proxy','no-upstream-cookies']);
  const old={...body,protocol:'customer-supabase-auth-relay.v1',routesDigest:oldDigest},signature=sign(null,Buffer.from(canonical(['zenith.customer.auth-gateway.v1',old])),pair.privateKey).toString('base64');
  const oldReceipt=digest(['customer-auth-gateway',old,key]);expect(customerAuthGateway.safeParse({body:old,signature,key}).success).toBe(false);
  expect(oldDigest).not.toBe(authRelayRoutesDigest);expect(oldReceipt).not.toBe(rows[0].policyReceipt);
  for(const [b,sig,receipt] of [[{...body,routesDigest:oldDigest},sign(null,customerGatewayBytes({...body,routesDigest:oldDigest}),pair.privateKey).toString('base64'),customerGatewayReceipt({...body,routesDigest:oldDigest},key)],
    [body,signature,rows[0].policyReceipt],[body,authGateway.signature,oldReceipt],[body,sign(null,Buffer.from(canonical(['zenith.customer.auth-gateway.v1',body])),pair.privateKey).toString('base64'),rows[0].policyReceipt]] as const){
   const n=[{...rows[0],policyReceipt:receipt}];expect(customerEgressQualified({...p,egressSetDigest:digest(['customer-runtime.egress.v1',n]),authGateway:{body:b,key,signature:sig}},n,at)).toBe(false);
  }
 });
});
