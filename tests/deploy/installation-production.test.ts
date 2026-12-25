import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { composeArgs, environmentsFor, linuxPrivateBinds, planFor, prepare, prepareJoin, readPrepared, rotateKeys, validateInput } from '../../scripts/deploy/installation.mjs';
import { stagedComposition, stagingArguments } from '../../scripts/deploy/private-staging.mjs';
import { executionWorkerConfigFromEnv } from '../../workers/execution/config';

type Input = Parameters<typeof prepare>[0];
const secret = () => randomBytes(32).toString('hex');
const image = (name: string) => `zenith-unit/${name}@sha256:${secret()}`;
const ref = 'abcdefghijklmnopqrst';
let temp: string, tls: { ca: string; cert: string; key: string }, github: Required<NonNullable<Input['githubApp']>>;
const privateFile = (name: string, content: string) => { const file = path.join(temp, name); fs.writeFileSync(file, content, { mode: 0o600 }); return file; };

function input(change: (value: Input) => void = () => undefined): Input {
  const value: Input = {
    mode: 'production', apiPort: 36400, images: { api: image('api'), worker: image('worker'), migration: image('migration') },
    environment: {
      NEXT_PUBLIC_SITE_URL: 'https://zenith.unit.invalid', SUPABASE_URL: `https://${ref}.supabase.co`, NEXT_PUBLIC_SUPABASE_URL: `https://${ref}.supabase.co`,
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: secret(), SUPABASE_SERVICE_ROLE_KEY: secret(),
      SUPABASE_DB_URL: `postgresql://postgres.${ref}:${secret()}@aws-0-unit.pooler.supabase.com:6543/postgres?sslmode=verify-full`,
      ZENITH_PLATFORM_MIGRATION_URL: `postgresql://postgres:${secret()}@db.${ref}.supabase.co:5432/postgres?sslmode=verify-full`,
      ZENITH_TEMPORAL_ADDRESS: 'temporal.unit.invalid:7233', ZENITH_TEMPORAL_NAMESPACE: 'zenith-unit', ZENITH_TEMPORAL_TLS: 'true', ZENITH_TEMPORAL_API_KEY: secret(),
    },
  };
  change(value);
  return value;
}
const mtls = (value: Input) => {
  delete value.environment.ZENITH_TEMPORAL_API_KEY;
  Object.assign(value.environment, { ZENITH_TEMPORAL_TLS_CA_FILE: tls.ca, ZENITH_TEMPORAL_TLS_CERT_FILE: tls.cert, ZENITH_TEMPORAL_TLS_KEY_FILE: tls.key, ZENITH_TEMPORAL_TLS_SERVER_NAME: 'temporal' });
};
const directory = (name: string) => path.join(temp, 'out', name);

beforeAll(() => {
  temp = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'zenith-production-'));
  const [ca, cert, key] = ['ca.crt', 'client.crt', 'client.key'].map(name => path.join(temp, name));
  const openssl = (...args: string[]) => expect(spawnSync('openssl', args, { cwd: temp, stdio: 'ignore' }).status).toBe(0);
  openssl('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=unit-ca', '-keyout', 'ca.key', '-out', 'ca.crt');
  openssl('req', '-new', '-newkey', 'rsa:2048', '-nodes', '-subj', '/CN=unit-client', '-keyout', 'client.key', '-out', 'client.csr');
  openssl('x509', '-req', '-days', '2', '-in', 'client.csr', '-CA', 'ca.crt', '-CAkey', 'ca.key', '-CAcreateserial', '-out', 'client.crt');
  for (const file of [ca, cert, key]) fs.chmodSync(file, 0o600);
  tls = { ca, cert, key };
  github = { appId: '123456', clientId: 'Iv1.unit0123456789',
    privateKeyFile: privateFile('app.pem', generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs1', format: 'pem' }).toString()),
    clientSecretFile: privateFile('client-secret', `${secret()}\n`), webhookSecretFile: privateFile('webhook-secret', `${secret()}\n`) };
});
afterAll(() => fs.rmSync(temp, { recursive: true, force: true }));

