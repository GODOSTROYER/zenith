import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { prepare, readPrepared, readRelease, rotateKeys } from '../../scripts/deploy/installation.mjs';
import { installationReadiness, migrationPreflight, rollback, startInstallation, upgrade } from '../../scripts/deploy/operations.mjs';

const secret = () => randomBytes(32).toString('hex'), ref = 'abcdefghijklmnopqrst';
const image = (name: string) => `zenith-unit/${name}@sha256:${secret()}`;
const images = () => ({ api: image('api'), worker: image('worker'), migration: image('migration') });
const appKey = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs1', format: 'pem' }).toString();
let temp: string, dir: string;

/** A scripted Docker engine: containers run whatever image the effective compose.env names at `up`. */
class Engine {
  calls: string[][] = []; running: Record<string, string> = {}; unhealthy = new Set<string>(); baked = true;
  applied = 68; pending: Record<string, number[]> = {}; contract: number[] = []; failMigration = false; joined = '';
  run = (args: string[]) => {
    this.calls.push(args);
    const ok = (stdout = '') => ({ status: 0, stdout }), bad = (stdout = '') => ({ status: 1, stdout });
    if (args[0] === 'version') return ok('amd64\n');
    if (args[0] === 'ps') return ok(this.joined);
    if (args[0] === 'image') return args.includes('{{.Architecture}}') ? ok('amd64\n') : ok(JSON.stringify([args.at(-1)]));
    if (args[0] === 'pull') return ok();
    if (args[0] === 'run') return args.includes('--network') && args.join(' ').includes('/app/.next') ? (this.baked ? ok() : bad()) : ok();
    if (args[0] === 'inspect') {
      const service = args.at(-1)!, used = this.running[service];
      return used ? ok(JSON.stringify([{ Image: used, RestartCount: 0, State: { Status: 'running', Health: { Status: this.unhealthy.has(used) ? 'unhealthy' : 'healthy' } } }])) : bad();
    }
    expect(args[0]).toBe('compose');
    const settings = Object.fromEntries(fs.readFileSync(args[args.indexOf('--env-file') + 1], 'utf8').trim().split('\n').map(line => line.split(/=(.*)/s)));
    const migration = settings.ZENITH_MIGRATION_IMAGE, pending = this.pending[migration] ?? [];
    if (args.includes('--dry-run') || args.includes('--status')) {
      const line = `Ledger: present; applied: ${Array.from({ length: this.applied }, (_, i) => `${i + 1}:m`).join(', ')}; pending: ${pending.map(v => `${v}:m`).join(', ') || 'none'}\n`;
      const contract = this.contract.filter(v => pending.includes(v)), allow = args.find(arg => arg.startsWith('ZENITH_ALLOW_CONTRACT_MIGRATIONS='));
      const text = line + (contract.length ? `Contract migrations needing operator confirmation (drain the previous release first): ZENITH_ALLOW_CONTRACT_MIGRATIONS=${contract.join(',')}\n` : '');
      if (args.includes('--status')) return pending.length ? bad(text) : ok(text);
      return contract.length && allow !== `ZENITH_ALLOW_CONTRACT_MIGRATIONS=${contract.join(',')}` ? bad(text) : ok(text);
    }
    if (args.includes('platform-migrate')) { if (this.failMigration) return bad(); this.applied = Math.max(this.applied, ...pending); for (const key of Object.keys(this.pending)) this.pending[key] = []; return ok(); }
    if (args.includes('temporal-provision')) return ok();
    const service = args.at(-1)!;
    if (args.includes('up')) { this.running[service] = service === 'api' ? settings.ZENITH_API_IMAGE : settings.ZENITH_WORKER_IMAGE; return ok(); }
    if (args.includes('stop')) return ok();
    if (args.includes('ps')) return ok(`${service}\n`);
    if (args.includes('exec')) return ok(JSON.stringify({ ready: !this.unhealthy.has(this.running['execution-worker']), checks: { temporal: 'ok' } }));
    throw new Error(`unexpected ${args.join(' ')}`);
  };
  did = (word: string) => this.calls.filter(args => args.includes(word));
}
let engine: Engine;
const web: typeof fetch = async request => {
  const url = new URL(String(request));
  if (url.pathname === '/api/readyz') return Response.json({ status: 'ready' });
  if (url.pathname === '/api/me') return Response.json({ configured: true });
  if (url.pathname === '/login') return new Response('<html></html>', { headers: { 'content-type': 'text/html' } });
  if (url.pathname === '/auth/callback') return new Response(null, { status: 307, headers: { location: 'https://zenith.unit.invalid/login?error=access_denied' } });
  if (url.pathname === '/overview') return new Response(null, { status: 307, headers: { location: '/login?next=%2Foverview' } });
  return new Response(null, { status: 401 });
};
const deps = () => ({ run: engine.run, fetcher: web, wait: async () => undefined, healthAttempts: 3 });
const change = (extra = {}) => ({ images: images(), databaseBackupReference: 'supabase-backup 2026-12-25T10:00Z', ...extra });

