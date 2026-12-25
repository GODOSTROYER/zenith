/**
 * Local proof of the production installer with the real images, in Docker, on one Linux machine. Run as root.
 *
 * Real: the API, worker and migration images, PostgreSQL behind a TLS transaction pooler, PostgREST, the
 * dedicated Temporal server of deploy/temporal, Caddy, and every installer command. Stand-ins: private DNS names and a private CA replace Supabase's
 * hosts, there is no Supabase Auth (so no sign-in), and releases 2 and later are the same application with other digests.
 * Nothing here contacts a cloud, GitHub or a hosted service.
 *
 *   node scripts/deploy/proof/installation-proof.mjs <work directory> <phase>
 *
 * Phases, in order: backends, install, temporal, hold, data, custody, caddy, upgrade, failed-upgrade, rollback, irreversible,
 * rotate-and-join, interrupted, down.
 * Build the three images first with ORIGIN, SUPABASE and PUBLISHABLE below as the API's NEXT_PUBLIC_* build arguments, and
 * tag them zproof/{api,worker,migration}:1. `127.0.0.1 zenith.beta.test other.beta.test` must be in /etc/hosts, and
 * ports 80, 443, 2019, 5000 and 36400 free.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash, createHmac, createPublicKey, generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { composeArgs, composeEnvironment, readPrepared } from '../installation.mjs';
import { root } from '../private-files.mjs';

const REF = 'zenithbetaprooflocal', SUPABASE = `https://${REF}.supabase.co`, PUBLISHABLE = 'sb_publishable_local_proof_key_0001', ORIGIN = 'https://zenith.beta.test';
const POOLER = 'aws-0-local.pooler.supabase.com', DIRECT = `db.${REF}.supabase.co`, NAMESPACE = 'zenith-beta';
const CLI = 'temporalio/temporal@sha256:ad4c82c97bd12b417d1ea942610dbcd511afb250c4d5ed26c694009533df447e';
const [work, phase] = process.argv.slice(2);
if (!work || !path.isAbsolute(work) || !phase) throw new Error('usage');
const at = (/** @type {string[]} */ ...names) => path.join(work, ...names), dir = at('installation');

