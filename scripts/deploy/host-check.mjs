/**
 * Read-only report on whether this Linux host can run a production installation (docs/platform/INSTALLATION.md).
 * It starts, writes and installs nothing. A fact that cannot be read is `unknown`, never `ok`.
 *
 *   node scripts/deploy/installation.mjs host-check [--api-port 36400] [--caddy-config /etc/caddy/Caddyfile]
 */
import fs from 'node:fs';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { hash, refuse } from './private-files.mjs';

/** @typedef {'ok'|'warn'|'fail'|'unknown'} Status */
/** @typedef {{run?:(command:string, args:string[])=>{status:number|null, stdout:string}, read?:(file:string)=>string|undefined, free?:(directory:string)=>number|undefined,
 *   arch?:string, platform?:string, nodeVersion?:string, cpus?:number, memory?:number}} Facts */

const GiB = 1024 ** 3;
const defaults = {
  run: (/** @type {string} */ command, /** @type {string[]} */ args) => { const r = spawnSync(command, args, { encoding: 'utf8', timeout: 15_000 }); return { status: r.status, stdout: r.stdout ?? '' }; },
  read: (/** @type {string} */ file) => { try { return fs.readFileSync(file, 'utf8'); } catch { return undefined; } },
  free: (/** @type {string} */ directory) => { try { const s = fs.statfsSync(directory); return s.bavail * s.bsize; } catch { return undefined; } },
  arch: process.arch, platform: process.platform, nodeVersion: process.version, cpus: os.cpus().length, memory: os.totalmem(),
};

/** @param {string} version @param {number[]} minimum */
function atLeast(version, minimum) {
  const parts = (/\d+(?:\.\d+)*/.exec(version)?.[0] ?? '').split('.').map(Number);
  for (let i = 0; i < minimum.length; i++) if ((parts[i] ?? 0) !== minimum[i]) return (parts[i] ?? 0) > minimum[i];
  return true;
}
/** The kernel prints each 32-bit word of an address in host byte order. @param {string} hex */
function address(hex) {
  const bytes = (hex.match(/.{8}/g) ?? []).flatMap(word => (word.match(/../g) ?? []).reverse()).map(byte => parseInt(byte, 16));
  if (bytes.length === 4) return bytes.join('.');
  if (bytes.every(byte => byte === 0)) return '::';
  if (bytes.slice(0, 15).every(byte => byte === 0) && bytes[15] === 1) return '::1';
  if (bytes.slice(0, 10).every(byte => byte === 0) && bytes[10] === 255 && bytes[11] === 255) return bytes.slice(12).join('.');
  return Array.from({ length: 8 }, (_, i) => (bytes[2 * i] << 8 | bytes[2 * i + 1]).toString(16)).join(':');
}
/** @param {string} table */
const listening = table => table.split('\n').slice(1).map(line => line.trim().split(/\s+/)).filter(fields => fields[3] === '0A')
  .map(fields => { const [host, port] = fields[1].split(':'); return { address: address(host), port: parseInt(port, 16) }; });

