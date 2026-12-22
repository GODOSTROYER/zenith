import {describe,it,expect} from 'vitest';
import {generateKeyPairSync,sign} from 'node:crypto';
import {digest} from '@/lib/controlplane/digest';
import {authRelayRoutesDigest,customerAuthRelayUpstream,customerGatewayBytes,customerEgressQualified} from '@/lib/beta/customer-execution/egress';
const at=Date.now(),s={workspaceId:'w',projectId:'p',environmentId:'e'},pair=generateKeyPairSync('ed25519'),key=pair.publicKey.export({type:'spki',format:'der'}).toString('base64');
const body={protocol:'customer-supabase-auth-relay.v1' as const,...s,accountId:'333333333333',region:'ap-south-1',gatewayHost:'auth.workload.demo',upstreamHost:'abcdeabcdeabcdeabcde.supabase.co',vpc:'vpc-00000000000000001',securityGroup:'sg-00000000000000001',endpointId:'vpce-00000000000000001',defaultDeny:true as const,directInternet:false as const,certificateVerified:true as const,forwardRedirects:false as const,routesDigest:authRelayRoutesDigest,observedAt:new Date(at-1000).toISOString(),validUntil:new Date(at+60000).toISOString()};
const rows=[{kind:'supabase-auth' as const,host:body.gatewayHost,port:443,policyReceipt:digest(['customer-auth-gateway',body,key])}],authGateway={body,key,signature:sign(null,customerGatewayBytes(body),pair.privateKey).toString('base64')},p={scope:s,vpc:body.vpc,securityGroup:body.securityGroup,accountId:body.accountId,region:body.region,egressSetDigest:digest(['customer-runtime.egress.v1',rows]),observers:{},authGateway};
describe('customer auth-only egress requires a separate enrolled, qualified private relay, not a security group',()=>{
 it('requires exact scoped still-current independent receipt, closed network and custom customer name',()=>{
 expect(customerEgressQualified(p,rows,at)).toBe(true);expect(customerEgressQualified({...p,authGateway:undefined},rows,at)).toBe(false);
 expect(customerEgressQualified({...p,scope:{...s,environmentId:'other'}},rows,at)).toBe(false);expect(customerEgressQualified(p,rows,at+60000)).toBe(false);
 expect(customerEgressQualified({...p,observers:{runtime:key}},rows,at)).toBe(false);expect(customerEgressQualified({...p,authGateway:{...authGateway,body:{...body,upstreamHost:'otherotherotherother.supabase.co'}}},rows,at)).toBe(false);
 });
 it('only supports explicit basic auth operations on fixed TLS-verified upstream; no generic proxy',()=>{
 for(const [m,path] of [['GET','/auth/v1/user'],['POST','/auth/v1/signup'],['POST','/auth/v1/token?grant_type=password']])expect(customerAuthRelayUpstream(body,body.gatewayHost,m,path)).toBe('https://'+body.upstreamHost+path);
 for(const [m,path] of [['CONNECT','/auth/v1/user'],['GET','/storage/v1/object'],['GET','/rest/v1/data'],['GET','/functions/v1/name'],['GET','/auth/v1/admin/users'],['POST','/auth/v1/token?grant_type=client_credentials'],['GET','/auth/v1/user?redirect_to=https://elsewhere.test/'],['GET','/auth/v1/user/../admin'],['GET','/auth/v1/%75ser']])expect(customerAuthRelayUpstream(body,body.gatewayHost,m,path)).toBeNull();
 expect(customerAuthRelayUpstream(body,'wrong.example','GET','/auth/v1/user')).toBeNull();
 });
});