describe('production defaults', () => {
  it('lets the worker provision its schedule, holds cloud dispatch and keeps agent access off', () => {
    const config = prepare(input(), directory('defaults')), files = environmentsFor(config, directory('defaults'));
    expect(executionWorkerConfigFromEnv(files['worker.env']).reconcile?.mode).toBe('provision');
    expect(files['api.env']).not.toHaveProperty('ZENITH_WORKER_RECONCILE_SCHEDULE_MODE');
    for (const name of ['api.env', 'worker.env']) expect(files[name]).toMatchObject({ ZENITH_CLOUD_DISPATCH: 'off', ZENITH_AGENT_CONTROL: '0' });
    expect(files['api.env'].ZENITH_PLATFORM_ORIGIN).toBe('https://zenith.unit.invalid');
    expect(planFor(config)).toMatchObject({ cloudDispatch: 'off', agentAccess: 'off', temporalAuthentication: 'api-key', githubApp: 'not-configured' });
  });
  it('accepts the deliberate opposite of each default and refuses anything else', () => {
    const on = prepare(input(v => Object.assign(v.environment, { ZENITH_CLOUD_DISPATCH: 'on', ZENITH_AGENT_CONTROL: '1', ZENITH_WORKER_RECONCILE_SCHEDULE_MODE: 'observe' })), directory('opposite'));
    expect(environmentsFor(on, directory('opposite'))['worker.env']).toMatchObject({ ZENITH_CLOUD_DISPATCH: 'on', ZENITH_AGENT_CONTROL: '1', ZENITH_WORKER_RECONCILE_SCHEDULE_MODE: 'observe' });
    for (const [field, value] of [['ZENITH_CLOUD_DISPATCH', 'true'], ['ZENITH_AGENT_CONTROL', 'yes'], ['ZENITH_WORKER_RECONCILE_SCHEDULE_MODE', 'create']])
      expect(() => validateInput(input(v => { v.environment[field] = value; })), field).toThrow(new RegExp(`^installation:${field}$`));
  });
  it('keeps the agent surface on for the disposable acceptance stack', () => {
    const config = { mode: 'disposable', images: input().images, apiPort: 1, installationId: 'a', environment: {} } as unknown as Parameters<typeof environmentsFor>[0];
    expect(environmentsFor(config, '/private/unit')['api.env']).toMatchObject({ ZENITH_AGENT_CONTROL: '1', ZENITH_CLOUD_DISPATCH: 'off' });
  });
});

