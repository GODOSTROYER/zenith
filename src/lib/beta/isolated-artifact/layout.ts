/** No filesystem, shell, cloud SDK, credentials or external access. Strict bounded single-platform OCI subset.
 * Parse the sealed POSIX ustar in memory without extracting files. Unsupported layouts fail closed.
 * Run this in a memory/CPU-limited no-credential process in production; a parser is not a VM boundary. */
import {bytesDigest} from "./bytes";
export {bytesDigest} from "./bytes";
import {createGunzip} from "node:zlib";
import {Readable} from "node:stream";
import {OCI_CONFIG,OCI_GZIP,OCI_INDEX,OCI_LAYER,OCI_MANIFEST} from "./contracts";

import {approvedBaseSchema,type ApprovedOciBase} from "./base";

const MiB=1024*1024;
export const MAX_OCI_BYTES=256*MiB;
const MAX_BLOB=64*MiB,MAX_LAYER_BYTES=256*MiB,MAX_FILES=65536;
const bad=():never=>{throw new Error("Unsupported or inconsistent sealed OCI layout");};

const utf8=new TextDecoder("utf-8",{fatal:true});
async function bounded(stream:AsyncIterable<Uint8Array>,limit:number){
  let size=0; const chunks:Buffer[]=[];
  for await(const v of stream){if(!(v instanceof Uint8Array)||!v.length||v.length>limit-size||chunks.length>=65536)bad();
    size+=v.length;chunks.push(Buffer.from(v));}
  if(!size)bad();return Buffer.concat(chunks,size);
}
const zero=(b:Buffer)=>b.every(x=>x===0);
const field=(buf:Buffer)=>{const n=buf.indexOf(0);if(n>=0&&!zero(buf.subarray(n)))return bad();return buf.subarray(0,n<0?buf.length:n).toString("latin1");};
const octal=(buf:Buffer)=>{const v=buf.toString("latin1");if(!/^ *[0-7]{1,12}[\0 ]*$/.test(v))return bad();return parseInt(v.replace(/[\0 ]/g,""),8);};
function path(s:string,dir:boolean){if(!/^[A-Za-z0-9_.+@:%=, {}()\/-]{1,255}$/.test(s)||s.startsWith("/"))return bad();
  if(s.startsWith("./"))s=s.slice(2);if(dir&&s.endsWith("/"))s=s.slice(0,-1);
  if(dir&&(s===""||s==="."))return ".";if(s.split("/").some(p=>!p||p==="."||p===".."))return bad();return s;}
