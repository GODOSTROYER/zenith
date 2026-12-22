import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { assertGithubAppFiles, createGithubAppDirectory, githubAppComposition } from '../../scripts/deploy/github-app-installation.mjs';
import { prepare, prepareJoin, readPrepared, planFor, composeArgs, validateInput } from '../../scripts/deploy/installation.mjs';

const scratch: string[] = [];
const temp = () => { const d = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'zenith-gh-package-')); scratch.push(d); return d; };
afterEach(() => { for (const p of scratch.splice(0)) fs.rmSync(p, { recursive: true, force: true }); });

const publicIds = { appId: '42', clientId: 'Iv1.synthetic' };
function input(): Parameters<typeof prepare>[0] {
  const url = 'https://abcdefghijklmnopqrst.supabase.co';
  const image = 'unit/fixture@sha256:' + 'a'.repeat(64);
  return { mode: 'production', apiPort: 3400, images: { api: image, worker: image, migration: image }, githubApp: publicIds,
    environment: { NEXT_PUBLIC_SITE_URL: 'https://zenith.unit.invalid', SUPABASE_URL: url, NEXT_PUBLIC_SUPABASE_URL: url,
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'k'.repeat(48), SUPABASE_SERVICE_ROLE_KEY: 's'.repeat(48),
      SUPABASE_DB_URL: 'postgresql://postgres.abcdefghijklmnopqrst:unit@aws-0-unit.pooler.supabase.com:6543/postgres?sslmode=verify-full',
      ZENITH_PLATFORM_MIGRATION_URL: 'postgresql://postgres:unit@db.abcdefghijklmnopqrst.supabase.co:5432/postgres?sslmode=verify-full',
      ZENITH_TEMPORAL_ADDRESS: 'temporal.unit.invalid:7233', ZENITH_TEMPORAL_NAMESPACE: 'test',
      ZENITH_TEMPORAL_TLS: 'true', ZENITH_TEMPORAL_API_KEY: 't'.repeat(48) } };
}

const correct = (s: fs.Stats, uid: number): fs.Stats => Object.assign(Object.create(s), { uid });
const dirName = 'github-app-files';
const files = ['api-app.pem', 'api-client-secret', 'api-webhook-secret', 'worker-app.pem'];
// These tests never require root. lstat describes real fixture files with only
// their UID substituted to emulate the two distinct numeric container accounts.
function custodyFixture(workerOnly = false) {
  const base = temp(); createGithubAppDirectory(base);
  const root = path.join(base, dirName);
  for (const file of workerOnly ? ['worker-app.pem'] : files) fs.writeFileSync(path.join(root, file), 'x'.repeat(64), { mode: 0o400 });
  const metadata = (p: string) => {
    const s = fs.lstatSync(p);
    return path.dirname(p) !== root ? s : correct(s, path.basename(p) === 'worker-app.pem' ? 10001 : 1001);
  };
  return { base, root, metadata };
}

