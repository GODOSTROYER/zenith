import {ApiError} from "@/lib/server/errors";
import type {NextRequest} from "next/server";
/** Body is a small flat command with declared keys only. Count real bytes; avoid silent JSON duplicate-member replacement. */
export async function readOrderBody(r:NextRequest):Promise<unknown>{
  const invalid=()=>new ApiError("Invalid request.",400);
  if(r.nextUrl.search||r.headers.get("content-type")?.split(";",1)[0].trim().toLowerCase()!=="application/json"||
    (r.headers.has("content-encoding")&&r.headers.get("content-encoding")!=="identity"))throw invalid();
  const max=2048,declared=r.headers.get("content-length");if(declared!==null&&(!/^\d{1,5}$/.test(declared)||Number(declared)>max))throw invalid();
  const reader=r.body?.getReader();if(!reader)throw invalid();const bytes=new Uint8Array(max);let offset=0;
  try{for(;;){const part=await reader.read();if(part.done)break;
    if(offset+part.value.byteLength>max){await reader.cancel();throw invalid();}bytes.set(part.value,offset);offset+=part.value.byteLength;
  }}finally{reader.releaseLock();}
  try{
    const text=new TextDecoder("utf-8",{fatal:true}).decode(bytes.subarray(0,offset)),result:unknown=JSON.parse(text);
    // Scan *all* complete string tokens after syntax validation; strings inside array values cannot look like keys.
    const seen=new Set<string>();for(const m of text.matchAll(/("(?:[^"\\]|\\.)*")\s*(:)?/g))if(m[2]){const k:string=JSON.parse(m[1]);if(seen.has(k)||!["environmentId","serviceId","profile","operation","requestId","proposalToken","selectedKeys","expectedVersion"].includes(k))throw invalid();seen.add(k);}
    return result;
  }catch{throw invalid();}
}
