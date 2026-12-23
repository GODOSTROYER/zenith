import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { prepare, prepareJoin, readPrepared, planFor, composeArgs, validateInput, environmentsFor } from '../../scripts/deploy/installation.mjs';
import { assertTemporalMtlsFiles, temporalMtlsComposition, temporalMtlsEnvironment, TEMPORAL_MTLS_MOUNT_FILE } from '../../scripts/deploy/temporal-client-mtls.mjs';
import { connectionOptionsFor, temporalConfigFromEnv } from '../../src/lib/workflows/config';

type Input = Parameters<typeof prepare>[0];
const tmp: string[] = [];
const scratch = () => { const d = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'zenith-mtls-')); tmp.push(d); return d; };
afterEach(() => { vi.restoreAllMocks(); for (const d of tmp.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });
const input = (): Input => {
  const url = 'https://abcdefghijklmnopqrst.supabase.co', image = 'unit/fixture@sha256:' + 'd'.repeat(64);
  return { mode: 'production', apiPort: 3400, images: { api: image, migration: image, worker: image }, temporalClientMtls: true,
    environment: { NEXT_PUBLIC_SITE_URL: 'https://control.unit.invalid', SUPABASE_URL: url, NEXT_PUBLIC_SUPABASE_URL: url,
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'p'.repeat(48), SUPABASE_SERVICE_ROLE_KEY: 's'.repeat(48),
      SUPABASE_DB_URL: 'postgresql://postgres.abcdefghijklmnopqrst:test@aws-unit.pooler.supabase.com:6543/postgres?sslmode=verify-full',
      ZENITH_PLATFORM_MIGRATION_URL: 'postgresql://postgres:test@db.abcdefghijklmnopqrst.supabase.co:5432/postgres?sslmode=verify-full',
      ZENITH_TEMPORAL_ADDRESS: 'temporal.unit.invalid:7233', ZENITH_TEMPORAL_NAMESPACE: 'zenith-unit', ZENITH_TEMPORAL_TLS: 'true' } };
};

describe('explicit installer authentication mode', () => {
  it('preserves the existing production API-key path, without silently accepting anonymous TLS', () => {
    const value = input(); delete value.temporalClientMtls;
    expect(() => validateInput(value)).toThrow('ZENITH_TEMPORAL_API_KEY');
    value.environment.ZENITH_TEMPORAL_API_KEY = 'k'.repeat(48);
    expect(() => validateInput(value)).not.toThrow();
  });
  it.each([false, null, 'true', {}, { key: '/host/file' }])('rejects malformed opt-in %j', flag => {
    expect(() => validateInput({ ...input(), temporalClientMtls: flag } as Input)).toThrow('temporal-mtls-input');
  });
  it('refuses mTLS in disposable mode or mixed key authentication', () => {
    expect(() => validateInput({ ...input(), mode: 'disposable' })).toThrow('temporal-mtls-input');
    const v = input(); v.environment.ZENITH_TEMPORAL_API_KEY = 'k'.repeat(48);
    expect(() => validateInput(v)).toThrow('temporal-auth-mode');
  });
  it.each(['ZENITH_TEMPORAL_TLS_CA_FILE', 'ZENITH_TEMPORAL_TLS_CERT_FILE', 'ZENITH_TEMPORAL_TLS_KEY_FILE', 'ZENITH_TEMPORAL_TLS_SERVER_NAME'])('refuses unscoped operator override %s', field => {
    const v = input(); v.environment[field] = '/unreviewed/location';
    expect(() => validateInput(v)).toThrow('unknown-environment-field');
  });
  it('requires TLS, non-loopback endpoint and a valid namespace', () => {
    for (const [key, value, failure] of [['ZENITH_TEMPORAL_TLS', 'false', 'ZENITH_TEMPORAL_TLS'], ['ZENITH_TEMPORAL_ADDRESS', '127.0.0.1:7233', 'ZENITH_TEMPORAL_TLS'], ['ZENITH_TEMPORAL_NAMESPACE', '../other', 'ZENITH_TEMPORAL_NAMESPACE']]) {
      const v = input(); v.environment[key] = value; expect(() => validateInput(v)).toThrow(failure);
    }
  });
});

const hostDir = 'temporal-client-files';
const names = ['ca.crt', 'client.crt', 'client.key'];
const roles = ['api', 'worker'] as const;
const mountSource = (dir: string, role: string, name: string) => path.join(dir, hostDir, role + '-' + name);
function supply(dir: string, workerOnly = false, github = false) {
  for (const role of workerOnly ? ['worker'] : roles) for (const name of names) {
    fs.writeFileSync(mountSource(dir, role, name), 'synthetic-' + role + '-' + name, { mode: 0o400 });
  }
  if (github) for (const name of ['api-app.pem', 'api-client-secret', 'api-webhook-secret', 'worker-app.pem']) {
    fs.writeFileSync(path.join(dir, 'github-app-files', name), 'x'.repeat(50), { mode: 0o400 });
  }
}
// Real file metadata, except the container UID: local tests must not require chown or root.
const realStat = fs.lstatSync.bind(fs);
const roleOwners = (p: string) => {
  const s = realStat(p);
  const basename = path.basename(p);
  return [hostDir, 'github-app-files'].includes(path.basename(path.dirname(p))) && /^(api|worker)-/.test(basename)
    ? Object.assign(Object.create(s), { uid: basename.startsWith('api-') ? 1001 : 10001 }) as fs.Stats : s;
};

describe.skipIf(process.platform !== 'linux')('metadata-only hosted Temporal client packaging', () => {
  it('scopes separate identities to API/worker only; SDK accepts the mapped client files without an API key', () => {
    const primary = path.join(scratch(), 'primary'), v = input();
    v.githubApp = { appId: '42', clientId: 'Iv1.synthetic' }; // both overlays must survive.
    const config = prepare(v, primary), env = environmentsFor(config, primary);
    expect(fs.readdirSync(path.join(primary, hostDir))).toEqual([]); // no auto-generated or copied credentials
    expect(() => assertTemporalMtlsFiles(primary, false)).toThrow(/^installation:temporal-mtls-file-custody$/);
    expect(planFor(config).temporalClientMtls).toEqual({ configured: true, namespaceAuthenticated: false, workerPollVerified: false });
    expect(readPrepared(primary).installationId).toBe(config.installationId);
    const layout = JSON.parse(fs.readFileSync(path.join(primary, TEMPORAL_MTLS_MOUNT_FILE), 'utf8'));
    expect(Object.keys(layout.services).sort()).toEqual(['api', 'execution-worker']);
    supply(primary, false, true);
    for (const role of roles) {
      const service = layout.services[role === 'api' ? 'api' : 'execution-worker'];
      expect(service.volumes).toHaveLength(3);
      const runtime = { ...env[role + '.env'] };
      for (const [key, target] of Object.entries(temporalMtlsEnvironment)) {
        const source = mountSource(primary, role, path.basename(target));
        expect(runtime[key]).toBe(target);
        expect(service.volumes).toContainEqual({ type: 'bind', source, target, read_only: true, bind: { create_host_path: false } });
        runtime[key] = source; // emulated bind: feed the actual adapter this role's synthetic bytes.
      }
      const opts = connectionOptionsFor(temporalConfigFromEnv(runtime));
      expect(opts.apiKey).toBeUndefined();
      expect(opts.tls).toMatchObject({ serverRootCACertificate: Buffer.from('synthetic-' + role + '-ca.crt'),
        clientCertPair: { crt: Buffer.from('synthetic-' + role + '-client.crt'), key: Buffer.from('synthetic-' + role + '-client.key') } });
    }
    for (const kind of ['migration.env', 'compose.env']) expect(Object.keys(env[kind]).some(k => k.startsWith('ZENITH_TEMPORAL_'))).toBe(false);
    vi.spyOn(fs, 'lstatSync').mockImplementation(roleOwners as typeof fs.lstatSync);
    const argv = composeArgs(config, primary);
    expect(argv.slice(0, 3)).toEqual(['--host', 'unix:///var/run/docker.sock', 'compose']);
    expect(argv).toEqual(expect.arrayContaining([path.join(primary, 'github-app.compose.json'), path.join(primary, TEMPORAL_MTLS_MOUNT_FILE)]));
    fs.writeFileSync(path.join(primary, TEMPORAL_MTLS_MOUNT_FILE), '{}\n');
    expect(() => readPrepared(primary)).toThrow('effective-configuration-drift');
  });
  it('preflight refuses missing files without printing a credential, and mTLS alone selects the local Docker daemon', () => {
    const primary = path.join(scratch(), 'primary'), v = input(), config = prepare(v, primary);
    const cli = spawnSync(process.execPath, ['--no-warnings', path.resolve(__dirname, '../../scripts/deploy/installation.mjs'), 'preflight', primary], {
      encoding: 'utf8', env: { PATH: process.env.PATH, NODE_ENV: 'test' },
    });
    expect(cli.status).toBe(1); expect(cli.stdout).toBe('');
    expect(cli.stderr.trim()).toBe('installation:temporal-mtls-file-custody');
    expect(() => composeArgs(config, primary)).toThrow('temporal-mtls-file-custody');
    supply(primary);
    vi.spyOn(fs, 'lstatSync').mockImplementation(roleOwners as typeof fs.lstatSync);
    const argv = composeArgs(config, primary);
    expect(argv.slice(0, 3)).toEqual(['--host', 'unix:///var/run/docker.sock', 'compose']);
    expect(argv.filter(arg => arg.endsWith('compose.json'))).toEqual([path.join(primary, TEMPORAL_MTLS_MOUNT_FILE)]);
  });
  it('requires newly supplied worker-only files on a joined worker and fails closed on changed custody', () => {
    const root = scratch(), primary = path.join(root, 'primary'), peer = path.join(root, 'peer');
    prepare(input(), primary); const worker = prepareJoin(path.join(primary, 'keyring.json'), peer);
    expect(fs.readdirSync(path.join(peer, hostDir))).toEqual([]); // never copy the parent's TLS identities to another worker
    const env = environmentsFor(worker, peer);
    expect(env['api.env'].ZENITH_TEMPORAL_TLS_KEY_FILE).toBeUndefined();
    expect(env['worker.env'].ZENITH_TEMPORAL_TLS_KEY_FILE).toBe(temporalMtlsEnvironment.ZENITH_TEMPORAL_TLS_KEY_FILE);
    expect(Object.keys(temporalMtlsComposition(peer, worker.workerId).services)).toEqual(['execution-worker-' + worker.workerId]);
    supply(peer, true);
    expect(() => assertTemporalMtlsFiles(peer, true, roleOwners)).not.toThrow();
    expect(() => assertTemporalMtlsFiles(peer, false, roleOwners)).toThrow('temporal-mtls-file-custody');
    const file = mountSource(peer, 'worker', 'client.key');
    fs.chmodSync(file, 0o644);
    expect(() => assertTemporalMtlsFiles(peer, true, roleOwners)).toThrow(/^installation:temporal-mtls-file-custody$/);
    fs.chmodSync(file, 0o400); fs.linkSync(file, path.join(root, 'duplicate-inode'));
    expect(() => assertTemporalMtlsFiles(peer, true, roleOwners)).toThrow(/^installation:temporal-mtls-file-custody$/);
  });
});