/** @param {string} command @param {string[]} args @param {{input?:string, allow?:boolean, env?:NodeJS.ProcessEnv}} [options] */
function run(command, args, { input, allow, env } = {}) {
  const r = spawnSync(command, args, { cwd: root, encoding: 'utf8', input, env: env ?? process.env, maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0 && !allow) throw new Error(`${command} ${args.slice(0, 4).join(' ')} exited ${r.status}\n${(r.stderr ?? '').slice(-1500)}`);
  return { status: r.status, out: (r.stdout ?? '').trim(), err: r.stderr ?? '' };
}
// Its own project name: this proof never touches a Temporal server that the machine already runs.
const temporalServer = () => ({ ...process.env, ZENITH_TEMPORAL_PRIVATE_DIR: at('temporal'), ZENITH_TEMPORAL_PROJECT: 'zproof-temporal', ZENITH_TEMPORAL_NAMESPACE: NAMESPACE });
const docker = (/** @type {string[]} */ ...args) => run('docker', args).out;
const caRoots = () => ({ ...process.env, NODE_EXTRA_CA_CERTS: at('caddy-root.crt') });
/** The installer exactly as an operator runs it. @param {string[]} args @param {boolean} [allow] */
const installer = (args, allow) => {
  const r = run(process.execPath, ['scripts/deploy/installation.mjs', ...args], { allow, env: caRoots() });
  return { status: r.status, error: r.err.trim(), report: r.out ? JSON.parse(r.out.split('\n').at(-1) ?? '') : undefined };
};
const show = (/** @type {string} */ name, /** @type {unknown} */ value) => console.log(`${name}: ${JSON.stringify(value)}`);
/** @param {string} what @param {unknown} ok */
function check(what, ok) { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) process.exitCode = 1; }
const compose = (/** @type {string[]} */ ...args) => run('docker', [...composeArgs(readPrepared(dir), dir), ...args], { env: composeEnvironment(), allow: true });
const psql = (/** @type {string} */ sql) => run('docker', ['exec', '-i', 'zproof-db', 'psql', '-X', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-At'], { input: sql }).out;
const privateFile = (/** @type {string} */ name, /** @type {string} */ content) => { fs.writeFileSync(at(name), content, { mode: 0o600 }); return at(name); };
const secrets = () => JSON.parse(fs.readFileSync(at('secrets.json'), 'utf8'));
const sleep = (/** @type {number} */ ms) => new Promise(resolve => setTimeout(resolve, ms));
async function until(/** @type {string} */ what, /** @type {()=>unknown} */ ready, seconds = 60) { for (let i = 0; i < seconds; i++) { if (await ready()) return; await sleep(1000); } throw new Error(`timeout: ${what}`); }

/** Push to the private registry and return the immutable reference. @param {string} name @param {string} tag */
function publish(name, tag) {
  const target = `localhost:5000/zenith/${name}:${tag}`;
  docker('tag', `zproof/${name}:${tag}`, target); docker('push', '-q', target);
  return `localhost:5000/zenith/${name}@${docker('buildx', 'imagetools', 'inspect', target, '--format', '{{.Manifest.Digest}}')}`;
}
/** Another release of the same application. @param {string} name @param {string} tag @param {string} steps */
const derive = (name, tag, steps) => run('docker', ['build', '-q', '-t', `zproof/${name}:${tag}`, '-'], { input: `FROM zproof/${name}:1\nLABEL proof.release=${tag}\n${steps}` });
/** Adds migrations to the copied migrator, next to the released ones, optionally with the registry entry a reviewed contract migration has.
 * @param {string} tag @param {Array<[number, string, string]>} extra @param {boolean} [registered] the last one */
function deriveMigration(tag, extra, registered = false) {
  const base = '/app/src/lib/controlplane/db/migrations';
  const steps = extra.map(([version, name, sql]) => `RUN printf '%s' '${Buffer.from(`export const proof${version} = { version: ${version}, name: "${name}", sql: ${JSON.stringify(sql)} };\n`).toString('base64')}' | base64 -d > ${base}/proof${version}.ts \
 && sed -i '1i import { proof${version} } from "./proof${version}";' ${base}/index.ts && sed -i 's/^\\(export const PLATFORM_MIGRATIONS.*\\)\\];$/\\1, proof${version}];/' ${base}/index.ts`).join('\n');
  const approve = registered ? extra.slice(-1).map(([version,, sql]) => `RUN sed -i 's/^\\(export const CONTRACT_MIGRATION_APPROVALS.*= \\[\\){$/\\1{ version: ${version}, sqlSha256: "${createHash('sha256').update(sql).digest('hex')}", approvalRef: "local-proof", rationale: "local proof" }, {/' /app/src/lib/controlplane/db/compat.ts`).join('\n') : '';
  derive('migration', tag, `USER 0\n${steps}\n${approve}\nUSER 1001:1001\n`);
}
const EXPAND = /** @type {[number, string, string]} */ ([69, 'proof_expand', '\ncreate table if not exists platform.proof_expand (id text primary key);\nalter table platform.proof_expand enable row level security;\n']);
const CONTRACT = /** @type {[number, string, string]} */ ([70, 'proof_contract', '\ndrop table if exists platform.proof_expand;\n']);

/** What must survive every operation. */
function facts() {
  const id = readPrepared(dir).installationId, environment = readPrepared(dir).environment;
  return { installationId: id, workspace: psql("select data->>'proof' from public.workspaces where id='proof-workspace'"), platformRow: psql("select name from platform.api_keys where workspace_id='proof-workspace'"),
    apiVolume: compose('exec', '-T', 'api', 'cat', '/data/proof').out, workerVolume: compose('exec', '-T', 'execution-worker', 'cat', '/var/lib/zenith/proof').out,
    keys: createHash('sha256').update(['ZENITH_SECRET_KEY', 'ZENITH_CONTROL_SIGNING_JWK', 'ZENITH_OIDC_SIGNING_JWK', 'ZENITH_TEMPORAL_PAYLOAD_KEY'].map(name => environment[name] ?? '').join('\n')).digest('hex').slice(0, 16),
    schedules: temporal('schedule', 'list').split('\n').slice(1).map(line => line.trim().split(/\s+/)[0]).sort() };
}
/** @param {string[]} args */
function temporal(...args) {
  return docker('run', '--rm', '--network', 'zproof-temporal-clients', '--user', '1000:1000', '-v', `${at('temporal/clients/operator')}:/tls:ro`, '--entrypoint', 'temporal', CLI, ...args, '--namespace', NAMESPACE, '--address', 'temporal:7233',
    '--tls-ca-path', '/tls/ca.crt', '--tls-cert-path', '/tls/client.crt', '--tls-key-path', '/tls/client.key', '--tls-server-name', 'temporal');
}
const sites = async () => {
  const fetchSite = (/** @type {string} */ url) => run(process.execPath, ['-e', `fetch(${JSON.stringify(url)},{redirect:'manual'}).then(async r=>console.log(r.status,(await r.text()).slice(0,40)))`], { env: caRoots(), allow: true }).out;
  return { other: fetchSite('https://other.beta.test/'), zenith: fetchSite(`${ORIGIN}/api/readyz`) };
};
const same = (/** @type {unknown} */ a, /** @type {unknown} */ b) => JSON.stringify(a) === JSON.stringify(b);
const kept = () => JSON.parse(fs.readFileSync(at('facts.json'), 'utf8'));
const runningIds = () => ['api', 'execution-worker'].map(service => docker('inspect', '--format', '{{.Config.Image}} {{.State.Health.Status}}', compose('ps', '-q', service).out));
/** @param {Record<string, unknown>} value */
const upgradeInput = value => privateFile('upgrade.json', JSON.stringify({ databaseBackupReference: `proof-backup ${new Date().toISOString().slice(0, 16)}Z`, ...value }));
const published = () => JSON.parse(fs.readFileSync(at('published.json'), 'utf8'));

/** @type {Record<string, () => void | Promise<void>>} */
const phases = {
  async backends() {
    fs.mkdirSync(at('tls'), { recursive: true, mode: 0o700 });
    const openssl = (/** @type {string[]} */ ...args) => run('openssl', args.map(arg => arg.replace('@', `${at('tls')}/`)));
    openssl('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '7', '-subj', '/CN=Zenith proof CA', '-addext', 'basicConstraints=critical,CA:TRUE', '-keyout', '@ca.key', '-out', '@ca.crt');
    for (const [name, usage, names] of [['supabase', 'serverAuth', [POOLER, DIRECT, `${REF}.supabase.co`]]].map(row => /** @type {[string, string, string[]]} */ (row))) {
      fs.writeFileSync(at('tls', `${name}.ext`), `basicConstraints=critical,CA:FALSE\nextendedKeyUsage=${usage}\nsubjectAltName=${names.map(item => `DNS:${item}`).join(',')}\n`);
      openssl('req', '-new', '-newkey', 'rsa:2048', '-nodes', '-subj', `/CN=${name}`, '-keyout', `@${name}.key`, '-out', `@${name}.csr`);
      openssl('x509', '-req', '-days', '7', '-in', `@${name}.csr`, '-CA', '@ca.crt', '-CAkey', '@ca.key', '-CAcreateserial', '-extfile', `@${name}.ext`, '-out', `@${name}.crt`);
    }
    const password = randomBytes(24).toString('hex'), jwtSecret = randomBytes(32).toString('hex');
    const part = (/** @type {unknown} */ value) => Buffer.from(JSON.stringify(value)).toString('base64url'), body = `${part({ alg: 'HS256', typ: 'JWT' })}.${part({ role: 'service_role', exp: Math.floor(Date.now() / 1000) + 7 * 86400 })}`;
    privateFile('secrets.json', JSON.stringify({ password, serviceKey: `${body}.${createHmac('sha256', jwtSecret).update(body).digest('base64url')}` }));
    docker('network', 'create', 'zproof-supabase');
    docker('run', '-d', '--name', 'zproof-registry', '-p', '127.0.0.1:5000:5000', 'registry:2');
    // Containers run under their own uid, so each gets its own copy of the server key.
    docker('run', '-d', '--name', 'zproof-db', '--network', 'zproof-supabase', '-e', `POSTGRES_PASSWORD=${password}`, '-v', `${at('tls')}:/tls:ro`, '--entrypoint', 'sh', 'postgres:16-alpine', '-c',
      'install -o postgres -m 0600 /tls/supabase.key /var/lib/postgresql/server.key; install -o postgres -m 0644 /tls/supabase.crt /var/lib/postgresql/server.crt; exec docker-entrypoint.sh postgres -c ssl=on -c ssl_cert_file=/var/lib/postgresql/server.crt -c ssl_key_file=/var/lib/postgresql/server.key');
    await until('database', () => run('docker', ['exec', 'zproof-db', 'pg_isready', '-h', '127.0.0.1', '-U', 'postgres'], { allow: true }).status === 0);
    psql(`create role service_role nologin bypassrls; create role anon nologin; create role authenticated nologin; create role supabase_auth_admin nologin;
      create role authenticator login noinherit password '${password}'; grant service_role, anon, authenticated to authenticator; grant usage on schema public to service_role, anon, authenticated;`);
    for (const file of fs.readdirSync(path.join(root, 'supabase/migrations')).sort()) psql(fs.readFileSync(path.join(root, 'supabase/migrations', file), 'utf8'));
    privateFile('pgbouncer.ini', `[databases]\npostgres = host=zproof-db port=5432 dbname=postgres user=postgres password=${password}\n[pgbouncer]\nlisten_addr=0.0.0.0\nlisten_port=6543\nauth_type=plain\nauth_file=/etc/pgbouncer/users.txt\npool_mode=transaction\nmax_client_conn=200\ndefault_pool_size=20\nignore_startup_parameters=extra_float_digits,options\nclient_tls_sslmode=require\nclient_tls_key_file=/etc/pgbouncer/server.key\nclient_tls_cert_file=/etc/pgbouncer/server.crt\n`);
    privateFile('users.txt', `"postgres.${REF}" "${password}"\n`);
    docker('run', '-d', '--name', 'zproof-pooler', '--network', 'zproof-supabase', '--user', '0:0', '-v', `${work}:/proof:ro`, '--entrypoint', 'sh', 'zproof/pooler:1', '-c',
      'cp /proof/pgbouncer.ini /proof/users.txt /etc/pgbouncer/; cp /proof/tls/supabase.key /etc/pgbouncer/server.key; cp /proof/tls/supabase.crt /etc/pgbouncer/server.crt; chown -R pgbouncer /etc/pgbouncer; exec su -s /bin/sh pgbouncer -c "pgbouncer /etc/pgbouncer/pgbouncer.ini"');
    docker('run', '-d', '--name', 'zproof-postgrest', '--network', 'zproof-supabase', '-e', `PGRST_DB_URI=postgres://authenticator:${password}@zproof-db:5432/postgres`, '-e', 'PGRST_DB_SCHEMAS=public', '-e', 'PGRST_DB_ANON_ROLE=anon', '-e', `PGRST_JWT_SECRET=${jwtSecret}`, 'postgrest/postgrest:v12.2.3');
    privateFile('Supabase.caddyfile', `{\n\tadmin off\n}\nhttps://${REF}.supabase.co {\n\ttls /tls/supabase.crt /tls/supabase.key\n\thandle_path /rest/v1/* {\n\t\treverse_proxy zproof-postgrest:3000\n\t}\n\thandle {\n\t\trespond "not part of this proof" 503\n\t}\n}\n`);
    docker('run', '-d', '--name', 'zproof-edge', '--network', 'zproof-supabase', '-v', `${at('tls')}:/tls:ro`, '-v', `${at('Supabase.caddyfile')}:/etc/caddy/Caddyfile:ro`, 'caddy:2-alpine');
    run('deploy/temporal/temporal.sh', ['init'], { env: temporalServer() }); run('deploy/temporal/temporal.sh', ['up'], { env: temporalServer() });
  },
  install() {
    const { password, serviceKey } = secrets(), images = Object.fromEntries(['api', 'worker', 'migration'].map(name => [name, publish(name, '1')]));
    fs.writeFileSync(at('published.json'), JSON.stringify({ 1: images }));
    fs.chmodSync(at('tls/ca.crt'), 0o600);
    const pem = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs1', format: 'pem' }).toString();
    const webhook = randomBytes(32).toString('hex'); privateFile('webhook.txt', `${webhook}\n`);
    privateFile('input.json', JSON.stringify({ mode: 'production', apiPort: 36400, images, databaseCaFile: at('tls/ca.crt'), temporalNetwork: 'zproof-temporal-clients', temporalClientDirectory: at('temporal/clients'),
      githubApp: { appId: '123456', clientId: 'Iv1.proof0123456789', privateKeyFile: privateFile('app.pem', pem), clientSecretFile: privateFile('client-secret.txt', randomBytes(20).toString('hex')), webhookSecretFile: at('webhook.txt') },
      environment: { NEXT_PUBLIC_SITE_URL: ORIGIN, SUPABASE_URL: SUPABASE, NEXT_PUBLIC_SUPABASE_URL: SUPABASE, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: PUBLISHABLE, SUPABASE_SERVICE_ROLE_KEY: serviceKey,
        SUPABASE_DB_URL: `postgresql://postgres.${REF}:${password}@${POOLER}:6543/postgres?sslmode=verify-full`, ZENITH_PLATFORM_MIGRATION_URL: `postgresql://postgres:${password}@${DIRECT}:5432/postgres?sslmode=verify-full`,
        ZENITH_BETA_PROFILE: 'aws-private', ZENITH_HOSTED_MODE: '1', ZENITH_WAITLIST_GATE_ENABLED: '1', ZENITH_WAITLIST_ADMIN_IDS: randomUUID(), ZENITH_CLOUD_DISPATCH: 'off',
        ZENITH_TEMPORAL_ADDRESS: 'temporal:7233', ZENITH_TEMPORAL_NAMESPACE: NAMESPACE, ZENITH_TEMPORAL_TLS: 'true', ZENITH_TEMPORAL_TLS_SERVER_NAME: 'temporal' } }));
    show('plan', installer(['prepare', dir, at('input.json')]).report);
    // Stand-in for public DNS: Supabase's names resolve inside the installation network.
    installer(['stage-linux-binds', dir]); compose('run', '--rm', '--no-deps', '-T', 'temporal-provision');
    const network = docker('network', 'ls', '-q', '--filter', `label=io.zenith.installation=${readPrepared(dir).installationId}`);
    docker('network', 'connect', '--alias', DIRECT, network, 'zproof-db'); docker('network', 'connect', '--alias', POOLER, network, 'zproof-pooler'); docker('network', 'connect', '--alias', `${REF}.supabase.co`, network, 'zproof-edge');
    const { status, error, report } = installer(['start', dir], true);
    show('start', report); check('installation started and every local check passed', status === 0 && report?.result === 'started'); if (error) console.log(error);
  },
  async temporal() {
    const checks = run('deploy/temporal/temporal.sh', ['check', published()[1].worker], { env: temporalServer(), allow: true }); console.log(checks.out || checks.err.slice(-800));
    check('the server passes its five access and smoke checks with the installed worker', checks.status === 0);
    for (const service of ['api', 'execution-worker']) check(`${service} holds cloud dispatch and agent access off`, compose('exec', '-T', service, 'printenv', 'ZENITH_CLOUD_DISPATCH', 'ZENITH_AGENT_CONTROL').out === 'off\n0');
    const mounted = (/** @type {string} */ service) => compose('exec', '-T', service, 'sha256sum', '/run/zenith-temporal/client.crt').out.split(' ')[0];
    check('each service holds its own certificate', mounted('api') !== mounted('execution-worker'));
    const before = mounted('execution-worker');
    for (const name of ['api', 'worker']) run('deploy/temporal/certs.sh', ['issue', name], { env: temporalServer() });
    check('a renewed certificate reaches the running container', mounted('execution-worker') !== before);
    compose('restart', 'execution-worker', 'api');
    await until('services after renewal', () => runningIds().every(line => line.endsWith(' healthy')), 180);
    const local = installer(['readiness', dir], true).report?.local; check('both services are ready on the renewed certificates', local && Object.values(local).every(value => value === 'passed'));
    // A restore of the Temporal server takes it down, which removes and recreates the network the services are attached to.
    compose('stop', 'api', 'execution-worker');
    for (const step of ['down', 'up']) run('deploy/temporal/temporal.sh', [step], { env: temporalServer() });
    const started = installer(['start', dir], true); if (started.error) console.log(started.error);
    check('start brings both services back after the Temporal server and its network were recreated', started.status === 0 && started.report?.result === 'started');
  },
  async hold() {
    // Two starts whose acknowledgement was lost: a deployment and a removal. Each service runs the same recovery relay, which looks
    // the workflow up in Temporal, finds none, and would send it again. The records are fixtures without a running operation, so
    // past the hold each is refused: nothing is sent, whatever the switch says.
    const mark = randomBytes(3).toString('hex');
    const seed = (/** @type {string} */ name) => {
      privateFile('hold.mts', `
        import { randomUUID } from 'node:crypto'; import { digest } from '${root}/src/lib/controlplane/digest.ts';
        import { START_CONFIG, WORKFLOW_START_TYPES } from '${root}/src/lib/controlplane/db/repos/workflow-start-intents.ts';
        import { TASK_QUEUE } from '${root}/src/lib/workflows/types.ts';
        const q = value => "'" + (typeof value === 'string' ? value : JSON.stringify(value)).replaceAll("'", "''") + "'";
        for (const [kind, capability] of [['deploy', 'deployment.deploy'], ['destroy', 'infrastructure.destroy']]) {
          const id = 'hold-${mark}-${name}-' + kind, scope = { workspaceId: 'hold-proof', projectId: 'p', environmentId: 'e' }, input = { revisionId: 'r', deploymentId: 'd' };
          const args = kind === 'deploy' ? { workspaceId: 'hold-proof', operationId: id, projectId: 'p', environmentId: 'e', revisionId: 'r', deploymentId: 'd', connectionId: 'c', preApproved: true, build: false } : { workspaceId: 'hold-proof', operationId: id, environmentId: 'e' };
          const proposal = { capability, scope, input }, proposalDigest = digest(proposal), inputDigest = digest(input), argumentsDigest = digest(args);
          const binding = { kind, arguments: args, namespace: '${NAMESPACE}', endpointDigest: digest({ address: 'temporal:7233', tls: true }), taskQueue: TASK_QUEUE, format: 'zenith.workflow-start.v1', workflowType: WORKFLOW_START_TYPES[kind],
            workflowId: 'op-' + id, argumentsDigest, proposalDigest, inputDigest, sourceDigest: digest({ proposalDigest, inputDigest, argumentsDigest }), configDigest: digest(START_CONFIG) };
          console.log('insert into platform.operations (id, workspace_id, project_id, environment_id, capability, principal, status, proposal, proposal_digest, input_digest, correlation_id, expires_at) values (' + [q(id), "'hold-proof','p','e'", q(capability), q({ kind: 'user', id: 'proof' }), "'approved'", q(proposal), q(proposalDigest), q(inputDigest), q(id), "now() + interval '1 day'"].join(',') + ');');
          console.log('insert into platform.workflow_start_intents (workspace_id, operation_id, binding, binding_digest, phase, attempt_id, attempted_at) values (' + ["'hold-proof'", q(id), q(binding), q(digest(binding)), "'attempted'", q(randomUUID()), 'clock_timestamp()'].join(',') + ');');
        }`);
      psql(run(process.execPath, ['--import', 'tsx', at('hold.mts')]).out);
    };
    const row = (/** @type {string} */ id) => psql(`select coalesce(d.state,'none')||' '||coalesce(d.outcome,'-')||' '||coalesce(d.last_error_code,'-')||' '||i.phase||' '||coalesce(d.attempts,0) from platform.workflow_start_intents i left join platform.durable_intents d on d.workspace_id=i.workspace_id and d.operation_id=i.operation_id where i.operation_id='${id}'`).trim();
    // The API starts its own relay at the first readiness request after a start, and lets the worker's schedule go first for 90 seconds.
    const visit = (/** @type {string} */ container) => run('docker', ['exec', container, 'node', '-e', "fetch('http://127.0.0.1:3400/api/readyz').then(r=>r.text())"], { allow: true });
    for (const [service, other] of [['execution-worker', 'api'], ['api', 'execution-worker']]) {
      // Only one service runs, so only it can have written the result.
      compose('stop', other); seed(service);
      const deploy = `hold-${mark}-${service}-deploy`, destroy = `hold-${mark}-${service}-destroy`;
      const running = compose('ps', '-q', service).out;
      await until(`${service} relay`, () => (service === 'api' && visit(running), false) || row(destroy).startsWith('dead') && Number(row(deploy).split(' ').at(-1)) >= 2, 420);
      const held = { deploy: row(deploy), destroy: row(destroy) }; show(`${service}, dispatch off`, held);
      check(`${service} holds a waiting deployment while dispatch is off, and does not send it`, held.deploy.startsWith('pending - start_unconfirmed attempted'));
      check(`${service} does not hold a removal`, held.destroy.startsWith('dead refused - attempted'));
      // The same image and settings with only the switch changed: the deployment is no longer held.
      compose('stop', service); compose('run', '--detach', '--no-deps', '--name', 'zproof-dispatch-on', '-e', 'ZENITH_CLOUD_DISPATCH=on', service);
      await until(`${service} with dispatch on`, () => (service === 'api' && visit('zproof-dispatch-on'), false) || row(deploy).startsWith('dead'), 420);
      show(`${service}, dispatch on`, row(deploy)); docker('rm', '-f', 'zproof-dispatch-on');
      check(`${service} with dispatch on no longer holds it, and refuses it for having no reservation`, row(deploy).startsWith('dead refused') && row(deploy).includes(' attempted '));
      compose('start', 'api', 'execution-worker');
      await until('services', () => runningIds().every(line => line.endsWith(' healthy')), 240);
    }
    check('Temporal received none of these starts', !temporal('workflow', 'list', '--query', "WorkflowId STARTS_WITH 'op-hold-'", '--output', 'json').includes('op-hold-'));
  },
  async data() {
    const { serviceKey } = secrets();
    const response = run('docker', ['run', '--rm', '-i', '--network', 'zproof-supabase', '--entrypoint', 'node', 'zproof/migration:1', '-'], { input:
      `fetch('http://zproof-postgrest:3000/workspaces',{method:'POST',headers:{authorization:'Bearer ${serviceKey}','content-type':'application/json'},body:JSON.stringify({id:'proof-workspace',workspace_id:'proof-workspace',slug:'proof-workspace',name:'Proof',data:{proof:'written-before-upgrade'}})}).then(r=>console.log(r.status))` }).out;
    check('product row written through PostgREST as the service role', response === '201');
    psql(`insert into platform.api_keys (id, workspace_id, owner_id, name, scopes, secret_hash) values ('zk_ABCDEFGHIJKLMNOP','proof-workspace','proof-owner','written-before-upgrade',array['read'],'${'a'.repeat(64)}')`);
    compose('exec', '-T', 'api', 'sh', '-c', 'echo api-volume > /data/proof'); compose('exec', '-T', 'execution-worker', 'sh', '-c', 'echo worker-volume > /var/lib/zenith/proof');
    const value = facts(); fs.writeFileSync(at('facts.json'), JSON.stringify(value)); show('facts', value);
    check('the worker created its durable schedules', value.schedules.length > 0);
    check('data and both volumes are readable', value.workspace && value.platformRow && value.apiVolume && value.workerVolume);
  },
  custody() {
    // The product's own functions, in a real image, on the same staged files the services mount, as each service's uid.
    const source = `
      import { createGithubApp, githubAppConfig, withGithubClientCredentials } from '/app/src/lib/sources/github/app.ts';
      import { authenticateGithubWebhook } from '/app/src/lib/sources/github/webhook.ts';
      import { createHmac, createPublicKey, verify } from 'node:crypto'; import { readFileSync } from 'node:fs';
      const out = { uid: process.getuid() }, config = githubAppConfig(); let bearer = '';
      const app = createGithubApp(config, { fetchImpl: async (url, init) => { bearer = init.headers.Authorization ?? ''; return Response.json({ message: 'mock' }, { status: 404 }); } });
      await app.installUrl('state').catch(() => undefined);
      const [head, claims, signature] = bearer.replace('Bearer ', '').split('.');
      out.appKeySignsJwt = Boolean(signature) && verify('RSA-SHA256', Buffer.from(head + '.' + claims), createPublicKey(${JSON.stringify(createPublicKey(fs.readFileSync(at('app.pem'))).export({ type: 'spki', format: 'pem' }))}), Buffer.from(signature, 'base64url'));
      out.clientSecret = await withGithubClientCredentials(config, async a => Boolean(a)).catch(e => e.message);
      const file = process.env.ZENITH_GITHUB_APP_WEBHOOK_SECRET_FILE;
      if (file) { const body = '{}', signature = 'sha256=' + createHmac('sha256', readFileSync(file, 'utf8').replace(/\\r?\\n$/, '')).update(body).digest('hex');
        out.webhook = await authenticateGithubWebhook(new Request('https://unit.invalid/', { method: 'POST', body, headers: { 'content-type': 'application/json', 'x-github-delivery': '11111111-1111-1111-1111-111111111111', 'x-github-event': 'ping', 'x-hub-signature-256': signature } })).then(() => 'verified', e => 'refused ' + (e.status ?? e.message)); }
      console.log(JSON.stringify(out));`;
    privateFile('custody.mts', source); fs.chmodSync(at('custody.mts'), 0o644);
    /** @param {string} service */
    const inside = service => {
      const id = compose('ps', '-q', service).out, [state] = JSON.parse(docker('inspect', id));
      const binds = state.Mounts.filter((/** @type {{Destination:string}} */ m) => m.Destination.startsWith('/run/zenith')).flatMap((/** @type {{Source:string, Destination:string}} */ m) => ['-v', `${m.Source}:${m.Destination}:ro`]);
      const env = state.Config.Env.filter((/** @type {string} */ e) => e.startsWith('ZENITH_GITHUB_')).flatMap((/** @type {string} */ e) => ['-e', e]);
      const r = run('docker', ['run', '--rm', '--network', 'none', '--read-only', '--tmpfs', '/tmp', '--cap-drop', 'ALL', '--user', state.Config.User, ...binds, ...env, '-v', `${at('custody.mts')}:/app/custody.mts:ro`, '--entrypoint', 'node', 'zproof/migration:1', '--import', 'tsx', '/app/custody.mts'], { allow: true });
      return { mounts: state.Mounts.map((/** @type {{Destination:string}} */ m) => m.Destination).filter((/** @type {string} */ d) => d.startsWith('/run/')), result: r.status === 0 ? JSON.parse(r.out.split('\n').at(-1) ?? '') : r.err.slice(-600) };
    };
    const api = inside('api'), worker = inside('execution-worker'); show('api', api); show('worker', worker);
    check('uid 1001 reads all three GitHub secrets', api.result.uid === 1001 && api.result.appKeySignsJwt && api.result.clientSecret === true && api.result.webhook === 'verified');
    check('uid 10001 reads the App key and holds neither other secret', worker.result.uid === 10001 && worker.result.appKeySignsJwt && worker.result.clientSecret === false && worker.result.webhook === undefined);
    const body = '{"zen":"proof"}', post = (/** @type {string} */ key) => run(process.execPath, ['-e', `fetch('http://127.0.0.1:36400/api/platform/v1/github/webhook',{method:'POST',body:${JSON.stringify(body)},headers:{'content-type':'application/json','x-github-delivery':'${randomUUID()}','x-github-event':'ping','x-hub-signature-256':'sha256=${createHmac('sha256', key).update(body).digest('hex')}'}}).then(r=>console.log(r.status))`]).out;
    const good = post(fs.readFileSync(at('webhook.txt'), 'utf8').trim()), bad = post('0'.repeat(64)); show('running API webhook', { good, bad });
    check('the running API verifies a signed webhook and refuses another signature', good === '204' && bad === '403');
  },
  async caddy() {
    // The operator's existing proxy: its own site, one bind-mounted file, host network.
    const file = at('Caddyfile'), original = '{\n\tlocal_certs\n}\n\nother.beta.test {\n\trespond "other site"\n}\n';
    fs.writeFileSync(file, original, { mode: 0o644 });
    docker('run', '-d', '--name', 'zproof-caddy', '--network', 'host', '-v', `${file}:/etc/caddy/Caddyfile`, 'caddy:2-alpine');
    await until('caddy root', () => run('docker', ['cp', 'zproof-caddy:/data/caddy/pki/authorities/local/root.crt', at('caddy-root.crt')], { allow: true }).status === 0);
    await until('other site', async () => (await sites()).other.startsWith('200'));
    const options = ['--config', file, '--container', 'zproof-caddy'];
    // A request every 50 ms on one process, across every change below.
    const watcher = spawnWatcher();
    await sleep(1000);
    const applied = installer(['caddy', 'apply', dir, ...options], true); show('apply', applied);
    await until('zenith site', async () => (await sites()).zenith.startsWith('200')); const both = await sites(); show('sites', both);
    check('both sites answer', both.other.startsWith('200 other site') && both.zenith.startsWith('200'));
    const restored = installer(['caddy', 'restore', dir, ...options], true); show('restore', restored); check('restore is byte-exact', fs.readFileSync(file, 'utf8') === original);
    installer(['caddy', 'apply', dir, ...options]); const removed = installer(['caddy', 'remove', dir, ...options], true); show('remove', removed); check('remove leaves the original bytes', fs.readFileSync(file, 'utf8') === original);
    fs.appendFileSync(file, 'broken.beta.test {\n'); const broken = installer(['caddy', 'apply', dir, ...options], true); show('broken file', broken); check('an invalid existing file is refused untouched', broken.error === 'installation:caddy-existing-config-invalid' && fs.readFileSync(file, 'utf8').endsWith('broken.beta.test {\n'));
    fs.writeFileSync(file, `${original}draft.beta.test {\n\trespond "draft"\n}\n`); const draft = installer(['caddy', 'apply', dir, ...options], true); show('unloaded edit', draft); check('an unloaded edit is not activated', draft.error === 'installation:caddy-config-not-loaded');
    fs.writeFileSync(file, original); installer(['caddy', 'apply', dir, ...options]); await until('zenith site', async () => (await sites()).zenith.startsWith('200'));
    const watched = await watcher.stop(); show('other site during every change', watched); // Caddy itself resets a rare connection while it swaps listeners; `caddy reload --force` without this installer does too.
    const errors = [...watched.fresh.errors, ...watched.reused.errors];
    check('the second site kept answering; at most two connections were reset across six reloads', watched.fresh.total > 100 && errors.length <= 2 && errors.every((/** @type {string} */ e) => e.endsWith('ECONNRESET')));
    const ready = installer(['readiness', dir], true); show('readiness', ready.report); check('readiness passes through the public origin', ready.status === 0 && ready.report?.ready === true);
  },
  upgrade() {
    derive('api', '2', ''); derive('worker', '2', ''); deriveMigration('2', [EXPAND]);
    const images = Object.fromEntries(['api', 'worker', 'migration'].map(name => [name, publish(name, '2')])); fs.writeFileSync(at('published.json'), JSON.stringify({ ...published(), 2: images }));
    const { status, error, report } = installer(['upgrade', dir, upgradeInput({ images })], true); show('upgrade', report ?? error);
    check('upgraded, with the expand migration applied', status === 0 && report?.result === 'upgraded' && same(report.migrationsApplied, [69]) && report.schemaVersionApplied === 69);
    check('containers run the new digests, healthy', same(runningIds(), [`${images.api} healthy`, `${images.worker} healthy`]));
    const now = facts(); show('facts', now); check('data, volumes, keys, identity and schedules are unchanged', same(now, kept()));
  },
  'failed-upgrade'() {
    derive('api', 'bad', 'ENTRYPOINT []\nCMD ["node","-e","process.exit(1)"]\n'); const before = published()[2], images = { ...before, api: publish('api', 'bad') };
    const { status, error, report } = installer(['upgrade', dir, upgradeInput({ images })], true); show('failed upgrade', { status, error, report });
    check('the failed upgrade reports a return', status === 1 && error === 'installation:upgrade-failed-returned' && report?.result === 'returned' && report.failure === 'api-unhealthy');
    check('containers run the previous digests again, healthy', same(runningIds(), [`${before.api} healthy`, `${before.worker} healthy`]));
    check('data, volumes, keys, identity and schedules are unchanged', same(facts(), kept()));
    const ready = installer(['readiness', dir], true); check('readiness passes after the return', ready.report?.ready === true);
  },
  rollback() {
    const target = published()[1], { status, error, report } = installer(['rollback', dir], true); show('rollback', report ?? error);
    check('rolled back to release 1 on the newer, expanded schema', status === 0 && report?.result === 'rolled-back' && report.schemaVersionApplied === 69);
    check('containers run the first digests, healthy', same(runningIds(), [`${target.api} healthy`, `${target.worker} healthy`]));
    check('data, volumes, keys, identity and schedules are unchanged', same(facts(), kept()));
    const ready = installer(['readiness', dir], true); check('readiness passes after the rollback', ready.report?.ready === true);
  },
  irreversible() {
    deriveMigration('unreviewed', [EXPAND, CONTRACT]); deriveMigration('3', [EXPAND, CONTRACT], true);
    const images = { ...published()[2], migration: publish('migration', '3') }, before = runningIds();
    const unreviewed = installer(['upgrade', dir, upgradeInput({ images: { ...images, migration: publish('migration', 'unreviewed') }, acceptIrreversibleMigrations: [70] })], true);
    check('a contract migration without a reviewed registry entry is refused even when named', unreviewed.error === 'installation:platform-migration-preflight' && same(runningIds(), before));
    const refused = installer(['upgrade', dir, upgradeInput({ images })], true); show('refused', refused);
    check('an irreversible migration is refused and nothing changed', refused.error === 'installation:irreversible-migration' && same(refused.report?.irreversibleMigrations, [70]) && same(runningIds(), before) && psql("select to_regclass('platform.proof_expand')") !== '');
    const accepted = installer(['upgrade', dir, upgradeInput({ images, acceptIrreversibleMigrations: [70] })], true); show('accepted', accepted);
    check('naming it applies it', accepted.report?.result === 'upgraded' && psql("select to_regclass('platform.proof_expand') is null") === 't');
    const back = installer(['rollback', dir], true); show('rollback', back); check('rollback across it is refused', back.error === 'installation:rollback-irreversible-migration');
    check('data, volumes, keys, identity and schedules are unchanged', same(facts(), kept()));
  },
  async 'rotate-and-join'() {
    const keys = facts().keys, workerDir = at('worker-2');
    installer(['rotate', dir]); installer(['stage-linux-binds', dir]);
    const { status, error, report } = installer(['start', dir], true); show('start after rotate', report ?? error);
    const now = facts(); check('rotated keys are in use and everything else is unchanged', status === 0 && now.keys !== keys && same({ ...now, keys: '' }, { ...kept(), keys: '' }));
    const ready = installer(['readiness', dir], true); check('readiness passes after the rotation', ready.report?.ready === true);
    installer(['prepare', '--join', path.join(dir, 'keyring.json'), workerDir]); installer(['stage-linux-binds', workerDir]);
    const args = composeArgs(readPrepared(workerDir), workerDir); const joined = (/** @type {string[]} */ ...rest) => run('docker', [...args, ...rest], { env: composeEnvironment(), allow: true });
    joined('up', '--detach');
    // A starting worker may exit once while Temporal lists its pollers; the restart policy covers that, `up --wait` does not.
    await until('joined worker', () => { const id = joined('ps', '-q', `execution-worker-${readPrepared(workerDir).workerId}`).out; return id && JSON.parse(docker('inspect', id))[0].State.Health?.Status === 'healthy'; }, 180);
    check('a joined worker becomes healthy with the same private files', true);
    joined('rm', '--stop', '--force', '--volumes'); check('removing it leaves the installation running', installer(['readiness', dir], true).report?.ready === true);
  },
  async interrupted() {
    const before = runningIds(), current = readPrepared(dir).images, input = upgradeInput({ images: { ...current, api: published()[current.api === published()[1].api ? 2 : 1].api } });
    const child = spawn(process.execPath, ['scripts/deploy/installation.mjs', 'upgrade', dir, input], { cwd: root, env: caRoots(), stdio: 'ignore' }), gone = new Promise(resolve => child.on('exit', resolve));
    await until('new worker starting', () => { try { return JSON.parse(fs.readFileSync(path.join(dir, 'operation.json'), 'utf8')).phase === 'applying'; } catch { return false; } });
    await sleep(3000); child.kill('SIGKILL'); await gone;
    const blocked = installer(['start', dir], true); check('a killed upgrade blocks other operations', blocked.error === 'installation:operation-interrupted');
    const recovered = installer(['rollback', dir], true); show('recovered', recovered);
    check('rollback restores the release that was running', recovered.report?.result === 'recovered' && same(runningIds(), before) && same(readPrepared(dir).images, current));
    const ready = installer(['readiness', dir], true); check('readiness passes after the recovery', ready.report?.ready === true);
  },
  down() {
    if (fs.existsSync(dir)) {
      docker('network', 'ls', '-q', '--filter', `label=io.zenith.installation=${readPrepared(dir).installationId}`).split('\n').filter(Boolean).forEach(network => ['zproof-db', 'zproof-pooler', 'zproof-edge'].forEach(name => run('docker', ['network', 'disconnect', network, name], { allow: true })));
      compose('--profile', 'maintenance', 'down', '--volumes', '--timeout', '20');
      docker('volume', 'ls', '-q', '--filter', `label=io.zenith.installation=${readPrepared(dir).installationId}`).split('\n').filter(Boolean).forEach(volume => docker('volume', 'rm', volume));
    }
    for (const name of ['registry', 'db', 'pooler', 'postgrest', 'edge', 'caddy']) run('docker', ['rm', '-f', '-v', `zproof-${name}`], { allow: true });
    run('docker', ['network', 'rm', 'zproof-supabase'], { allow: true });
    if (fs.existsSync(at('temporal'))) { run('deploy/temporal/temporal.sh', ['down'], { env: temporalServer(), allow: true }); run('docker', ['volume', 'rm', 'zproof-temporal_postgres-data'], { allow: true }); }
  },
};
function spawnWatcher() {
  const log = at('watch.log'), stop = at('watch.stop'); fs.rmSync(stop, { force: true });
  // Two clients: one opens a connection per request, one reuses a connection as browsers do.
  const script = `const fs=require('fs'),https=require('https');const ca=fs.readFileSync(${JSON.stringify(at('caddy-root.crt'))});const seen={fresh:{total:0,errors:[]},reused:{total:0,errors:[]}};
const get=agent=>new Promise(done=>{const q=https.get('https://other.beta.test/',{agent,ca,timeout:5000},r=>{let b='';r.on('data',d=>b+=d);r.on('end',()=>done(r.statusCode===200&&b==='other site'?'':'status '+r.statusCode))});q.on('timeout',()=>q.destroy(new Error('timeout')));q.on('error',e=>done((q.reusedSocket?'reused ':'new ')+(e.code??e.message)))});
const loop=async(name,agent)=>{while(!fs.existsSync(${JSON.stringify(stop)})){const e=await get(agent);seen[name].total++;if(e)seen[name].errors.push(e);await new Promise(r=>setTimeout(r,20))}};
Promise.all([loop('fresh',new https.Agent({keepAlive:false})),loop('reused',new https.Agent({keepAlive:true,maxSockets:1}))]).then(()=>fs.writeFileSync(${JSON.stringify(log)},JSON.stringify(seen)))`;
  run('sh', ['-c', 'nohup "$0" -e "$1" >/dev/null 2>&1 &', process.execPath, script], { env: caRoots() });
  return { stop: async () => { fs.rmSync(log, { force: true }); fs.writeFileSync(stop, ''); await until('watcher', () => fs.existsSync(log) && fs.statSync(log).size > 0); return JSON.parse(fs.readFileSync(log, 'utf8')); } };
}
if (!phases[phase]) throw new Error('unknown phase');
await phases[phase]();