beforeEach(() => {
  temp = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'zenith-operations-')); dir = path.join(temp, 'installation'); engine = new Engine();
  const file = (name: string, content: string) => { const at = path.join(temp, name); fs.writeFileSync(at, content, { mode: 0o600 }); return at; };
  const githubApp = { appId: '1', clientId: 'Iv1.unit', privateKeyFile: file('app.pem', appKey), clientSecretFile: file('client', secret()), webhookSecretFile: file('webhook', secret()) };
  prepare({ mode: 'production', apiPort: 36400, images: images(), githubApp, environment: {
    NEXT_PUBLIC_SITE_URL: 'https://zenith.unit.invalid', SUPABASE_URL: `https://${ref}.supabase.co`, NEXT_PUBLIC_SUPABASE_URL: `https://${ref}.supabase.co`,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: secret(), SUPABASE_SERVICE_ROLE_KEY: secret(),
    SUPABASE_DB_URL: `postgresql://postgres.${ref}:${secret()}@aws-0-unit.pooler.supabase.com:6543/postgres?sslmode=verify-full`,
    ZENITH_PLATFORM_MIGRATION_URL: `postgresql://postgres:${secret()}@db.${ref}.supabase.co:5432/postgres?sslmode=verify-full`,
    ZENITH_TEMPORAL_ADDRESS: 'temporal.unit.invalid:7233', ZENITH_TEMPORAL_NAMESPACE: 'zenith-unit', ZENITH_TEMPORAL_TLS: 'true', ZENITH_TEMPORAL_API_KEY: secret() } }, dir);
});
afterEach(() => fs.rmSync(temp, { recursive: true, force: true }));

describe('start', () => {
  it('confirms Temporal and the schema before starting the worker, then the API', async () => {
    const config = readPrepared(dir), result = await startInstallation(dir, deps());
    expect(result).toMatchObject({ kind: 'installation-start', result: 'started', productionReady: false });
    expect(engine.running).toEqual({ api: config.images.api, 'execution-worker': config.images.worker });
    const order = engine.calls.map(args => args.join(' '));
    const at = (word: string) => order.findIndex(call => call.includes(word));
    expect(at('temporal-provision')).toBeLessThan(at('up --detach')); expect(at('--dry-run')).toBeLessThan(at('up --detach'));
  });
  it('refuses an API image built for another origin or project', async () => {
    engine.baked = false;
    await expect(startInstallation(dir, deps())).rejects.toThrow('installation:image-public-configuration');
    expect(engine.running).toEqual({});
  });
});

