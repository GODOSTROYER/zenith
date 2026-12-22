// Opt-in local proof for the example’s production database function. No existing DB/URL is accepted.
// The fixture owner creates one temporary, non-privileged reader; the app itself never writes.
import {execFileSync} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {existsSync,readFileSync} from 'node:fs';
import {access,chmod,mkdtemp,readFile,realpath,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {basename,dirname,isAbsolute,join,resolve} from 'node:path';
import {createRequire} from 'node:module';
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';

const sampleModule=new URL('../../examples/github/express-postgres/sample.mjs',import.meta.url).href;
const fromExample=createRequire(new URL('../../examples/github/express-postgres/package.json',import.meta.url));
  if (process.argv[2]!=='--pg-bin'||process.argv.length!==4||!isAbsolute(process.argv[3])||process.getuid?.()===0) {
    console.error('Usage (non-root only): node scripts/starters/verify-express-postgres.mjs --pg-bin /absolute/path/to/postgresql/17/bin');
    process.exitCode=2;
  } else {
    const driver=fromExample.resolve('postgres');
    const installed=JSON.parse(await readFile(join(dirname(dirname(dirname(driver))),'package.json'),'utf8'));
    assert.equal(installed.name,'postgres');assert.equal(installed.version,'3.4.7');
    const bin=await realpath(process.argv[3]), base=await mkdtemp(join(tmpdir(),'zenith-starter-pg-'));
    const data=join(base,'data'), pwfile=join(base,'owner-pw'), root=join(base,'ca.pem'), leaf=join(base,'server.pem'), key=join(base,'server.key');
    const owner=randomBytes(24).toString('hex'), reader=randomBytes(24).toString('hex'), log=join(base,'server.log');
    const env={PATH:bin+':/usr/bin:/bin',HOME:base,LANG:'C',LC_ALL:'C',TZ:'UTC'};
    let started=false;
    const run=(file,args,extra={},input)=>{try{return execFileSync(file,args,{env:{...env,...extra},input,stdio:'pipe',timeout:18000});}
      catch(e) {
        // Only before accepting connections: this is a new, empty PG and cannot have SQL or role credentials in its boot log.
        if (basename(file)==='pg_ctl' && args.at(-1)==='start' && existsSync(log)) {
          const first=readFileSync(log,'utf8').split('\n').filter(line=>/FATAL:|PANIC:|could not|cannot|invalid|unrecognized|Address already in use/i.test(line)).slice(0,2).join('; ').replaceAll(base,'<temporary>');
          if (first) throw Error('Disposable PG failed to start: '+first);
        }
        throw Error('Disposable fixture failed at '+basename(file)+' ('+(e.code??e.status??'not available')+'); no external target was used.');
      }};
    try {
      assert.match(run(join(bin,'postgres'),['--version']).toString(),/PostgreSQL\) 17\./);
      await writeFile(pwfile,owner,{mode:0o600});
      const share=resolve(bin,'../../../..','share/postgresql',basename(dirname(bin)));
      const relocated=await access(join(share,'postgres.bki')).then(()=>true,()=>false);
      run(join(bin,'initdb'),['-D',data,'-U','fixture_owner','--auth-local=trust','--auth-host=scram-sha-256','--encoding=UTF8','--no-locale','--pwfile',pwfile,...(relocated?['-L',share]:[])]);
      await rm(pwfile);
      run('/usr/bin/openssl',['req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN=Local example CA','-addext','basicConstraints=critical,CA:TRUE','-keyout',join(base,'ca.key'),'-out',root]);
      run('/usr/bin/openssl',['req','-new','-newkey','rsa:2048','-nodes','-subj','/CN=localhost','-keyout',key,'-out',join(base,'server.csr')]);
      const ext=join(base,'extensions');await writeFile(ext,'basicConstraints=critical,CA:FALSE\nsubjectAltName=DNS:localhost\nextendedKeyUsage=serverAuth\n',{mode:0o600});
      run('/usr/bin/openssl',['x509','-req','-in',join(base,'server.csr'),'-CA',root,'-CAkey',join(base,'ca.key'),'-CAcreateserial','-days','1','-sha256','-extfile',ext,'-out',leaf]);await chmod(key,0o600);
      // Fail closed if our dedicated IPv4 loopback port is occupied. Admin setup is
      // possible ONLY on IPv4 loopback, with this run's unique CA, password and directory.
      run(join(bin,'pg_ctl'),['-D',data,'-l',log,'-o',`-h 127.0.0.1 -p 5432 -k '' -c ssl=on -c ssl_cert_file=${leaf} -c ssl_key_file=${key} -c log_line_prefix=%u: -c max_connections=8 -c shared_buffers=16MB`,'-s','-w','start']);
      started=true;
      const psql=(input)=>run(join(bin,'psql'),['-X','-A','-t','-q','-v','ON_ERROR_STOP=1','-h','localhost','-p','5432','-d','postgres','-U','fixture_owner','-f','-'],{PGHOSTADDR:'127.0.0.1',PGSSLMODE:'verify-full',PGSSLROOTCERT:root,PGPASSWORD:owner},input).toString().trim();
      assert.equal(await realpath(psql('SHOW data_directory;')),await realpath(data));
      psql("CREATE ROLE example_reader LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT PASSWORD '"+reader+"';\nALTER ROLE example_reader SET log_statement='all';\n");
      // This executable is created only in the fresh 0700 temp directory, after asserting
      // cluster identity. There is no publicly callable child CLI or network target input.
      const child=join(base,'owned-check.mjs');
      await writeFile(child,`import assert from 'node:assert/strict';
import {createSampler} from ${JSON.stringify(sampleModule)};
import postgres from ${JSON.stringify(pathToFileURL(driver).href)};
const result=await createSampler('postgresql://example_reader:'+process.env.LOCAL_FIXTURE_PASSWORD+'@localhost:5432/postgres',postgres)();
assert.deepEqual(result, process.argv[2]==='valid'?{status:200,body:{database:'matched',sample:1}}:{status:503,body:{database:'unavailable'}});
`,{mode:0o600});
      for (const state of ['valid','wrong-password','wrong-trust'])
        run(process.execPath,['--dns-result-order=ipv4first',child,state],{LOCAL_FIXTURE_PASSWORD:state==='wrong-password'?randomBytes(24).toString('hex'):reader,...(state==='wrong-trust'?{}:{NODE_EXTRA_CA_CERTS:root})});
      const audit=(await readFile(log,'utf8')).split(/\n/).filter(line=>line.includes('example_reader:') && /(?:statement:|execute )/.test(line));
      assert.ok(audit.some(l=>/begin read only/i.test(l)));assert.equal(audit.filter(l=>l.includes('select pg_catalog.current_database()')).length,1);
      assert.ok(audit.some(l=>/commit/i.test(l)));assert.ok(!audit.some(l=>/\b(?:insert|update|delete|create|alter|drop|grant)\b/i.test(l)));
      console.log('Local PostgreSQL 17: one fixed read-only query matched. Wrong password and untrusted CA refused. No workload tables read or written.');
    } finally {
      // Never delete a data directory while the owned process may still be running.
      if(started || existsSync(join(data,'postmaster.pid'))) run(join(bin,'pg_ctl'),['-D',data,'-m','fast','-s','-w','stop']);
      if(basename(base).startsWith('zenith-starter-pg-')) await rm(base,{recursive:true,force:true});
    }
  }