/** No GNU/PAX overrides, sparse metadata, hard/symbolic links, devices, setuid or duplicate filenames. */
function tar(buf:Buffer,cap:number,visit:(p:string,b:Buffer,dir:boolean)=>void){
  if(buf.length%512||buf.length<1024)bad();let off=0;const seen=new Set<string>();
  while(off+512<=buf.length){const h=buf.subarray(off,off+512);off+=512;
    if(zero(h)){if(off+512>buf.length||!zero(buf.subarray(off)))bad();return seen.size;}
    if(h.subarray(257,263).toString("latin1")!=="ustar\0"||h.subarray(263,265).toString("latin1")!=="00")bad();
    let sum=0;for(let i=0;i<512;i++)sum+=i>=148&&i<156?32:h[i];if(octal(h.subarray(148,156))!==sum)bad();
    const type=h[156],dir=type===53;if(!dir&&type!==48&&type!==0)bad();
    if((octal(h.subarray(100,108))&0o7000)!==0||field(h.subarray(157,257))!=="")bad();
    const pre=field(h.subarray(345,500)), p=path((pre?pre+"/":"")+field(h.subarray(0,100)),dir);
    const n=octal(h.subarray(124,136));if((dir&&n!==0)||n>buf.length-off||seen.size>=cap||seen.has(p))bad();
    seen.add(p);visit(p,buf.subarray(off,off+n),dir);const end=off+Math.ceil(n/512)*512;
    if(end>buf.length||!zero(buf.subarray(off+n,end)))bad();off=end;
  } return bad();
}
type Obj=Record<string,unknown>;
const obj=(v:unknown):Obj=>v&&typeof v==="object"&&!Array.isArray(v)?v as Obj:bad();
const exact=(o:Obj,keys:string[])=>{if(Object.keys(o).some(k=>!keys.includes(k)))bad();};
function json(bytes:Buffer,max:number):Obj{
 if(bytes.length>max)return bad();const text=utf8.decode(bytes);
 // JSON.parse accepts duplicate member names. Different OCI consumers must not interpret two different graphs.
 const parsed:unknown=JSON.parse(text);const stack:(Set<string>|null)[]=[];
 for(let i=0;i<text.length;i++){const c=text[i];if(c==="{")stack.push(new Set());else if(c==="[")stack.push(null);
   else if(c==="}"||c==="]")stack.pop();else if(c==='"'){const begin=i;for(++i;i<text.length;i++){if(text[i]==="\\")i++;else if(text[i]==='"')break;}
     let j=i+1;while(j<text.length&&/\s/.test(text[j]))j++;
     if(text[j]===":"){const key=JSON.parse(text.slice(begin,i+1)), keys=stack.at(-1);if(!keys||keys.has(key))bad();keys!.add(key);}
   }if(stack.length>32)bad();}
 return obj(parsed);
}
const ds=(d:unknown)=>{const o=obj(d);exact(o,["mediaType","digest","size","platform","annotations"]);
 if(typeof o.digest!=="string"||o.digest.match(/^sha256:[a-f0-9]{64}$/)?.[0]!==o.digest||
  !Number.isSafeInteger(o.size)||Number(o.size)<1||Number(o.size)>MAX_BLOB)bad();
 if(o.annotations){const a=obj(o.annotations);exact(a,["org.opencontainers.image.ref.name","io.containerd.image.name"]);
   if(Object.values(a).some(v=>typeof v!=="string"||v.length>200))bad();}
 return {digest:o.digest as string,size:Number(o.size),mediaType:o.mediaType,platform:o.platform};
};
export type ValidatedOci = Readonly<{imageDigest:string;manifest:string;layoutDigest:string; blobs:ReadonlyMap<string,Buffer>}>;
/** Independent bytes-only validation; outer archive, manifest and decompressed layer hashes are distinct. */
export async function validateSealedOci(source:AsyncIterable<Uint8Array>,seal:{byteLength:number;layoutDigest:string},base?:ApprovedOciBase):Promise<ValidatedOci>{
 if(!Number.isSafeInteger(seal.byteLength)||seal.byteLength<1||seal.byteLength>MAX_OCI_BYTES)bad();
 if(base&&!approvedBaseSchema.safeParse(base).success)bad();
 const bytes=await bounded(source,seal.byteLength);if(bytes.length!==seal.byteLength||bytesDigest(bytes)!==seal.layoutDigest)bad();
 const entries=new Map<string,Buffer>();tar(bytes,80,(p,b,dir)=>{
   if(dir){if(![".","blobs","blobs/sha256"].includes(p))bad();return;}
   if(!["index.json","oci-layout"].includes(p)&&!/^blobs\/sha256\/[a-f0-9]{64}$/.test(p))bad();
   if(b.length>MAX_BLOB)bad();entries.set(p,b);});
 const take=(p:string)=>{const v=entries.get(p);if(!v)return bad();entries.delete(p);return v;};
 const layout=json(take("oci-layout"),128);exact(layout,["imageLayoutVersion"]);if(layout.imageLayoutVersion!=="1.0.0")bad();
 const index=json(take("index.json"),64*1024);exact(index,["schemaVersion","mediaType","manifests"]);
 if(index.schemaVersion!==2||(index.mediaType!==undefined&&index.mediaType!==OCI_INDEX)||!Array.isArray(index.manifests)||index.manifests.length!==1)bad();
 const md=ds((index.manifests as unknown[])[0]);if(md.mediaType!==OCI_MANIFEST)bad();
 if(md.platform!==undefined){const p=obj(md.platform);exact(p,["architecture","os"]);if(p.architecture!=="amd64"||p.os!=="linux")bad();}
 const blob=(d:ReturnType<typeof ds>)=>{const b=take("blobs/sha256/"+d.digest.slice(7));if(b.length!==d.size||bytesDigest(b)!==d.digest)bad();return b;};
 const mb=blob(md),manifest=json(mb,512*1024);exact(manifest,["schemaVersion","mediaType","config","layers"]);
 if(manifest.schemaVersion!==2||manifest.mediaType!==OCI_MANIFEST||!Array.isArray(manifest.layers)||manifest.layers.length<1||manifest.layers.length>32)bad();
 const cd=ds(manifest.config);if(cd.mediaType!==OCI_CONFIG||cd.platform!==undefined)bad();const cb=blob(cd),config=json(cb,512*1024);
 if(config.architecture!=="amd64"||config.os!=="linux"||config["os.features"]!==undefined||config.variant!==undefined)bad();
 const root=obj(config.rootfs),layers=manifest.layers as unknown[];exact(root,["type","diff_ids"]);
 if(root.type!=="layers"||!Array.isArray(root.diff_ids)||root.diff_ids.length!==layers.length)bad();
 if(base&&layers.length<=base.layers.length)bad(); // require an explicit app-generated layer, not just a public base
 const blobs=new Map<string,Buffer>([[cd.digest,cb]]);let inflated=0,files=0;
 for(let i=0;i<layers.length;i++){const d=ds(layers[i]);if(![OCI_GZIP,OCI_LAYER].includes(d.mediaType as string)||d.platform!==undefined)bad();
   const compressed=blobs.get(d.digest)??blob(d);if(compressed.length!==d.size)bad();
   const remain=MAX_LAYER_BYTES-inflated;if(remain<=0)bad();
   const raw=d.mediaType===OCI_GZIP?await bounded(Readable.from([compressed]).pipe(createGunzip()),remain):compressed;
   if(raw.length>remain||bytesDigest(raw)!==(root.diff_ids as unknown[])[i])bad();
   inflated+=raw.length;
   const approved=base?.layers[i];
   if(approved){if(d.digest!==approved.digest||d.size!==approved.byteLength||raw.length!==approved.expandedBytes||bytesDigest(raw)!==approved.diffId)bad();
    files+=approved.entryCount; // Exact immutable base bytes; no extraction, no trusting anything read from a base path.
   }else files+=tar(raw,Math.min(MAX_FILES-files,16384),(name)=>{
    if(base&&name!=="."&&name!=="app"&&!name.startsWith("app/"))bad(); // qualified bases attest no pre-existing /app or alias
    if(name.split("/").some(part=>part.startsWith(".wh.")))bad();
   });
   if(files>MAX_FILES)bad();blobs.set(d.digest,compressed);
 }
 if(entries.size||!files)bad();
 return {imageDigest:md.digest,manifest:utf8.decode(mb),layoutDigest:seal.layoutDigest,blobs};
}
