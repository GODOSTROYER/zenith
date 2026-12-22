/** Compile only this checked-in benign test source. Never compile/execute a connected
 * repository. Resulting bytes are the bytes put in the synthetic private archive. */
import {execFile,spawn} from 'node:child_process';
import {once} from 'node:events';
import {readFile,mkdtemp,rm} from 'node:fs/promises';
import {get} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {promisify} from 'node:util';
import {createHash} from 'node:crypto';
const compile=promisify(execFile);
function readTrustedLocal(port:number,path:string){return new Promise<{status?:number;text:string}>((resolve,reject)=>{
 const req=get({hostname:'127.0.0.1',port,path,timeout:2500,agent:false},res=>{let text='';res.setEncoding('utf8');res.on('data',d=>{if(text.length>2048){req.destroy(Error('Fixture response too large'));return;}text+=d;});res.on('end',()=>resolve({status:res.statusCode,text}));});
 req.once('timeout',()=>req.destroy(Error('Fixture did not answer')));req.once('error',reject);
});}
export async function portfolioArchiveFiles(release:'A'|'B'|'C'='A'){
 if(process.env.NODE_ENV!=='test'||process.arch!=='x64'||process.platform!=='linux')throw Error('Opt-in fixture requires owned Linux/amd64 compiler.');
 const dir=await mkdtemp(join(tmpdir(),'zenith-portfolio-fixture-')),app=join(dir,'app');
 try{
  const source=new URL('./portfolio.c',import.meta.url);
  const env={PATH:'/usr/bin:/bin',HOME:dir,LANG:'C',TMPDIR:dir,NODE_ENV:'test'} as const;
  await compile('/usr/bin/cc',['-static','-DPORTFOLIO_RELEASE="'+release+'"','-Os','-s','-Wl,--build-id=none','-Wall','-Wextra','-Werror',source.pathname,'-o',app],{cwd:dir,env,timeout:20000,maxBuffer:8192});
  const imageBytes=await readFile(app);
  if(imageBytes.subarray(0,4).toString('hex')!=='7f454c46'||imageBytes.readUInt16LE(18)!==62||imageBytes.length>2*1024*1024)throw Error('Local binary is not bounded Linux/amd64 ELF.');
  const child=spawn(app,['--fixture-loopback'],{cwd:dir,env,stdio:['ignore','pipe','ignore']});const closed=once(child,'close');
  try{
   const [line]=await once(child.stdout,'data',{signal:AbortSignal.timeout(4000)});const addr=/^127\.0\.0\.1:(\d{1,5})\n$/.exec(String(line));if(!addr)throw Error('Wrong local website bind');
   const port=Number(addr[1]);if(port<1024||port>65535)throw Error('Wrong test port');
   const [home,health,wrong]=await Promise.all(['/', '/healthz','/missing'].map(p=>readTrustedLocal(port,p)));
   if(home.status!==200||!home.text.includes('<h1>Portfolio</h1><p>Release '+release+'</p>')||health.status!==200||health.text!=='ok\n'||wrong.status!==404)throw Error('Independent portfolio smoke failed.');
  }finally{child.kill();await closed;}
  const Dockerfile='FROM scratch\nCOPY app /app\nUSER 10001:10001\nEXPOSE 8080\nHEALTHCHECK CMD ["/app","http://127.0.0.1:8080/healthz"]\nENTRYPOINT ["/app"]\n';
  return {Dockerfile,app:imageBytes,'README.md':'# Portfolio\nA private-repository test site. Immutable executable SHA-256: '+createHash('sha256').update(imageBytes).digest('hex')+'\n'};
 }finally{await rm(dir,{recursive:true,force:true});}
}
