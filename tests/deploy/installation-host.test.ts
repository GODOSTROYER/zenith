import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { prepare } from '../../scripts/deploy/installation.mjs';
import { hostCheck } from '../../scripts/deploy/host-check.mjs';
import { caddyCommand } from '../../scripts/deploy/caddy.mjs';

const secret = () => randomBytes(32).toString('hex'), ref = 'abcdefghijklmnopqrst';
const image = (name: string) => `zenith-unit/${name}@sha256:${secret()}`;
let temp: string;
beforeEach(() => { temp = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'zenith-host-')); });
afterEach(() => fs.rmSync(temp, { recursive: true, force: true }));

describe('host check', () => {
  const GiB = 1024 ** 3;
  const LISTEN = (address: string, port: number) => `   0: ${address}:${port.toString(16).toUpperCase().padStart(4, '0')} 00000000:0000 0A 00000000:00000000 00:00000000 00000000 0 0 1 1 0 100 0 0 10 0\n`;
  type Facts = NonNullable<Parameters<typeof hostCheck>[1]>;
  const answers: Record<string, string> = {
    'docker version': '29.1.0', 'docker compose': '5.0.0', 'docker info': JSON.stringify({ root: '/var/lib/docker', security: ['name=seccomp'] }),
    'docker ps': '', 'systemctl is-enabled': 'enabled', 'systemctl is-active': 'active', 'timedatectl show': 'yes', 'caddy version': 'v2.10.2 h1:x',
  };
  const facts = (change: Facts = {}, over: Record<string, string | null> = {}): Facts & { calls: string[] } => {
    const calls: string[] = [];
    return { calls, arch: 'x64', platform: 'linux', nodeVersion: 'v22.23.3', cpus: 4, memory: 8 * GiB,
      free: () => 100 * GiB, read: name => name === '/proc/net/tcp' ? `header\n${LISTEN('0100007F', 5432)}${LISTEN('00000000', 443)}` : name === '/etc/caddy/Caddyfile' ? 'a.example {\n}\n' : undefined,
      run: (command, args) => { const key = `${command} ${args[0]}`; calls.push([command, ...args].join(' ')); const value = key in over ? over[key] : answers[key]; return value === null || value === undefined ? { status: 1, stdout: '' } : { status: 0, stdout: `${value}\n` }; }, ...change };
  };
  it('reports a suitable host with its listeners and Caddy, using only commands that read', () => {
    const f = facts(), report = hostCheck([], f);
    expect(report.result).toBe('suitable');
    expect(report.listeners).toEqual([{ address: '0.0.0.0', port: 443 }, { address: '127.0.0.1', port: 5432 }]);
    expect(report.caddy).toMatchObject({ service: 'active', configFile: '/etc/caddy/Caddyfile', containers: [] });
    for (const call of f.calls) expect(call).toMatch(/^(docker (version|info|compose version|ps|inspect)|systemctl is-(enabled|active)|timedatectl show|caddy version)\b/);
  });
  it('fails what cannot work, warns on what is tight, and never reports an unread fact as good', () => {
    const status = (f: Facts, id: string) => { const report = hostCheck([], f); return [report.checks[id].status, report.result]; };
    expect(status(facts({ arch: 'ia32' }), 'architecture')).toEqual(['fail', 'unsuitable']);
    expect(status(facts({ cpus: 2 }), 'cpu')).toEqual(['warn', 'attention']);
    expect(status(facts({ memory: 4 * GiB }), 'memory')).toEqual(['fail', 'unsuitable']);
    expect(status(facts({ free: () => 5 * GiB }), 'disk')).toEqual(['fail', 'unsuitable']);
    expect(status(facts({}, { 'docker compose': '2.29.7' }), 'compose')).toEqual(['fail', 'unsuitable']);
    expect(status(facts({}, { 'systemctl is-enabled': 'disabled' }), 'docker-on-boot')).toEqual(['fail', 'unsuitable']);
    expect(status(facts({}, { 'docker version': null }), 'docker')).toEqual(['fail', 'unsuitable']);
    expect(status(facts({}, { 'timedatectl show': 'no' }), 'time-sync')).toEqual(['fail', 'unsuitable']);
    expect(status(facts({}, { 'timedatectl show': null }), 'time-sync')).toEqual(['unknown', 'attention']);
    expect(status(facts({ free: () => undefined }), 'disk')).toEqual(['unknown', 'attention']);
    expect(status(facts({ read: () => undefined }), 'api-port')).toEqual(['unknown', 'attention']);
    expect(status(facts({ read: name => name === '/proc/net/tcp' ? `h\n${LISTEN('00000000', 36400)}` : undefined }), 'api-port')).toEqual(['fail', 'unsuitable']);
  });
  it('refuses unknown options', () => { expect(() => hostCheck(['--fix'], facts())).toThrow('installation:usage'); });
});

