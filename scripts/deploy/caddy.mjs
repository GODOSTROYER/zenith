/**
 * The control plane's site in an existing Caddyfile (docs/platform/INSTALLATION.md).
 *
 *   node scripts/deploy/installation.mjs caddy <snippet|apply|restore|remove> <installation directory>
 *     [--config /etc/caddy/Caddyfile] [--upstream 127.0.0.1:<API port>]
 *     [--container <Caddy container>] [--container-config /etc/caddy/Caddyfile]
 *
 * Only the lines between this installation's markers are ever written. Caddy itself validates the complete candidate and
 * every other route must adapt to the same configuration before the file changes; a refused reload puts the old file back.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { isDeepStrictEqual } from 'node:util';
import { readPrepared } from './installation.mjs';
import { assertPrivate, hash, json, privateLocation, refuse, replaceFile } from './private-files.mjs';

/** @typedef {(command:string, args:string[], input?:string)=>{status:number|null, stdout:string}} Run */
/** @typedef {{listen?:string[], routes?:Array<{match?:Array<{host?:string[]}>}>}} Server */

/** @type {Run} */
const execute = (command, args, input) => {
  // Caddy's own messages can quote the operator's file, so only the exit status and the adapted JSON are used.
  const result = spawnSync(command, args, { encoding: 'utf8', timeout: 60_000, input, maxBuffer: 16 * 1024 * 1024 });
  return { status: result.status, stdout: result.stdout ?? '' };
};

