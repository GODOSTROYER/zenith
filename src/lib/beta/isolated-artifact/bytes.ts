import {createHash} from "node:crypto";
/** Content-address bytes only; does not load the archive parser, decompressor, or cloud SDK. */
export const bytesDigest=(v:Uint8Array|string)=>"sha256:"+createHash("sha256").update(v).digest("hex");