describe('upgrade and rollback', () => {
  it('replaces only the images, keeps identity and keys, records the backup and can roll back', async () => {
    await startInstallation(dir, deps());
    const before = readPrepared(dir), next = change();
    expect(await upgrade(dir, next, deps())).toMatchObject({ result: 'upgraded', release: 2 });
    const after = readPrepared(dir);
    expect({ ...after, images: before.images, source: before.source }).toEqual(before);
    expect(after.images).toEqual(next.images); expect(engine.running.api).toBe(next.images.api);
    expect(readRelease(dir)).toMatchObject({ sequence: 2, kind: 'upgrade', databaseBackupReference: next.databaseBackupReference });
    expect(JSON.parse(fs.readFileSync(path.join(dir, 'previous/plan.json'), 'utf8')).images).toEqual(before.images);
    expect(await rollback(dir, deps())).toMatchObject({ result: 'rolled-back', release: 3 });
    expect(readPrepared(dir).images).toEqual(before.images); expect(engine.running['execution-worker']).toBe(before.images.worker);
    expect(fs.existsSync(path.join(dir, 'operation.json')) || fs.existsSync(path.join(dir, 'candidate'))).toBe(false);
  });
  it('returns to the previous images by itself when the new release is unhealthy', async () => {
    await startInstallation(dir, deps());
    const before = fs.readFileSync(path.join(dir, 'installation.json'), 'utf8'), images = readPrepared(dir).images, next = change();
    engine.unhealthy.add(next.images.api);
    await expect(upgrade(dir, next, deps())).rejects.toMatchObject({ message: 'installation:upgrade-failed-returned', report: { result: 'returned', failure: 'api-unhealthy' } });
    expect(engine.running).toEqual({ api: images.api, 'execution-worker': images.worker });
    expect(fs.readFileSync(path.join(dir, 'installation.json'), 'utf8')).toBe(before);
    expect(fs.existsSync(path.join(dir, 'previous'))).toBe(false);
    readPrepared(dir);
  });
  it('leaves running services alone when a migration fails', async () => {
    await startInstallation(dir, deps());
    const ups = engine.did('up').length; engine.failMigration = true;
    const next = change(); engine.pending[next.images.migration] = [69];
    await expect(upgrade(dir, next, deps())).rejects.toMatchObject({ report: { result: 'returned', failure: 'platform-migration' } });
    expect(engine.did('up').length).toBe(ups);
  });
  it('refuses a migration that cannot be undone unless it is named exactly, and then refuses rollback', async () => {
    await startInstallation(dir, deps());
    const next = change(); engine.pending[next.images.migration] = [69, 70]; engine.contract = [70];
    await expect(upgrade(dir, next, deps())).rejects.toThrow('installation:irreversible-migration');
    await expect(upgrade(dir, { ...next, acceptIrreversibleMigrations: [69] }, deps())).rejects.toThrow('installation:irreversible-migration');
    expect(engine.applied).toBe(68); expect(engine.did('stop')).toHaveLength(0);
    engine.joined = 'abc\n';
    await expect(upgrade(dir, { ...next, acceptIrreversibleMigrations: [70] }, deps())).rejects.toThrow('installation:joined-workers-running');
    engine.joined = '';
    await upgrade(dir, { ...next, acceptIrreversibleMigrations: [70] }, deps());
    expect(engine.did('stop')).not.toHaveLength(0);
    await expect(rollback(dir, deps())).rejects.toThrow('installation:rollback-irreversible-migration');
  });
  it('does not return to old images after an irreversible migration was applied', async () => {
    await startInstallation(dir, deps());
    const next = change({ acceptIrreversibleMigrations: [70] }); engine.pending[next.images.migration] = [70]; engine.contract = [70]; engine.unhealthy.add(next.images.api);
    await expect(upgrade(dir, next, deps())).rejects.toMatchObject({ message: 'installation:upgrade-failed-no-return', report: { result: 'failed-no-return' } });
    expect(engine.running.api).toBe(next.images.api);
    await expect(rollback(dir, deps())).rejects.toThrow('installation:rollback-irreversible-migration');
  });
  it.each([
    ['no backup reference', { databaseBackupReference: undefined }, 'databaseBackupReference'],
    ['a backup reference holding credentials', { databaseBackupReference: 'postgresql://postgres:pw@host/db' }, 'databaseBackupReference'],
    ['an unknown field', { projectName: 'other' }, 'unknown-upgrade-field'],
    ['a generated key', { environment: { ZENITH_SECRET_KEY: 'a' } }, 'unknown-environment-field'],
    ['another Supabase project', { environment: { SUPABASE_URL: 'https://uvwxyzabcdefghijklmn.supabase.co' } }, 'upgrade-fixed-field'],
    ['another Temporal namespace', { environment: { ZENITH_TEMPORAL_NAMESPACE: 'other' } }, 'upgrade-fixed-field'],
  ])('refuses %s before touching anything', async (_, extra, reason) => {
    await expect(upgrade(dir, change(extra), deps())).rejects.toThrow(reason);
    expect(engine.calls).toEqual([]);
  });
  it('needs confirmation that newer product migrations were applied', async () => {
    await startInstallation(dir, deps());
    const file = path.join(dir, 'release.json'), release = JSON.parse(fs.readFileSync(file, 'utf8')), latest = release.supabaseMigration;
    fs.writeFileSync(file, JSON.stringify({ ...release, supabaseMigration: '0001_system_of_record.sql' }));
    await expect(upgrade(dir, change(), deps())).rejects.toThrow('installation:supabase-migrations-not-confirmed');
    await upgrade(dir, change({ supabaseMigrationsApplied: latest }), deps());
    expect(readRelease(dir)?.supabaseMigration).toBe(latest);
  });
  it('keeps current keys when rolling back across a rotation', async () => {
    await startInstallation(dir, deps());
    const original = readPrepared(dir); await upgrade(dir, change(), deps());
    const rotated = rotateKeys(dir); await rollback(dir, deps());
    const now = readPrepared(dir);
    expect(now.images).toEqual(original.images); expect(now.environment).toEqual(rotated.environment);
  });
  it('recovers an interrupted upgrade from its snapshot and refuses other changes until then', async () => {
    await startInstallation(dir, deps());
    const before = readPrepared(dir), next = change();
    // The state on disk at the first container replacement, as a killed installer would leave it.
    const killed = path.join(temp, 'killed');
    const run = (args: string[]) => { if (args.includes('up') && !fs.existsSync(killed)) spawnSync('cp', ['-a', dir, killed]); return engine.run(args); };
    await upgrade(dir, next, { ...deps(), run });
    fs.rmSync(dir, { recursive: true }); fs.renameSync(killed, dir);
    const journal = path.join(dir, 'operation.json');
    await expect(upgrade(dir, next, deps())).rejects.toThrow('installation:operation-running');
    fs.writeFileSync(journal, JSON.stringify({ ...JSON.parse(fs.readFileSync(journal, 'utf8')), pid: 2 ** 30 }));
    await expect(upgrade(dir, next, deps())).rejects.toThrow('installation:operation-interrupted');
    expect(() => rotateKeys(dir)).toThrow('operation-interrupted');
    expect(await rollback(dir, deps())).toMatchObject({ result: 'recovered' });
    expect(readPrepared(dir)).toEqual(before); expect(engine.running.api).toBe(before.images.api);
  });
});

