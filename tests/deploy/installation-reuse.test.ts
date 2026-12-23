import { spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prepare, prepareJoin, readPrepared, rotateKeys } from '../../scripts/deploy/installation.mjs';

const installer = path.resolve(__dirname, '../../scripts/deploy/installation.mjs');
const preflight = (directory: string) => spawnSync(process.execPath, ['--no-warnings', installer, 'preflight', directory], {
  encoding: 'utf8', env: { PATH: process.env.PATH, NODE_ENV: 'test' },
});
const digest = (bytes: string | Buffer) => createHash('sha256').update(bytes).digest('hex');
const random = () => randomBytes(32).toString('hex');
const snapshot = (directory: string) => Object.fromEntries(fs.readdirSync(directory).sort().map(name =>
  [name, digest(fs.readFileSync(path.join(directory, name)))]));

describe.skipIf(process.platform === 'win32')('reuse a prepared primary without rotating or rewriting keys', () => {
  let root: string, primary: string, keyring: string;
  beforeAll(() => {
    root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'zenith-reuse-'));
    primary = path.join(root, 'primary');
    keyring = path.join(primary, 'keyring.json');
    const supabase = 'https://abcdefghijklmnopqrst.supabase.co';
    const image = `zenith-unit/app@sha256:${random()}`;
    prepare({ mode: 'production', apiPort: 34100, images: { api: image, worker: image, migration: image }, environment: {
      NEXT_PUBLIC_SITE_URL: 'https://zenith.unit.invalid', SUPABASE_URL: supabase, NEXT_PUBLIC_SUPABASE_URL: supabase,
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: random(), SUPABASE_SERVICE_ROLE_KEY: random(),
      SUPABASE_DB_URL: `postgresql://postgres.abcdefghijklmnopqrst:${random()}@aws-0-unit.pooler.supabase.com:6543/postgres?sslmode=verify-full`,
      ZENITH_PLATFORM_MIGRATION_URL: `postgresql://postgres:${random()}@db.abcdefghijklmnopqrst.supabase.co:5432/postgres?sslmode=verify-full`,
      ZENITH_TEMPORAL_ADDRESS: 'temporal.unit.invalid:7233', ZENITH_TEMPORAL_NAMESPACE: 'zenith-unit',
      ZENITH_TEMPORAL_TLS: 'true', ZENITH_TEMPORAL_API_KEY: random(),
    } }, primary);
  });
  afterAll(() => { if (root) fs.rmSync(root, { recursive: true, force: true }); });

  it('repeated CLI preflight succeeds without rewriting a healthy installation', () => {
    const before = snapshot(primary);
    const a = preflight(primary), b = preflight(primary);
    expect([a.status, b.status]).toEqual([0, 0]);
    expect(JSON.parse(a.stdout)).toMatchObject({ networkValidated: false, productionReady: false });
    expect(digest(a.stdout)).toBe(digest(b.stdout));
    expect(snapshot(primary)).toEqual(before);
  });

  it('rejects stale primary keyring before preflight, join or rotate; never prints or repairs it', () => {
    const healthy = fs.readFileSync(keyring);
    const altered = JSON.parse(healthy.toString());
    altered.environment.ZENITH_SECRET_KEY = random();
    try {
      fs.writeFileSync(keyring, JSON.stringify(altered, null, 2) + '\n');
      const before = snapshot(primary), destination = path.join(root, 'must-not-be-created');
      const cli = preflight(primary);
      expect(cli.status).toBe(1);
      expect(cli.stdout).toBe('');
      expect(cli.stderr.trim()).toBe('installation:join-keyring-drift');
      expect(() => prepareJoin(keyring, destination)).toThrow('join-keyring-drift');
      expect(() => rotateKeys(primary)).toThrow('join-keyring-drift');
      expect(fs.existsSync(destination)).toBe(false);
      expect(snapshot(primary)).toEqual(before);
    } finally { fs.writeFileSync(keyring, healthy); }
  });

  it('refuses a missing keyring, preserving the remaining installation', () => {
    const detached = path.join(root, 'private-backup');
    fs.renameSync(keyring, detached);
    try {
      const before = snapshot(primary), cli = preflight(primary);
      expect(cli.status).toBe(1);
      expect(cli.stdout).toBe('');
      expect(cli.stderr.trim()).toBe('installation:primary-keyring-missing');
      expect(snapshot(primary)).toEqual(before);
    } finally { fs.renameSync(detached, keyring); }
  });

  it('refuses a primary keyring with non-private permissions', () => {
    fs.chmodSync(keyring, 0o644);
    try { expect(() => readPrepared(primary)).toThrow('private-permissions'); }
    finally { fs.chmodSync(keyring, 0o600); }
  });

  it('validates a legitimate joined worker without demanding an extra copy of the primary keyring', () => {
    const worker = path.join(root, 'worker');
    const joined = prepareJoin(keyring, worker);
    expect(fs.existsSync(path.join(worker, 'keyring.json'))).toBe(false);
    const result = preflight(worker);
    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout)).toMatchObject({ workerId: joined.workerId, productionReady: false });
  });
});
