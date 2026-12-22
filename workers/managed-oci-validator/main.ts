/** Entrypoint packaged into the separately measured, no-network/no-credential OCI validator; NOT a worker fallback.
 * Trusted launcher supplies ≤16KiB immutable json on FD 3, sealed ustar on stdin, and drains stdout.
 * Frames: type=1 + 64 ASCII key + 4-byte BE length + bytes; success = type=2 + 4-byte BE length + normalized JSON.
 * The private attestor discards ALL frames unless the process exits zero inside its bounded sandbox and the observed
 * image, namespace, cgroup, inputs, output set and private write-once storage all match. This child never signs. */
import {createReadStream} from "node:fs";
import {once} from "node:events";
import {validateInIsolatedProcess} from "../../src/lib/beta/isolated-artifact/validator-core";
import {validationInputSchema} from "../../src/lib/beta/isolated-artifact/validation-contract";
const write=async(b:Uint8Array)=>{if(!process.stdout.write(b))await once(process.stdout,"drain");};
function length(n:number){const head=Buffer.alloc(4);head.writeUInt32BE(n,0);return head;}
async function main(){
 if(process.argv.length!==2||process.getuid?.()!==10001||Object.keys(process.env).length!==0)throw Error("unqualified parser");
 const config:Buffer[]=[];let n=0;for await(const b of createReadStream("",{fd:3,autoClose:true})){n+=b.length;if(n>16384)throw Error("input envelope");config.push(b);}
 const input=validationInputSchema.parse(JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(Buffer.concat(config))));
 const result=await validateInIsolatedProcess(input,process.stdin,async(key,bytes)=>{await write(Buffer.from([1]));await write(Buffer.from(key,"ascii"));await write(length(bytes.length));await write(bytes);});
 const json=Buffer.from(JSON.stringify(result));if(json.length>32768)throw Error("unqualified output");
 await write(Buffer.from([2]));await write(length(json.length));await write(json);
}
void main().catch(()=>{process.exitCode=1;});
