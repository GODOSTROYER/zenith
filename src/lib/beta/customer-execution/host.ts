/** Mode-specific pinned operator observer and builder. API/guest settings cannot select a host,
 * identity, destination URL or request body. There is no redirect/proxy or ambient TLS auth. */
import {request} from 'node:https';
import {checkServerIdentity} from 'node:tls';
import {X509Certificate,createHash} from 'node:crypto';
import {readFile,stat} from 'node:fs/promises';
import {isAbsolute} from 'node:path';
import type {IncomingMessage} from 'node:http';
import type {StageClaim} from '../execution-protocol/contracts';
import {customerClaimDigest} from './evidence';
import type {CustomerExecutionPolicy as Policy} from './policy';
export interface CustomerHost{
 observe(c:StageClaim):Promise<unknown>; start(c:StageClaim,request:Record<string,unknown>):Promise<void>;
 detail(c:StageClaim):Promise<unknown>;log(c:StageClaim,length:number):Promise<Uint8Array>;
}
export type HostConfig={hostname:string;pin:string;caFile:string;certFile:string;keyFile:string};
const bad=():never=>{throw Error('Customer operator channel unavailable');};
export function readCustomerHostConfig():HostConfig|null{
 const {ZENITH_CUSTOMER_EXECUTION_HOST:hostname,ZENITH_CUSTOMER_EXECUTION_TLS_SPKI:pin,ZENITH_CUSTOMER_EXECUTION_CA_FILE:caFile,ZENITH_CUSTOMER_EXECUTION_CERT_FILE:certFile,ZENITH_CUSTOMER_EXECUTION_KEY_FILE:keyFile}=process.env;
 if(!hostname||!pin||!caFile||!certFile||!keyFile||! /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(hostname)||! /^[a-f0-9]{64}$/.test(pin)||![caFile,certFile,keyFile].every(s=>isAbsolute(s)&&!s.includes('..')))return null;
 return {hostname,pin,caFile,certFile,keyFile};
}
export async function customerHost(p:Policy,cfg:HostConfig):Promise<CustomerHost>{
 if(p.brokerHost!==cfg.hostname||p.brokerSpki!==cfg.pin)return bad();
 const pem=async(f:string)=>{const st=await stat(f);if(!st.isFile()||st.size>32768||st.size<64)return bad();return readFile(f);};
 const [ca,cert,key]=await Promise.all([pem(cfg.caFile),pem(cfg.certFile),pem(cfg.keyFile)]);
 const call=(c:StageClaim,verb:'GET'|'PUT',asset:'observation'|'submission'|'detail'|'log',payload?:unknown):Promise<IncomingMessage>=>{
  const body=payload===undefined?undefined:Buffer.from(JSON.stringify(payload),'utf8');if(body&&body.length>32768)return bad();
  return new Promise((resolve,reject)=>{const h=request({hostname:p.brokerHost,port:443,servername:p.brokerHost,method:verb,path:'/v1/customer/stages/'+customerClaimDigest(c)+'/'+asset,
   ca,cert,key,rejectUnauthorized:true,minVersion:'TLSv1.3',agent:false,maxHeaderSize:8192,signal:AbortSignal.timeout(15000),
   checkServerIdentity:(host,certificate)=>{const e=checkServerIdentity(host,certificate);if(e)return e;
    return createHash('sha256').update(new X509Certificate(certificate.raw).publicKey.export({type:'spki',format:'der'})).digest('hex')===cfg.pin?undefined:Error('Pinned customer authority unavailable');},
   headers:{'accept-encoding':'identity',...(body?{'content-type':'application/json','content-length':body.length}:{})}},
   res=>{if(res.statusCode!==200||res.headers['content-encoding']&&res.headers['content-encoding']!=='identity'){res.destroy();reject(Error('Customer observation unavailable'));}else resolve(res);});
   h.on('error',reject);h.end(body);});
 };
 const bounded=async(r:IncomingMessage,cap:number)=>{let n=0;const result:Buffer[]=[];try{for await(const v of r){n+=v.length;if(n>cap||result.length>65536)return bad();result.push(v);}return Buffer.concat(result,n);}finally{r.destroy();}};
 const json=async(c:StageClaim,verb:'GET'|'PUT',asset:'observation'|'submission'|'detail',input?:unknown)=>{const r=await call(c,verb,asset,input);if(r.headers['content-type']?.split(';')[0]!=='application/json'){r.destroy();return bad();}return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await bounded(r,32768))) as unknown;};
 const binary=async(c:StageClaim,a:'log',length:number)=>{const r=await call(c,'GET',a);if(r.headers['content-type']!=='application/octet-stream'||r.headers['content-length']!==String(length)){r.destroy();return bad();}return r;};
 return {observe:c=>json(c,'GET','observation'),detail:c=>json(c,'GET','detail'),start:async(c,v)=>{await json(c,'PUT','submission',v);},
  log:async(c,n)=>bounded(await binary(c,'log',n),n)};
}