describe('production Temporal authentication', () => {
  it('copies a CA and client certificate and renders only container paths', () => {
    const dir = directory('mtls'), config = prepare(input(mtls), dir);
    expect(config.environment).toMatchObject({ ZENITH_TEMPORAL_TLS_CA_FILE: '/run/zenith-temporal/ca.crt', ZENITH_TEMPORAL_TLS_CERT_FILE: '/run/zenith-temporal/client.crt', ZENITH_TEMPORAL_TLS_KEY_FILE: '/run/zenith-temporal/client.key' });
    expect(fs.readFileSync(path.join(dir, 'temporal-tls/client.key'), 'utf8')).toBe(fs.readFileSync(tls.key, 'utf8'));
    expect(readPrepared(dir)).toEqual(config);
    expect(planFor(config).temporalAuthentication).toBe('client-certificate');
    expect(environmentsFor(config, dir)['temporal.env']).toMatchObject({ TEMPORAL_ADDRESS: 'temporal.unit.invalid:7233', TEMPORAL_TLS_CLIENT_KEY_PATH: '/run/zenith-temporal/client.key', TEMPORAL_TLS_SERVER_NAME: 'temporal' });
  });
  it.each([
    ['both forms', (v: Input) => { const key = v.environment.ZENITH_TEMPORAL_API_KEY; mtls(v); v.environment.ZENITH_TEMPORAL_API_KEY = key; }, 'temporal-authentication'],
    ['a certificate without its key', (v: Input) => { mtls(v); delete v.environment.ZENITH_TEMPORAL_TLS_KEY_FILE; }, 'ZENITH_TEMPORAL_TLS_KEY_FILE'],
    ['a certificate without a CA', (v: Input) => { mtls(v); delete v.environment.ZENITH_TEMPORAL_TLS_CA_FILE; }, 'ZENITH_TEMPORAL_TLS_CA_FILE'],
    ['neither form', (v: Input) => { delete v.environment.ZENITH_TEMPORAL_API_KEY; }, 'ZENITH_TEMPORAL_API_KEY'],
  ] as const)('refuses %s', (_, change, reason) => { expect(() => validateInput(input(change))).toThrow(new RegExp(`^installation:${reason}$`)); });
  it('refuses a key that does not match the certificate and a file others can read, before writing anything', () => {
    const other = privateFile('other.key', generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' }).toString());
    expect(() => prepare(input(v => { mtls(v); v.environment.ZENITH_TEMPORAL_TLS_KEY_FILE = other; }), directory('mismatch'))).toThrow('ZENITH_TEMPORAL_TLS_KEY_FILE');
    fs.chmodSync(other, 0o644);
    expect(() => prepare(input(v => { mtls(v); v.environment.ZENITH_TEMPORAL_TLS_KEY_FILE = other; }), directory('mismatch'))).toThrow('private-permissions');
    expect(fs.existsSync(directory('mismatch'))).toBe(false);
  });
});

describe('client certificates issued per service by a dedicated Temporal server', () => {
  // deploy/temporal/certs.sh writes these directories, owned by the container user that reads each.
  const root = process.getuid?.() === 0;
  const clients = (name: string) => {
    const base = path.join(temp, name);
    for (const [service, uid] of [['api', 1001], ['worker', 10001]] as const) {
      const at = path.join(base, service); fs.mkdirSync(at, { recursive: true });
      for (const [file, source] of [['ca.crt', tls.ca], ['client.crt', tls.cert], ['client.key', tls.key]]) { fs.copyFileSync(source, path.join(at, file)); fs.chmodSync(path.join(at, file), 0o400); if (root) fs.chownSync(path.join(at, file), uid, uid); }
      fs.chmodSync(at, 0o500); if (root) fs.chownSync(at, uid, uid);
    }
    return base;
  };
  const dedicated = (base: string) => input(v => { delete v.environment.ZENITH_TEMPORAL_API_KEY; v.temporalClientDirectory = base; v.temporalNetwork = 'zenith-temporal-clients'; v.environment.ZENITH_TEMPORAL_ADDRESS = 'temporal:7233'; });
  it.runIf(root)('mounts each service its own directory in place, so a renewed certificate needs only a restart', () => {
    const base = clients('clients'), dir = directory('per-service'), config = prepare(dedicated(base), dir);
    const { services } = JSON.parse(fs.readFileSync(path.join(dir, 'private-binds.compose.json'), 'utf8'));
    expect(services.api).toEqual({ volumes: [`${base}/api:/run/zenith-temporal:ro`], networks: ['temporal'] });
    expect(services['execution-worker']).toEqual({ volumes: [`${base}/worker:/run/zenith-temporal:ro`], networks: ['temporal'] });
    expect(services['temporal-provision'].volumes).toEqual([`${base}/api:/run/zenith-temporal:ro`]);
    expect(linuxPrivateBinds(config, dir, 'linux').copies).toEqual([]); expect(fs.existsSync(path.join(dir, 'temporal-tls'))).toBe(false);
    for (const name of ['api.env', 'worker.env']) expect(environmentsFor(config, dir)[name]).toMatchObject({ ZENITH_TEMPORAL_TLS_CERT_FILE: '/run/zenith-temporal/client.crt', ZENITH_TEMPORAL_TLS_KEY_FILE: '/run/zenith-temporal/client.key' });
    expect(readPrepared(dir)).toEqual(config); expect(planFor(config).temporalAuthentication).toBe('client-certificate');
    const joined = directory('per-service-joined'); prepareJoin(path.join(dir, 'keyring.json'), joined);
    expect(fs.readFileSync(path.join(joined, 'worker.compose.json'), 'utf8')).toContain(`${base}/worker:/run/zenith-temporal:ro`);
  });
  it.runIf(root)('refuses files the container user could not use or others could read', () => {
    const base = clients('loose'); fs.chmodSync(path.join(base, 'worker/client.key'), 0o440);
    expect(() => prepare(dedicated(base), directory('loose'))).toThrow('installation:temporalClientDirectory');
    fs.chmodSync(path.join(base, 'worker/client.key'), 0o400); fs.chownSync(path.join(base, 'api/client.key'), 0, 0);
    expect(() => prepare(dedicated(base), directory('loose'))).toThrow('installation:temporalClientDirectory');
  });
  it('is one alternative to an API key and to single certificate files, never a mixture', () => {
    const base = '/etc/zenith/temporal/clients';
    expect(() => validateInput(dedicated(base))).not.toThrow();
    expect(() => validateInput({ ...dedicated(base), temporalClientDirectory: 'clients' })).toThrow('temporalClientDirectory');
    expect(() => validateInput(input(v => { v.temporalClientDirectory = base; }))).toThrow('temporal-authentication');
    expect(() => validateInput(input(v => { mtls(v); v.temporalClientDirectory = base; }))).toThrow('temporal-authentication');
  });
});

describe('database certificate authority', () => {
  it('reaches exactly the three services that open the database, as an additional trust root', () => {
    const dir = directory('database-ca'), config = prepare(input(v => { v.databaseCaFile = tls.ca; }), dir), files = environmentsFor(config, dir);
    for (const name of ['api.env', 'worker.env', 'migration.env']) expect(files[name].NODE_EXTRA_CA_CERTS, name).toBe('/run/zenith-database/ca.crt');
    const { document, copies } = linuxPrivateBinds(config, dir, 'linux');
    expect(Object.keys(document.services).sort()).toEqual(['api', 'execution-worker', 'platform-migrate']);
    expect(copies.map(copy => copy.uid)).toEqual(['1001', '10001']);
    expect(readPrepared(dir)).toEqual(config);
    expect(JSON.parse(fs.readFileSync(path.join(dir, 'installation.json'), 'utf8')).databaseCaFile).toBe('/run/zenith-database/ca.crt');
    prepareJoin(path.join(dir, 'keyring.json'), directory('database-ca-joined')); readPrepared(directory('database-ca-joined'));
  });
  it('refuses a leaf certificate and a relative path', () => {
    expect(() => prepare(input(v => { v.databaseCaFile = tls.cert; }), directory('database-leaf'))).toThrow('databaseCaFile');
    expect(() => validateInput(input(v => { v.databaseCaFile = 'ca.crt'; }))).toThrow('databaseCaFile');
  });
});

describe('GitHub App custody', () => {
  it('gives the API all three secrets and the worker only the App ID and private key', () => {
    const dir = directory('github'), config = prepare(input(v => { v.githubApp = github; }), dir), files = environmentsFor(config, dir);
    expect(files['api.env']).toMatchObject({ ZENITH_GITHUB_APP_ID: '123456', ZENITH_GITHUB_APP_CLIENT_ID: github.clientId, ZENITH_GITHUB_APP_PRIVATE_KEY_FILE: '/run/zenith-github/app/app-key.pem',
      ZENITH_GITHUB_APP_CLIENT_SECRET_FILE: '/run/zenith-github/app/client-secret', ZENITH_GITHUB_APP_WEBHOOK_SECRET_FILE: '/run/zenith-github/webhook/webhook-secret' });
    expect(Object.keys(files['worker.env']).filter(key => key.startsWith('ZENITH_GITHUB_')).sort()).toEqual(['ZENITH_GITHUB_APP_ID', 'ZENITH_GITHUB_APP_PRIVATE_KEY_FILE']);
    expect(fs.readdirSync(path.join(dir, 'github/worker'))).toEqual(['app-key.pem']);
    expect(fs.readdirSync(path.join(dir, 'github/webhook'))).toEqual(['webhook-secret']);
    expect(JSON.parse(fs.readFileSync(path.join(dir, 'installation.json'), 'utf8')).githubApp).toEqual({ appId: '123456', clientId: github.clientId });
    const { document, copies } = linuxPrivateBinds(config, dir, 'linux');
    const targets = (service: string) => document.services[service].volumes!.map(mount => String(mount).split(':')[1]);
    expect(targets('api')).toEqual(['/run/zenith-github/app', '/run/zenith-github/webhook']);
    expect(targets('execution-worker')).toEqual(['/run/zenith-github/app']);
    expect(copies.map(copy => [copy.uid, copy.files])).toEqual([['1001', ['app-key.pem', 'client-secret']], ['1001', ['webhook-secret']], ['10001', ['app-key.pem']]]);
  });
  it('keeps the secrets through rotation and gives a joined worker only the private key', () => {
    const dir = directory('github-rotate');
    prepare(input(v => { v.githubApp = github; mtls(v); }), dir);
    const rotated = rotateKeys(dir);
    expect(readPrepared(dir)).toEqual(rotated);
    const joined = directory('github-joined'), peer = prepareJoin(path.join(dir, 'keyring.json'), joined);
    expect(readPrepared(joined)).toEqual(peer);
    expect(fs.readdirSync(path.join(joined, 'github'))).toEqual(['worker']);
    expect(fs.readdirSync(path.join(joined, 'temporal-tls')).sort()).toEqual(['ca.crt', 'client.crt', 'client.key']);
    expect(JSON.parse(fs.readFileSync(path.join(joined, 'worker.compose.json'), 'utf8')).services[`execution-worker-${peer.workerId}`].volumes.map((mount: string) => mount.split(':')[1]))
      .toEqual(['/var/lib/zenith', '/run/zenith-temporal', '/run/zenith-github/app']);
    expect(linuxPrivateBinds(peer, joined, 'linux').copies.every(copy => copy.uid === '10001')).toBe(true);
  });
  it('refuses a partial App, a symlink, a hard link and a short webhook secret', () => {
    const { webhookSecretFile: _, ...partial } = github;
    expect(() => validateInput(input(v => { v.githubApp = partial as typeof github; }))).toThrow('githubApp');
    const link = path.join(temp, 'linked'); fs.symlinkSync(github.privateKeyFile, link);
    expect(() => prepare(input(v => { v.githubApp = { ...github, privateKeyFile: link }; }), directory('link'))).toThrow('private-path-symlink');
    const hard = path.join(temp, 'hard'); fs.linkSync(github.clientSecretFile, hard);
    try { expect(() => prepare(input(v => { v.githubApp = { ...github, clientSecretFile: hard }; }), directory('link'))).toThrow('githubApp.clientSecretFile'); }
    finally { fs.rmSync(hard); }
    expect(() => prepare(input(v => { v.githubApp = { ...github, webhookSecretFile: privateFile('short', 'short') }; }), directory('link'))).toThrow('githubApp.webhookSecretFile');
    expect(fs.existsSync(directory('link'))).toBe(false);
  });
});

describe('release rendering', () => {
  it('runs the composition recorded at preparation and still refuses a changed file', () => {
    const dir = directory('recorded'), config = prepare(input(), dir);
    expect(composeArgs(config, dir)).toContain(path.join(dir, 'compose.yml'));
    fs.appendFileSync(path.join(dir, 'compose.yml'), '\n');
    expect(() => readPrepared(dir)).toThrow('effective-configuration-drift');
  });
  it('attaches an existing Temporal network only to the services that use it', () => {
    const dir = directory('network');
    prepare(input(v => { v.temporalNetwork = 'zenith-temporal'; }), dir);
    const binds = JSON.parse(fs.readFileSync(path.join(dir, 'private-binds.compose.json'), 'utf8'));
    expect(binds.networks).toEqual({ temporal: { external: true, name: 'zenith-temporal' } });
    expect(Object.keys(binds.services).sort()).toEqual(['api', 'execution-worker', 'temporal-provision']);
    expect(() => validateInput(input(v => { v.temporalNetwork = 'a b'; }))).toThrow('temporalNetwork');
  });
  it('stages a directory in place with its own owner and mode, listing the exact files', () => {
    const { copies } = stagedComposition({ services: { api: { user: '1001:1001', volumes: ['/private/github/webhook:/run/x:ro'] } } },
      { privateRoot: '/private', stageRoot: '/private/staged', platform: 'linux', directories: { '/private/github/webhook': ['webhook-secret'] } });
    const script = stagingArguments(copies, { stageRoot: '/private/staged', image: image('api') }).at(-1);
    expect(script).toContain('chmod 0700'); expect(script).toContain('chmod 0400'); expect(script).toContain('webhook-secret');
    expect(() => stagedComposition({ services: { api: { user: '1001:1001', volumes: ['/private/d:/run/x:ro'] } } },
      { privateRoot: '/private', stageRoot: '/private/staged', platform: 'linux', directories: { '/private/d': ['a;b'] } })).toThrow('private-staging:input');
  });
  it('lists every beta and sign-in field in the example input', () => {
    const example = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../deploy/self-hosted/production.input.example.json'), 'utf8'));
    for (const field of ['ZENITH_BETA_PROFILE', 'ZENITH_HOSTED_MODE', 'ZENITH_WAITLIST_ADMIN_IDS', 'ZENITH_WAITLIST_GATE_ENABLED', 'NEXT_PUBLIC_SUPABASE_OAUTH_PROVIDERS', 'ZENITH_CLOUD_DISPATCH', 'ZENITH_AGENT_CONTROL', 'ZENITH_WORKER_RECONCILE_SCHEDULE_MODE'])
      expect(example.environment, field).toHaveProperty(field);
    expect(example.environment.ZENITH_CLOUD_DISPATCH).toBe('off');
    expect(Object.keys(example.githubApp)).toEqual(['appId', 'clientId', 'privateKeyFile', 'clientSecretFile', 'webhookSecretFile']);
    expect(() => validateInput(example)).toThrow(/^installation:/);
  });
});