describe('production installer GitHub App inputs and role-scoped mounts', () => {
  it('supports optional public IDs, neither OAuth sign-in alone nor partial App metadata opts in', () => {
    const config = input(); delete config.githubApp;
    expect(validateInput(config).githubApp).toBeUndefined();
    expect(validateInput(input()).githubApp).toEqual(publicIds);
    expect(() => validateInput({ ...input(), mode: 'disposable' })).toThrow('github-app-input');
    for (const githubApp of [null, [], {}, { appId: '42' }, { clientId: 'Iv1.synthetic' }, { ...publicIds, inlineSecret: 'never-print-this' },
      { ...publicIds, clientId: '/sensitive/file' }, { ...publicIds, clientId: 'a'.repeat(40) }, { ...publicIds, appId: '00042' },
      { ...publicIds, appId: '9007199254740992' }, { ...publicIds, clientId: 'Iv1.synthetic\nsecret' }]) {
      expect(() => validateInput({ ...input(), githubApp } as Parameters<typeof prepare>[0])).toThrow(/^installation:github-app-input$/);
    }
    for (const key of ['ZENITH_GITHUB_APP_PRIVATE_KEY_FILE', 'ZENITH_GITHUB_APP_WEBHOOK_SECRET', 'ZENITH_GITHUB_APP_CLIENT_SECRET']) {
      const config = input(); config.environment[key] = 'never-print-this';
      expect(() => validateInput(config)).toThrow(/^installation:unknown-environment-field$/);
    }
  });
  it('mounts individual files read-only; there is no worker access to the callback or webhook secret', () => {
    const { services } = githubAppComposition('/private/unit');
    expect(Object.keys(services).sort()).toEqual(['api', 'execution-worker']);
    expect(services.api!.volumes.map(m => path.basename(m.source))).toEqual(files.slice(0, 3));
    expect(services['execution-worker']!.volumes.map(m => path.basename(m.source))).toEqual(['worker-app.pem']);
    for (const [service, mounts] of Object.entries(services)) {
      const uid = service === 'api' ? 1001 : 10001;
      expect(mounts.tmpfs).toEqual([`/run/zenith-github:rw,noexec,nosuid,nodev,size=64k,uid=${uid},gid=${uid},mode=0700`]);
      for (const m of mounts.volumes) expect(m).toMatchObject({ type: 'bind', read_only: true, bind: { create_host_path: false } });
    }
    expect(Object.keys(githubAppComposition('/private/peer', 'ffeedd').services)).toEqual(['execution-worker-ffeedd']);
  });
  it('renders canonical private config for a parent and extra worker; drift and missing custody refuse startup', () => {
    const base = temp(), primary = path.join(base, 'control'), peer = path.join(base, 'peer');
    const config = prepare(input(), primary);
    expect(readPrepared(primary)).toEqual(config);
    expect(JSON.parse(fs.readFileSync(path.join(primary, 'github-app.compose.json'), 'utf8'))).toEqual(githubAppComposition(primary));
    const env = (where: string, file: string) => fs.readFileSync(path.join(where, file + '.env'), 'utf8');
    expect(env(primary, 'api')).toContain('ZENITH_PLATFORM_ORIGIN=https://zenith.unit.invalid\n');
    expect(env(primary, 'api')).toContain('ZENITH_GITHUB_APP_WEBHOOK_SECRET_FILE=/run/zenith-github/webhook-secret\n');
    expect(env(primary, 'worker')).toContain('ZENITH_GITHUB_APP_PRIVATE_KEY_FILE=/run/zenith-github/app-key.pem\n');
    expect(env(primary, 'worker')).not.toMatch(/ZENITH_GITHUB_APP_(CLIENT|WEBHOOK)|ZENITH_PLATFORM_ORIGIN/);
    for (const f of ['compose', 'migration']) expect(env(primary, f)).not.toContain('ZENITH_GITHUB_APP_');
    expect(planFor(config).githubApp).toMatchObject({ privateImportVerified: false, revocationVerified: false });
    expect(() => composeArgs(config, primary)).toThrow('github-app-file-custody');
    for (const name of files) fs.writeFileSync(path.join(primary, dirName, name), 'x'.repeat(64), { mode: 0o400 });
    const real = fs.lstatSync.bind(fs);
    const simulatedUid = vi.spyOn(fs, 'lstatSync').mockImplementation(((p: string) => {
      const s = real(p);
      return path.dirname(p) !== path.join(primary, dirName) ? s : correct(s, path.basename(p) === 'worker-app.pem' ? 10001 : 1001);
    }) as typeof fs.lstatSync);
    try {
      expect(composeArgs(config, primary)).toEqual(expect.arrayContaining(['--host', 'unix:///var/run/docker.sock', path.join(primary, 'github-app.compose.json')]));
    } finally { simulatedUid.mockRestore(); }
    const extra = prepareJoin(path.join(primary, 'keyring.json'), peer);
    expect(readPrepared(peer)).toEqual(extra);
    expect(env(peer, 'api')).not.toContain('ZENITH_GITHUB_APP_');
    expect(JSON.parse(fs.readFileSync(path.join(peer, 'github-app.compose.json'), 'utf8'))).toEqual(githubAppComposition(peer, extra.workerId));
    fs.writeFileSync(path.join(primary, 'github-app.compose.json'), '{}\n');
    expect(() => readPrepared(primary)).toThrow('effective-configuration-drift');
  });
});

describe.skipIf(process.platform !== 'linux')('native Linux metadata-only secret custody', () => {
  it('accepts role-scoped files and allows a worker-only checkout with exactly a key', () => {
    const main = custodyFixture();
    expect(() => assertGithubAppFiles(main.base, false, main.metadata)).not.toThrow();
    const worker = custodyFixture(true);
    expect(() => assertGithubAppFiles(worker.base, true, worker.metadata)).not.toThrow();
    expect(() => assertGithubAppFiles(worker.base, false, worker.metadata)).toThrow(/^installation:github-app-file-custody$/);
  });
  it.each(['missing file', 'symlink', 'hardlink', 'wide permissions', 'wrong owner', 'webhook too short', 'webhook too large',
    'wrong directory owner', 'wide directory permissions', 'unsafe ancestor', 'directory symlink'])('fails closed without printing secret paths: %s', (caseName) => {
    const { base, root, metadata } = custodyFixture();
    const file = path.join(root, 'api-webhook-secret');
    let statAt = metadata;
    if (caseName === 'missing file') fs.unlinkSync(file);
    if (caseName === 'symlink') { fs.unlinkSync(file); fs.symlinkSync('api-client-secret', file); }
    if (caseName === 'hardlink') fs.linkSync(file, path.join(root, 'alternate'));
    if (caseName === 'wide permissions') fs.chmodSync(file, 0o640);
    if (caseName === 'wrong owner') statAt = p => p === file ? correct(metadata(p), 10001) : metadata(p);
    if (caseName.startsWith('webhook too')) { fs.chmodSync(file, 0o600); fs.truncateSync(file, caseName.endsWith('short') ? 31 : 4097); }
    if (caseName === 'wrong directory owner') statAt = p => p === root ? correct(metadata(p), (process.getuid?.() ?? 0) + 1) : metadata(p);
    if (caseName === 'unsafe ancestor') statAt = p => p === path.dirname(base) ? Object.assign(Object.create(metadata(p)), { mode: 0o40777, uid: 0 }) : metadata(p);
    if (caseName === 'wide directory permissions') fs.chmodSync(root, 0o755);
    if (caseName === 'directory symlink') { fs.renameSync(root, root + '-other'); fs.symlinkSync(root + '-other', root); }
    expect(() => assertGithubAppFiles(base, false, statAt)).toThrow(/^installation:github-app-file-custody$/);
  });
});