describe('readiness', () => {
  it('covers the API, worker, schema, running digests, origin, login redirect and callback', async () => {
    await startInstallation(dir, deps());
    const result = await installationReadiness(dir, deps());
    expect(result).toMatchObject({ kind: 'installation-readiness', ready: true, local: { 'api-readyz': 'passed', 'worker-readyz': 'passed', 'platform-schema': 'passed', 'running-images': 'passed' }, schemaVersionApplied: 68 });
    expect(result.http.checks).toMatchObject({ 'origin-readyz': 'passed', 'login-redirect': 'passed', 'auth-callback': 'passed', 'mcp-bearer-boundary': 'not-enabled' });
    engine.running.api = image('other');
    expect((await installationReadiness(dir, deps())).local['running-images']).toBe('failed');
  });
  it('fails a callback or login redirect that leaves the configured origin', async () => {
    await startInstallation(dir, deps());
    const elsewhere: typeof fetch = async (request, init) => /callback|overview/.test(String(request)) ? new Response(null, { status: 307, headers: { location: 'https://0.0.0.0:3400/login?next=x' } }) : web(request, init);
    const result = await installationReadiness(dir, { ...deps(), fetcher: elsewhere });
    expect(result.http.checks).toMatchObject({ 'login-redirect': 'failed', 'auth-callback': 'failed' }); expect(result.ready).toBe(false);
  });
  it('reads an unreachable database as unknown, never as current', () => {
    expect(() => migrationPreflight(readPrepared(dir), dir, [], () => ({ status: 1, stdout: '' }))).toThrow('installation:platform-database-unavailable');
  });
  it.runIf(process.getuid?.() === 0)('moves from an API key to per-service client certificates, keeps them, and rolls back', async () => {
    await startInstallation(dir, deps());
    const key = readPrepared(dir).environment.ZENITH_TEMPORAL_API_KEY, openssl = (...args: string[]) => expect(spawnSync('openssl', args, { cwd: temp, stdio: 'ignore' }).status).toBe(0);
    openssl('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=unit', '-keyout', 'c.key', '-out', 'c.crt');
    const base = path.join(temp, 'clients');
    for (const [service, uid] of [['api', 1001], ['worker', 10001]] as const) for (const [name, source] of [['ca.crt', 'c.crt'], ['client.crt', 'c.crt'], ['client.key', 'c.key']]) {
      const at = path.join(base, service); fs.mkdirSync(at, { recursive: true, mode: 0o700 }); fs.copyFileSync(path.join(temp, source), path.join(at, name)); fs.chmodSync(path.join(at, name), 0o400); fs.chownSync(path.join(at, name), uid, uid); fs.chownSync(at, uid, uid);
    }
    await expect(upgrade(dir, change({ temporalClientDirectory: base }), deps())).rejects.toThrow('installation:temporal-authentication');
    await upgrade(dir, change({ temporalClientDirectory: base, environment: { ZENITH_TEMPORAL_API_KEY: null } }), deps());
    expect(readPrepared(dir)).toMatchObject({ temporalClientDirectory: base, environment: { ZENITH_TEMPORAL_TLS_CA_FILE: '/run/zenith-temporal/ca.crt' } });
    await upgrade(dir, change(), deps()); expect(readPrepared(dir).temporalClientDirectory).toBe(base);
    await upgrade(dir, change({ temporalClientDirectory: null, environment: { ZENITH_TEMPORAL_API_KEY: key } }), deps());
    expect(readPrepared(dir).temporalClientDirectory).toBeUndefined(); expect(readPrepared(dir).environment.ZENITH_TEMPORAL_TLS_CA_FILE).toBeUndefined();
    await rollback(dir, deps()); expect(readPrepared(dir).temporalClientDirectory).toBe(base);
  });
});