describe('Caddy site', () => {
  type Run = NonNullable<Parameters<typeof caddyCommand>[1]>;
  const OTHER = 'shop.example {\n\treverse_proxy 127.0.0.1:9000\n}\n';
  let dir: string, config: string, loaded: string, calls: string[][], failReload: boolean;
  /** Understands `host {` blocks: enough to prove the decisions; the real Caddy is exercised in the Docker proof. */
  const adapt = (text: string) => {
    if ((text.match(/{/g) ?? []).length !== (text.match(/}/g) ?? []).length) return undefined;
    const routes = [...text.matchAll(/^([a-z][^\s{]*) {\n([\s\S]*?)^}/gm)].map(([, host, body]) => ({ match: [{ host: [host] }], handle: [{ body }] }));
    return JSON.stringify({ apps: { http: { servers: { srv0: { listen: [':443'], routes } } } } });
  };
  const run: Run = (command, args) => {
    calls.push([command, ...args]);
    if (command === process.execPath) return { status: 0, stdout: loaded };
    const at = args.indexOf('--config'), text = at < 0 ? '' : fs.readFileSync(args[at + 1], 'utf8'), json = adapt(text);
    if (args[0] === 'reload') { if (failReload && text.includes('BEGIN zenith')) return { status: 1, stdout: '' }; loaded = json ?? loaded; }
    return json ? { status: 0, stdout: json } : { status: 1, stdout: '' };
  };
  const command = (name: string, ...options: string[]) => caddyCommand([name, dir, '--config', config, ...options], run);
  const text = () => fs.readFileSync(config, 'utf8');
  beforeEach(() => {
    dir = path.join(temp, 'installation'); config = path.join(temp, 'Caddyfile'); calls = []; failReload = false;
    fs.writeFileSync(config, OTHER, { mode: 0o644 }); loaded = adapt(OTHER)!;
    prepare({ mode: 'production', apiPort: 36400, images: { api: image('api'), worker: image('worker'), migration: image('migration') }, environment: {
      NEXT_PUBLIC_SITE_URL: 'https://zenith.example', SUPABASE_URL: `https://${ref}.supabase.co`, NEXT_PUBLIC_SUPABASE_URL: `https://${ref}.supabase.co`,
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: secret(), SUPABASE_SERVICE_ROLE_KEY: secret(),
      SUPABASE_DB_URL: `postgresql://postgres.${ref}:${secret()}@aws-0-unit.pooler.supabase.com:6543/postgres?sslmode=verify-full`,
      ZENITH_PLATFORM_MIGRATION_URL: `postgresql://postgres:${secret()}@db.${ref}.supabase.co:5432/postgres?sslmode=verify-full`,
      ZENITH_TEMPORAL_ADDRESS: 'temporal.unit.invalid:7233', ZENITH_TEMPORAL_NAMESPACE: 'zenith-unit', ZENITH_TEMPORAL_TLS: 'true', ZENITH_TEMPORAL_API_KEY: secret() } }, dir);
  });
  it('prints the site without touching anything', () => {
    const result = command('snippet');
    expect(result.snippet).toContain('zenith.example {\n\treverse_proxy 127.0.0.1:36400\n}'); expect(calls).toEqual([]); expect(text()).toBe(OTHER);
  });
  it('appends one marked block, keeps the other site byte for byte, and is idempotent', () => {
    const inode = fs.statSync(config).ino;
    expect(command('apply')).toMatchObject({ result: 'applied', otherSitesUnchanged: true });
    expect(text().startsWith(OTHER)).toBe(true); expect(loaded).toContain('zenith.example'); expect(loaded).toContain('shop.example');
    expect(fs.statSync(config).ino).toBe(inode); expect(fs.statSync(config).mode & 0o777).toBe(0o644);
    const once = text(); expect(command('apply')).toMatchObject({ result: 'unchanged' }); expect(text()).toBe(once);
    expect(fs.readdirSync(temp).filter(name => name.includes('candidate'))).toEqual([]);
  });
  it('restores the exact earlier file, or removes only its own block after a later edit', () => {
    command('apply'); expect(command('restore')).toMatchObject({ result: 'restored' }); expect(text()).toBe(OTHER); expect(loaded).not.toContain('zenith.example');
    command('apply'); fs.appendFileSync(config, 'later.example {\n}\n'); loaded = adapt(text())!;
    expect(() => command('restore')).toThrow('installation:caddy-config-changed');
    expect(command('remove')).toMatchObject({ result: 'removed' }); expect(text()).toBe(`${OTHER}later.example {\n}\n`);
  });
  it('puts the earlier file back when Caddy does not accept the reload', () => {
    failReload = true; expect(() => command('apply')).toThrow('installation:caddy-reload-restored'); expect(text()).toBe(OTHER); expect(loaded).not.toContain('zenith.example');
  });
  it('refuses when the running configuration cannot be read, and asks the configured admin address', () => {
    const blind: Run = (name, args) => name === process.execPath ? { status: 1, stdout: '' } : run(name, args);
    expect(() => caddyCommand(['apply', dir, '--config', config], blind)).toThrow('installation:caddy-running-config-unreadable'); expect(text()).toBe(OTHER);
    const custom: Run = (name, args) => { const r = run(name, args); return args[0] === 'adapt' ? { ...r, stdout: JSON.stringify({ admin: { listen: '127.0.0.1:2999' }, ...JSON.parse(r.stdout) }) } : r; };
    expect(() => caddyCommand(['apply', dir, '--config', config], custom)).toThrow('installation:caddy-config-not-loaded');
    expect(calls.filter(call => call[0] === process.execPath).at(-1)!.join(' ')).toContain('http://127.0.0.1:2999/config/');
  });
  it('refuses an invalid file, unloaded edits, a site that already exists and an unusable container upstream', () => {
    fs.writeFileSync(config, `${OTHER}broken {\n`); expect(() => command('apply')).toThrow('installation:caddy-existing-config-invalid');
    fs.writeFileSync(config, `${OTHER}draft.example {\n}\n`); expect(() => command('apply')).toThrow('installation:caddy-config-not-loaded');
    fs.writeFileSync(config, `${OTHER}zenith.example {\n}\n`); loaded = adapt(text())!; expect(() => command('apply')).toThrow('installation:caddy-host-already-served');
    expect(() => command('apply', '--upstream', 'evil { }')).toThrow('installation:caddy-upstream');
    expect(() => caddyCommand(['apply', dir, '--config', config, '--container', 'proxy'], () => ({ status: 0, stdout: 'bridge' }))).toThrow('installation:caddy-upstream-required');
    expect(text()).toBe(`${OTHER}zenith.example {\n}\n`);
  });
});
