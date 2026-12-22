/** Private, mTLS + pinned peer SPKI. A job request carries no registry/runtime credential.
 * The independent source signer & host/destruction monitor attestations are verified above this transport.
 * Absent response or a broken channel is never interpreted as a missing job. */
import {request} from "node:https";
import {checkServerIdentity} from "node:tls";
import {X509Certificate,createHash} from "node:crypto";
import type {IncomingMessage} from "node:http";
import type {StageClaim} from "../../execution-protocol/contracts";
import {refDigest,type MicroVmBroker} from "./types";
import type {ManagedQualification} from "./policy";
import type {SealedValidationReader} from "../../isolated-artifact/validation-contract";
export interface OperatorMtls {host:string;ca:string;cert:string;key:string;spki:string;}
const nope=()=>new Error("Protected managed worker transport unavailable");
export function pinnedBroker(m:OperatorMtls,q:Pick<ManagedQualification,"brokerHost"|"brokerTlsSpki">){
 if(m.host!==q.brokerHost||m.spki!==q.brokerTlsSpki||!m.ca||!m.cert||!m.key)throw nope();
 async function response(method:"GET"|"PUT",path:string,payload?:unknown):Promise<IncomingMessage>{
  // Only internal caller-selected literal paths and digest components; never open returned URLs.
  if(!/^\/v1\/[a-z-]+\/[a-f0-9]{64}(?:\/[a-z-]+)?$/.test(path))throw nope();
  const data=payload===undefined?undefined:Buffer.from(JSON.stringify(payload));if(data&&data.length>32768)throw nope();
  return new Promise((resolve,reject)=>{const req=request({protocol:"https:",hostname:m.host,port:443,servername:m.host,path,method,
    ca:m.ca,cert:m.cert,key:m.key,rejectUnauthorized:true,minVersion:"TLSv1.3",agent:false,signal:AbortSignal.timeout(30000),maxHeaderSize:8192,
    checkServerIdentity:(host,cert)=>{const err=checkServerIdentity(host,cert);if(err)return err;
      const raw=new X509Certificate(cert.raw).publicKey.export({type:"spki",format:"der"});return createHash("sha256").update(raw).digest("hex")===m.spki?undefined:nope();},
    headers:{"accept-encoding":"identity",...(data?{"content-type":"application/json","content-length":data.length}:{})}},
    res=>{if(res.statusCode!==200||res.headers["content-encoding"]&&res.headers["content-encoding"]!=="identity"){res.destroy();reject(nope());}else resolve(res);});
    req.on("error",()=>reject(nope())); req.end(data);});
 }
 async function json(method:"GET"|"PUT",path:string,body?:unknown){const r=await response(method,path,body);const parts:Buffer[]=[];let n=0;
  try{if(r.headers["content-type"]?.split(";")[0]!=="application/json")throw nope();
   for await(const v of r){n+=v.length;if(n>32768)throw nope();parts.push(v);}return JSON.parse(Buffer.concat(parts).toString("utf8")) as unknown;
  }finally{r.destroy();}}
 const fence=(c:StageClaim)=>({scopeDigest:refDigest(c),claimId:c.claimId,generation:c.generation,operationFence:c.operationFence,validUntil:c.validUntil});
 const broker:MicroVmBroker={
  observeJob:j=>json("GET","/v1/jobs/"+j.jobId),observeDestruction:j=>json("GET","/v1/jobs/"+j.jobId+"/destruction"),
  async startOnce(j,c){await json("PUT","/v1/jobs/"+j.jobId,{job:j,fence:fence(c)});},
  async destroyOnce(j,c){await json("PUT","/v1/jobs/"+j.jobId+"/destruction",{specDigest:j.specDigest,fence:fence(c)});},
 };
 async function binary(path:string,size:number,limit:number){
  if(!Number.isSafeInteger(size)||size<=0||size>limit)throw nope();
  const r=await response("GET",path),parts:Buffer[]=[];let n=0;
  try{if(r.headers["content-type"]!=="application/octet-stream"||Number(r.headers["content-length"])!==size)throw nope();
   for await(const b of r){n+=b.length;if(n>size)throw nope();parts.push(b);}if(n!==size)throw nope();return Buffer.concat(parts,n);
  }finally{r.destroy();}}
 const readLog=(jobId:string,size:number)=>binary("/v1/jobs/"+jobId+"/stdout",size,1048576);
 const validator:SealedValidationReader={statement:id=>json("GET","/v1/validations/"+id),blob:(key,size)=>binary("/v1/objects/"+key,size,67108864)};
 return {broker,validator,readLog,readSource:(c:StageClaim)=>json("GET","/v1/sources/"+refDigest(c)),json};
}