/** @param {string[]} args @param {Facts} facts */
export function hostCheck(args, facts = {}) {
  const { run, read, free, arch, platform, nodeVersion, cpus, memory } = { ...defaults, ...facts };
  let apiPort = 36400, caddyConfig = '/etc/caddy/Caddyfile';
  for (let i = 0; i < args.length; i += 2) {
    const value = args[i + 1];
    if (args[i] === '--api-port' && /^\d{4,5}$/.test(value ?? '')) apiPort = Number(value);
    else if (args[i] === '--caddy-config' && value?.startsWith('/')) caddyConfig = value;
    else refuse('usage');
  }
  const ask = (/** @type {string} */ command, /** @type {string[]} */ ...rest) => { const r = run(command, rest.flat()); return r.status === 0 ? r.stdout.trim() : undefined; };
  /** @type {Record<string, {status:Status, found:string|number|null, needs:string}>} */ const checks = {};
  const add = (/** @type {string} */ id, /** @type {Status} */ status, /** @type {string|number|undefined} */ found, /** @type {string} */ needs) => { checks[id] = { status, found: found ?? null, needs }; };
  const graded = (/** @type {number|undefined} */ value, /** @type {number} */ good, /** @type {number} */ least) => value === undefined ? 'unknown' : value >= good ? 'ok' : value >= least ? 'warn' : 'fail';
  const size = (/** @type {number|undefined} */ bytes) => bytes === undefined ? undefined : `${(bytes / GiB).toFixed(1)} GiB`;

  add('architecture', platform === 'linux' && ['x64', 'arm64'].includes(arch) ? 'ok' : 'fail', `${platform}/${arch}`, 'Linux on amd64 or arm64, with images built for that architecture');
  add('node', atLeast(nodeVersion, [22, 22, 2]) && !atLeast(nodeVersion, [23]) ? 'ok' : 'warn', nodeVersion, 'Node.js 22.22.2 or later 22.x to run this installer');
  add('cpu', graded(cpus, 4, 2), cpus, '4 CPUs: the API and the worker may each use 2');
  // A host sold as 8 GB shows a little less to the operating system.
  add('memory', graded(memory, 7.4 * GiB, 5.7 * GiB), size(memory), '8 GB: the API is limited to 2 GiB and the worker to 3 GiB; more when Temporal runs here too');

  const engine = ask('docker', ['version', '--format', '{{.Server.Version}}']), compose = ask('docker', ['compose', 'version', '--short']);
  add('docker', !engine ? 'fail' : atLeast(engine, [24]) ? 'ok' : 'warn', engine, 'a reachable Docker Engine, 24 or later');
  add('compose', !compose ? 'fail' : atLeast(compose, [2, 30]) ? 'ok' : 'fail', compose, 'Docker Compose 2.30 or later');
  /** @type {{root?:string, security?:string[]}} */ let info = {};
  try { info = JSON.parse(ask('docker', ['info', '--format', '{"root":{{json .DockerRootDir}},"security":{{json .SecurityOptions}}}']) ?? '{}'); } catch { /* unknown below */ }
  add('docker-rootful', !info.security ? 'unknown' : info.security.some(item => /rootless|userns/.test(item)) ? 'fail' : 'ok', info.security?.join(' '), 'a rootful engine without user-namespace remapping: container user IDs own the private file copies');
  const boot = run('systemctl', ['is-enabled', 'docker']).stdout.trim();
  add('docker-on-boot', ['enabled', 'enabled-runtime'].includes(boot) ? 'ok' : boot ? 'fail' : 'unknown', boot || undefined, 'docker enabled at boot (systemctl enable docker), or nothing restarts after a reboot');
  const space = info.root ? free(info.root) : undefined;
  add('disk', graded(space, 20 * GiB, 12 * GiB), size(space), '20 GiB free where Docker stores images: an upgrade holds two releases at once');
  const synced = ask('timedatectl', ['show', '--property=NTPSynchronized', '--value']);
  add('time-sync', synced === 'yes' ? 'ok' : synced === 'no' ? 'fail' : 'unknown', synced, 'a synchronised clock: sign-in tokens, certificates and signatures depend on it');

  const tables = [read('/proc/net/tcp'), read('/proc/net/tcp6')].filter(table => table !== undefined);
  const seen = new Set(), listeners = tables.flatMap(listening).filter(item => { const key = `${item.address} ${item.port}`; return !seen.has(key) && seen.add(key); })
    .sort((a, b) => a.port - b.port || a.address.localeCompare(b.address));
  const taken = listeners.some(item => item.port === apiPort);
  add('api-port', !tables.length ? 'unknown' : taken ? 'fail' : 'ok', apiPort, 'a free loopback port for the API; expected to be taken once the installation runs');

  const containers = (ask('docker', ['ps', '--format', '{{.Names}}\t{{.Image}}']) ?? '').split('\n').filter(line => /\t(?:.*\/)?caddy(?:[:@]|$)/.test(line)).map(line => line.split('\t')[0]);
  const file = read(caddyConfig), binary = ask('caddy', ['version'])?.split(' ')[0], service = run('systemctl', ['is-active', 'caddy']).stdout.trim() || 'unknown';
  const caddy = { version: binary ?? null, service, configFile: file === undefined ? null : caddyConfig, configSha256: file === undefined ? null : hash(file),
    zenithBlock: file === undefined ? null : /^# BEGIN zenith /m.test(file), containers: containers.map(name => ({ name,
      network: ask('docker', ['inspect', '--format', '{{.HostConfig.NetworkMode}}', name]) ?? null,
      configMounts: (ask('docker', ['inspect', '--format', '{{range .Mounts}}{{.Source}}:{{.Destination}}{{"\\n"}}{{end}}', name]) ?? '').split('\n').filter(mount => mount.includes(':/etc/caddy')) })) };
  add('caddy', binary || containers.length ? 'ok' : 'warn', binary ?? containers[0], 'an HTTPS proxy in front of the loopback API; this installer can add its site to an existing Caddy');

  const states = Object.values(checks).map(check => check.status);
  return { schemaVersion: 1, kind: 'host-check', changedAnything: false, result: states.includes('fail') ? 'unsuitable' : states.every(state => state === 'ok') ? 'suitable' : 'attention', checks, listeners, caddy };
}
