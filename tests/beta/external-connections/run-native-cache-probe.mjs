// Disposable Linux test launcher. Never accepts a service URL, credentials or
// an existing server. Remains outside the test worker so cleanup also runs if
// that worker terminates before Vitest's afterAll.
import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { mkdtemp, readFile, readdir, realpath, rm, stat } from "node:fs/promises";
import { basename, dirname, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";

const args = process.argv.slice(2);
if (typeof process.getuid !== "function" || process.getuid() === 0 || Number(process.versions.node.split(".")[0]) !== 22 ||
    args.some(x => !["--engine=redis", "--engine=valkey", "--positive-only"].includes(x)) || args.filter(x => x.startsWith("--engine=")).length > 1)
  throw Error("Expected non-root Linux, Node 22 and a fixed optional engine selection.");
const hint = process.env.ZENITH_CACHE_NATIVE_TEST_STAGE;
if (!hint || !isAbsolute(hint)) throw Error("A previously verified local Debian artifact stage is required.");
const stage = await realpath(hint), repo = fileURLToPath(new URL("../../../", import.meta.url));
const root = await mkdtemp("/tmp/zenith-standalone-cache-suite-");
const allowedBinaries = await Promise.all(["redis", "valkey"].map(x => realpath(join(stage, "usr/bin", x + "-server"))));
if (allowedBinaries.some(x => !x.startsWith(stage + "/"))) throw Error("Unexpected fixture binary.");
let child, interrupted = false;
function stop() { interrupted = true; if (child?.pid) { try { process.kill(-child.pid, "SIGTERM"); } catch {} } }
process.once("SIGTERM", stop); process.once("SIGINT", stop);
async function cleanup() {
  if (dirname(root) !== "/tmp" || !basename(root).startsWith("zenith-standalone-cache-suite-") || (await stat(root)).uid !== process.getuid()) throw Error("Unowned fixture directory.");
  for (const entry of await readdir(root, {withFileTypes:true})) {
    if (!entry.isDirectory() || !entry.name.startsWith("zenith-cache-probe-")) continue;
    const d = join(root,entry.name); let text;
    try {text = await readFile(join(d,"child.pid"),"utf8");} catch {continue;}
    if (!/^[1-9][0-9]{0,8}$/.test(text)) throw Error("Unexpected owned child marker.");
    const proc = "/proc/"+text;
    const belongs = async () => {
      try {return (await stat(proc)).uid === process.getuid() && (await realpath(proc+"/cwd")) === d && allowedBinaries.includes(await realpath(proc+"/exe"));}
      catch {return false;}
    };
    if (await belongs()) {
      process.kill(Number(text),"SIGTERM");
      for (let i=0;i<40 && await belongs();i++) await delay(50);
      if (await belongs()) {process.kill(Number(text),"SIGKILL");await delay(200);}
      if (await belongs()) throw Error("An owned cache fixture failed to stop.");
    }
  }
  await rm(root,{recursive:true,force:true});
}
try {
  // One engine/process at a time, one Vitest worker. No ambient credentials,
  // proxy, TLS overrides, package patches or client options enter the test.
  const selected = args.find(x => x.startsWith("--engine="))?.split("=")[1];
  const engines = selected ? [selected] : ["redis","valkey"];
  for (const engine of engines) {
    const suite = "tests/beta/external-connections/redis-probe-native.test.ts";
    const vitest = ["node_modules/vitest/vitest.mjs","run","--pool=forks","--maxWorkers=1","--reporter=verbose",suite];
    if (args.includes("--positive-only")) vitest.push("-t","does exactly one named AUTH");
    const env={NODE_ENV:"test",LANG:"C",LC_ALL:"C",TZ:"UTC",HOME:root,TMPDIR:root,
      PATH:dirname(process.execPath)+":/usr/bin:/bin",NODE_PATH:join(stage,"usr/share/nodejs"),
      ZENITH_CACHE_NATIVE_TEST_STAGE:stage,ZENITH_CACHE_NATIVE_TEST_ROOT:root,ZENITH_CACHE_NATIVE_TEST_ENGINE:engine};
    child=spawn(process.execPath,vitest,{cwd:repo,env,stdio:"inherit",detached:true});
    const current=child;
    const hard=setTimeout(()=>{try{process.kill(-current.pid,"SIGKILL");}catch{}},75000);
    let result;
    try {result=await new Promise((resolve,reject)=>{current.once("error",reject);current.once("exit",(code,signal)=>resolve({code,signal}));});} finally {clearTimeout(hard);child=undefined;}
    if (result.code !== 0 || result.signal || interrupted) {process.exitCode=1;break;}
  }
} finally {
  await cleanup();process.removeListener("SIGTERM",stop);process.removeListener("SIGINT",stop);
  console.log("Disposable cache fixture files and owned server processes cleaned.");
}
