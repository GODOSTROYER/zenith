import {GetBucketPolicyCommand,ListObjectsV2Command,GetObjectCommand,type S3Client} from "@aws-sdk/client-s3";
import {gunzipSync} from "node:zlib";
import {isIPv4} from "node:net";
import type {ServeBinding,PublicProbe,AuditHit} from "./types";

const cap=256*1024,outcap=2*1024*1024;
const delivery="logdelivery.elasticloadbalancing.amazonaws.com";
const obj=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==="object"&&!Array.isArray(v);
/** Dedicated operator-owned prefix. Explicit deny is essential: an invented S3 object in a tenant-writable bucket is not an ALB receipt. */
export function protectedDeliveryPolicy(document:unknown,b:ServeBinding):boolean{
 if(!obj(document)||!Array.isArray(document.Statement)||document.Statement.length>40)return false;
 const prefix="arn:aws:s3:::"+b.ingress.logBucket+"/"+b.ingress.logPrefix+"/AWSLogs/"+b.target.accountId+"/*";
 const actions=(v:unknown,op:string)=>[v].flat().includes(op)||[v].flat().includes("s3:*");
 return document.Statement.some(x=>obj(x)&&x.Effect==="Allow"&&obj(x.Principal)&&x.Principal.Service===delivery&&actions(x.Action,"s3:PutObject")&&x.Resource===prefix)
 &&document.Statement.some(x=>obj(x)&&x.Effect==="Deny"&&x.Principal==="*"&&x.Resource===prefix&&actions(x.Action,"s3:PutObject")&&obj(x.Condition)&&Object.keys(x.Condition).length===1
   &&obj(x.Condition.StringNotEquals)&&Object.keys(x.Condition.StringNotEquals).length===1&&x.Condition.StringNotEquals["aws:PrincipalServiceName"]===delivery);
}
// Parse only canonical fields of a request actually recorded by the enrolled ALB. Ignore unknown trailing AWS fields.
export function matchAlbLog(line:string,b:ServeBinding,p:PublicProbe):AuditHit|null{
 if(line.length>16_384)return null;const fields=line.match(/"(?:[^"\\]|\\.)*"|\S+/g);if(!fields||fields.length<23)return null;
 const strip=(v:string)=>v.startsWith('"')&&v.endsWith('"')?v.slice(1,-1):v;
 const f=fields.map(strip), lb=b.ingress.lbArn.split(":loadbalancer/")[1];
 if(f[0]!=="https"&&f[0]!=="h2"||f[2]!==lb||f[8]!=="200"||f[9]!=="200"||f[16]!==b.target.targetGroupArn||f[18]!==b.ingress.host||f[19]!==b.ingress.certificateArn||f[22]!=="forward"||f[23]!==undefined&&f[23]!=="-")return null;
 const roots=f[17].split(";").filter(t=>t.startsWith("Root="));if(roots.length!==1||roots[0]!=="Root="+p.root)return null;
 const req=f[12].split(" ");if(req.length!==3||req[0]!=="GET"||!["HTTP/1.1","HTTP/2.0"].includes(req[2]))return null;
 const goodPath="https://"+b.ingress.host; if(req[1]!==goodPath+b.ingress.path&&req[1]!==goodPath+":443"+b.ingress.path)return null;
 const m=/^([\d.]+):([0-9]+)$/.exec(f[4]);if(!m||!isIPv4(m[1])||Number(m[2])!==b.target.port)return null;
 if(f[25]&&f[25]!=="-"&&f[25]!==f[4]||f[26]&&f[26]!=="-"&&f[26]!=="200")return null;
 const at=Date.parse(f[21]), end=Date.parse(f[1]),prior=Number(f[20]);if(!Number.isFinite(at)||!Number.isFinite(end)||end<at||end-at>30_000||Math.abs(at-Date.parse(p.at))>30_000||!Number.isInteger(prior)||prior<1||prior>50000)return null;
 return {root:p.root,at:new Date(at).toISOString(),ip:m[1],port:Number(m[2]),rulePriority:prior};
}
export async function readAlbAudit(s3:S3Client,b:ServeBinding,p:PublicProbe):Promise<AuditHit[]|null>{
 try{
  const {logBucket:Bucket,logOwner:ExpectedBucketOwner,logPrefix}=b.ingress;
  const policy=await s3.send(new GetBucketPolicyCommand({Bucket,ExpectedBucketOwner}),{abortSignal:AbortSignal.timeout(6000)});
  if(!policy.Policy||policy.Policy.length>48_000||!protectedDeliveryPolicy(JSON.parse(policy.Policy),b))return null;
  const d=new Date(p.at),grid=300_000,minute=Math.floor(d.getTime()/grid)*grid,lb=b.ingress.lbArn.split(":loadbalancer/")[1].replaceAll("/",".");
  const accepted:AuditHit[]=[];const keys=new Set<string>();let total=0,expanded=0;
  const deadline=Date.now()+16_000;
  for(const delta of [-1,0,1,2]){
   const instant=new Date(minute+delta*grid),date=instant.toISOString().slice(0,10),period=date.replaceAll("-","")+"T"+instant.toISOString().slice(11,16).replace(":","")+"Z";
   const Prefix=logPrefix+"/AWSLogs/"+b.target.accountId+"/elasticloadbalancing/"+b.target.region+"/"+date.replaceAll("-","/")+"/"+b.target.accountId+"_elasticloadbalancing_"+b.target.region+"_"+lb+"_"+period+"_";
   if(Date.now()>=deadline)return null;const listed=await s3.send(new ListObjectsV2Command({Bucket,ExpectedBucketOwner,Prefix,MaxKeys:17}),{abortSignal:AbortSignal.timeout(Math.max(1,Math.min(6000,deadline-Date.now())))});
   if(listed.IsTruncated||(listed.Contents??[]).length>16)return null;
   for(const entry of listed.Contents??[]){
    if(!entry.Key?.startsWith(Prefix)||!entry.Key.endsWith(".log.gz")||keys.has(entry.Key)||typeof entry.Size!=="number"||entry.Size<1||entry.Size>cap||!entry.ETag)return null;
    keys.add(entry.Key);total+=entry.Size;if(total>2_000_000)return null;
    const contents=await s3.send(new GetObjectCommand({Bucket,ExpectedBucketOwner,Key:entry.Key,IfMatch:entry.ETag}),{abortSignal:AbortSignal.timeout(Math.max(1,Math.min(6000,deadline-Date.now())))});
    if(!contents.Body||contents.ContentLength!==entry.Size)return null;const stream=contents.Body as AsyncIterable<Uint8Array|string>&{destroy?:()=>void};if(typeof stream[Symbol.asyncIterator]!=="function")return null;
    let got=0;const chunks:Buffer[]=[];try{for await(const part of stream){const len=typeof part==="string"?Buffer.byteLength(part):part.byteLength;got+=len;
    if(!len||got>entry.Size||got>cap||Date.now()>deadline){stream.destroy?.();return null;}chunks.push(Buffer.from(part));}}finally{stream.destroy?.();}
    if(got!==entry.Size)return null;const bytes=Buffer.concat(chunks,got);
    const inflated=gunzipSync(bytes,{maxOutputLength:outcap});expanded+=inflated.byteLength;if(expanded>8*1024*1024)return null;const unzipped=inflated.toString("utf8");
    for(const line of unzipped.split("\n")){const hit=matchAlbLog(line,b,p);if(hit)accepted.push(hit);if(accepted.length>1)return null;}
   }
  }
  return accepted;
 }catch{return null;}
}