/** @param {string[]} args @param {Run} run */
export function caddyCommand(args, run = execute) {
  const [action, directory, ...rest] = args;
  if (!['snippet', 'apply', 'restore', 'remove'].includes(action) || !directory || rest.length % 2) refuse('usage');
  /** @type {Record<string, string>} */ const options = {};
  for (let i = 0; i < rest.length; i += 2) {
    if (!['--config', '--upstream', '--container', '--container-config'].includes(rest[i])) refuse('usage');
    options[rest[i].slice(2)] = rest[i + 1];
  }
  const dir = privateLocation(directory), config = readPrepared(dir);
  if (config.workerId) refuse('worker-identity');
  if (config.mode !== 'production') refuse('production-only-command');
  const container = options.container, given = options.config ?? '/etc/caddy/Caddyfile', inside = options['container-config'] ?? '/etc/caddy/Caddyfile';
  if (container !== undefined && !/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(container)) refuse('caddy-container');
  if (!path.isAbsolute(given) || !path.isAbsolute(inside)) refuse('caddy-config');
  if (options.upstream !== undefined && !/^[A-Za-z0-9][A-Za-z0-9.-]*:\d{2,5}$/.test(options.upstream)) refuse('caddy-upstream');
  // Loopback inside a container is that container, unless it shares the host's network.
  if (container && !options.upstream && ['snippet', 'apply'].includes(action)
    && run('docker', ['inspect', '--format', '{{.HostConfig.NetworkMode}}', container]).stdout.trim() !== 'host') refuse('caddy-upstream-required');
  const site = new URL(config.environment.NEXT_PUBLIC_SITE_URL), host = site.hostname;
  const begin = `# BEGIN zenith ${config.installationId}`, end = `# END zenith ${config.installationId}`;
  const snippet = `${begin}\n${site.host} {\n\treverse_proxy ${options.upstream ?? `127.0.0.1:${config.apiPort}`}\n}\n${end}\n`;
  if (action === 'snippet') return { schemaVersion: 1, kind: 'caddy-snippet', snippet };

  /** @type {string} */ let file;
  /** @type {string} */ let current;
  try { file = fs.realpathSync(given); current = fs.readFileSync(file, 'utf8'); } catch { return refuse('caddy-config'); }
  const store = path.join(dir, 'proxy'), stateFile = path.join(store, 'state.json');

  /** Runs the operator's own Caddy binary, on the host or in its container. @param {string[]} command @param {string} [input] */
  const inCaddy = (command, input) => container ? run('docker', ['exec', ...(input === undefined ? [] : ['-i']), container, ...command], input) : run(command[0], command.slice(1), input);
  const caddy = (/** @type {string} */ verb, /** @type {string} */ location) => inCaddy(['caddy', verb, '--config', location, '--adapter', 'caddyfile']);
  const parse = (/** @type {{status:number|null, stdout:string}} */ result) => { try { return result.status === 0 ? JSON.parse(result.stdout) : undefined; } catch { return undefined; } };
  /** Validate and adapt content beside the real file, so relative imports resolve the same way. @param {string} content */
  const examine = content => {
    const name = '.zenith-candidate.caddyfile', local = path.join(path.dirname(file), name);
    let location = local, injected = false;
    try {
      fs.writeFileSync(local, content, { mode: fs.statSync(file).mode & 0o777, flag: 'wx' });
      if (container) {
        location = path.posix.join(path.posix.dirname(inside), name);
        // With only the file itself mounted, the container cannot see its neighbours.
        if (inCaddy(['cat', location]).stdout !== content) {
          injected = true;
          if (inCaddy(['sh', '-c', 'cat > "$1"', 'sh', location], content).status !== 0) refuse('caddy-candidate');
        }
      }
      return caddy('validate', location).status === 0 ? parse(caddy('adapt', location)) : undefined;
    } finally {
      fs.rmSync(local, { force: true });
      if (injected) inCaddy(['rm', '-f', location]);
    }
  };
  /** What Caddy is running now, from its admin endpoint. The endpoint refuses browser-style requests, so not `fetch`. */
  const loaded = (/** @type {{admin?:{listen?:string}}} */ adapted) => {
    const listen = adapted.admin?.listen ?? 'localhost:2019';
    if (!/^[A-Za-z0-9.-]*:\d+$/.test(listen)) return undefined;
    const url = `http://${listen.startsWith(':') ? 'localhost' : ''}${listen}/config/`;
    return parse(container ? inCaddy(['wget', '-qO-', url]) : run(process.execPath, ['-e', `const q=require('http').get(${JSON.stringify(url)},{timeout:5000},r=>{if(r.statusCode!==200)process.exit(1);r.pipe(process.stdout)});q.on('timeout',()=>process.exit(1));q.on('error',()=>process.exit(1))`]));
  };

  if (container && inCaddy(['cat', inside]).stdout !== current) refuse('caddy-config-mismatch');
  const existing = examine(current);
  if (!existing) return refuse('caddy-existing-config-invalid');
  // Reloading would also activate somebody else's unfinished edit.
  const active = loaded(existing);
  if (active === undefined) refuse('caddy-running-config-unreadable');
  if (!isDeepStrictEqual(active, existing)) refuse('caddy-config-not-loaded');

  const starts = current.split(`${begin}\n`).length - 1, ends = current.split(`${end}\n`).length - 1, from = current.indexOf(`${begin}\n`), to = current.indexOf(`${end}\n`);
  if (starts !== ends || starts > 1 || starts === 1 && to < from) refuse('caddy-block-damaged');
  const without = starts ? current.slice(0, from).replace(/\n\n$/, '\n') + current.slice(to + end.length + 1) : current;

  let next = without;
  if (action === 'apply') next = starts ? current.slice(0, from) + snippet + current.slice(to + end.length + 1) : `${current}${!current || current.endsWith('\n') ? '' : '\n'}\n${snippet}`;
  if (action === 'restore') {
    if (!fs.existsSync(stateFile)) refuse('caddy-no-backup');
    assertPrivate(stateFile);
    const state = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    if (state.config !== file || state.writtenSha256 !== hash(current)) refuse('caddy-config-changed');
    const backup = path.join(store, path.basename(state.backup)); assertPrivate(backup);
    next = fs.readFileSync(backup, 'utf8');
    if (hash(next) !== state.originalSha256) refuse('caddy-backup');
  }
  if (next === current) return { schemaVersion: 1, kind: 'caddy-site', result: 'unchanged', host, config: file };

  const own = starts ? examine(without) : existing, candidate = examine(next);
  if (!own || !candidate) return refuse('caddy-candidate-invalid');
  if (action === 'apply' && others(own, []).some(entry => entry.hosts.includes(host))) refuse('caddy-host-already-served');
  // A restore goes back to a file this command read earlier; both others keep every route that is not this site.
  const otherSitesUnchanged = isDeepStrictEqual(others(own, [host]), others(candidate, [host]));
  if (!otherSitesUnchanged) refuse('caddy-other-sites-would-change');

  fs.mkdirSync(store, { mode: 0o700, recursive: true });
  const backup = path.join(store, `${new Date().toISOString().replace(/[:.]/g, '-')}.Caddyfile`);
  fs.writeFileSync(backup, current, { mode: 0o600, flag: 'wx' });
  if (fs.readFileSync(file, 'utf8') !== current) refuse('caddy-config-changed');
  // Writing in place keeps the owner, mode and inode; a container mounting this one file sees only that inode.
  fs.writeFileSync(file, next);
  if (caddy('reload', container ? inside : file).status !== 0) {
    fs.writeFileSync(file, current);
    refuse(caddy('reload', container ? inside : file).status === 0 ? 'caddy-reload-restored' : 'caddy-reload-failed-file-restored');
  }
  if (action === 'apply') replaceFile(stateFile, json({ schemaVersion: 1, config: file, backup, originalSha256: hash(current), writtenSha256: hash(next) }));
  else fs.rmSync(stateFile, { force: true });
  const running = loaded(candidate);
  return { schemaVersion: 1, kind: 'caddy-site', result: { apply: 'applied', restore: 'restored', remove: 'removed' }[action], host, config: file, backup, otherSitesUnchanged,
    runningConfiguration: running === undefined ? 'unknown' : isDeepStrictEqual(running, candidate) ? 'matches' : 'differs' };
}

/** Every route that does not belong to exactly the ignored hosts, by listener. Caddy numbers servers by position, so names are not compared.
 * @param {{apps?:{http?:{servers?:Record<string, Server>}}}} adapted @param {string[]} ignored */
function others(adapted, ignored) {
  return Object.values(adapted.apps?.http?.servers ?? {}).flatMap(server => (server.routes ?? []).map(route => ({ listen: [...server.listen ?? []].sort().join(), hosts: route.match?.flatMap(match => match.host ?? []) ?? [], route })))
    .filter(entry => !(entry.hosts.length && entry.hosts.every(name => ignored.includes(name))));
}
