/** Separate private ledger enrollment. Neither switch enables AWS, a credential store, or a connection. */
import {executionIngress} from "@/lib/beta/execution-ingress";
export function externalRequestIngress(env:Readonly<Record<string,string|undefined>>=process.env){
  const stage=env.ZENITH_BETA_EXTERNAL_CONNECTION_REQUESTS;
  if(stage!=="review"&&stage!=="request")return;
  const base=executionIngress(env);
  return base?{origin:base.origin,stage}:undefined;
}
export function externalRequestProject(path:string):string|undefined{
  const parts=path.split("/");
  if(parts.length!==5||parts[0]!==""||parts[1]!=="api"||parts[2]!=="projects"||parts[4]!=="external-connection-requests")return;
  try{
    const id=decodeURIComponent(parts[3]);
    if(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(id)&&encodeURIComponent(id)===parts[3])return id;
  }catch{/* Noncanonical encoded paths never select an existing record. */}
}
type BrowserRead={method:string;nextUrl:{origin:string;pathname:string};headers:Pick<Headers,"get"|"has">};
export function externalRequestBoundary(req:BrowserRead,mode:"GET"|"POST",cfg=externalRequestIngress()):boolean{
  if(!cfg||req.method!==mode||req.nextUrl.origin!==cfg.origin||!externalRequestProject(req.nextUrl.pathname))return false;
  const h=req.headers,origin=h.get("origin"),site=h.get("sec-fetch-site");
  if((mode==="POST"||origin!==null)&&origin!==cfg.origin)return false;
  return (site===null||site==="same-origin")&&!["authorization","x-zenith-actor","x-zenith-actor-key"].some(k=>h.has(k));
}
