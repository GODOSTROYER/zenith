/**
 * Start, upgrade, roll back and check one prepared production installation (docs/platform/INSTALLATION.md).
 *
 * An upgrade is built as a complete candidate directory and checked there; the running services and the installation's
 * own files are untouched until every check passed. The previous release is then snapshotted, and any failure restores it.
 * The database is never reverted: only expand-only platform migrations keep the previous release usable, so a migration
 * the migrator classifies as `contract` is refused unless the operator names it, and rules out a return.
 *
 * Reports and errors carry fixed identifiers, release numbers and image digests, never engine output.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { composeArgs, composeEnvironment, generated, latestSupabaseMigration, preparedGithubApp, probeReadiness, readPrepared, readRelease, sourceBinding, stageLinuxBinds, validateInput, writeInstallation } from './installation.mjs';
import { DATABASE_CA_PATH, TEMPORAL_TLS_PATHS, assertTemporalCredentials, loadCredentials, readInputCredentials, validateGithubApp } from './credentials.mjs';
import { assertPrivate, json, privateLocation, refuse, replaceFile, root, writeJson } from './private-files.mjs';

/** @typedef {import('./installation.mjs').PreparedInstallation} PreparedInstallation */
/** @typedef {{status:number|null, stdout:string}} EngineResult */
/** @typedef {(args:string[], timeout?:number)=>EngineResult} Engine */
/** @typedef {{run?:Engine, fetcher?:typeof fetch, wait?:(ms:number)=>Promise<unknown>, healthAttempts?:number}} Dependencies */
/** @typedef {{images:PreparedInstallation['images'], databaseBackupReference:string, supabaseMigrationsApplied?:string, acceptIrreversibleMigrations?:number[],
 *   environment?:Record<string,string|null>, githubApp?:import('./credentials.mjs').GithubAppInput|null, temporalNetwork?:string|null, databaseCaFile?:string|null, temporalClientDirectory?:string|null}} UpgradeInput */

/** @type {Engine} */
const docker = (args, timeout = 120_000) => {
  const result = spawnSync('docker', args, { cwd: root, env: composeEnvironment(), encoding: 'utf8', timeout, maxBuffer: 16 * 1024 * 1024 });
  return { status: result.status, stdout: result.stdout ?? '' }; // stderr can hold expanded settings.
};
const resolved = (/** @type {Dependencies} */ deps) => ({ run: deps.run ?? docker, fetcher: deps.fetcher ?? fetch,
  wait: deps.wait ?? ((/** @type {number} */ ms) => new Promise(resolve => setTimeout(resolve, ms))), healthAttempts: deps.healthAttempts ?? 60 });
/** @typedef {ReturnType<typeof resolved>} Tools */

const MINUTE = 60_000;
/** The worker drains running activities for up to 11 minutes before Compose replaces it. */
const REPLACE_TIMEOUT = 13 * MINUTE;
const SERVICES = Object.freeze(/** @type {const} */ (['execution-worker', 'api']));
const JOURNAL = 'operation.json', PREVIOUS = 'previous', SNAPSHOT = 'previous.next', CANDIDATE = 'candidate';
const reason = (/** @type {unknown} */ error) => error instanceof Error && /^installation:[A-Za-z0-9._-]+$/.test(error.message) ? error.message.slice('installation:'.length) : 'unexpected';

export class OperationError extends Error {
  /** @param {string} id @param {Record<string, unknown>} report */
  constructor(id, report) { super(`installation:${id}`); this.report = { schemaVersion: 1, ...report }; }
}

// ---------------------------------------------------------------- engine checks

/** @param {PreparedInstallation} config @param {string} dir @param {string[]} args */
const compose = (config, dir, ...args) => [...composeArgs(config, dir), ...args];

/** Every image present by digest and built for this host; the API image holds this installation's public sign-in values.
 * @param {PreparedInstallation} config @param {Tools} tools */
function checkImages(config, { run }) {
  const host = run(['version', '--format', '{{.Server.Arch}}']);
  if (host.status !== 0) refuse('docker-unavailable');
  for (const reference of Object.values(config.images)) {
    const inspect = () => run(['image', 'inspect', '--format', '{{.Architecture}}', reference]);
    let found = inspect();
    if (found.status !== 0) { run(['pull', '--quiet', reference], 20 * MINUTE); found = inspect(); }
    if (found.status !== 0) refuse('image-unavailable');
    if (found.stdout.trim() !== host.stdout.trim()) refuse('image-architecture');
  }
  // Next.js embeds these at build time; runtime settings cannot correct a mismatch. The values are public.
  const { NEXT_PUBLIC_SUPABASE_URL: url, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: key, NEXT_PUBLIC_SITE_URL: site } = config.environment;
  if (run(['run', '--rm', '--network', 'none', '--read-only', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges:true', '--label', `io.zenith.installation=${config.installationId}`,
    '--entrypoint', '/bin/sh', config.images.api, '-ec', 'for value in "$@"; do grep -rqF -- "$value" /app/.next; done', 'sh', url, key, site]).status !== 0) refuse('image-public-configuration');
}

/** Classify pending platform migrations with this configuration's migration image. Never writes.
 * @param {PreparedInstallation} config @param {string} dir @param {number[]} accepted @param {Engine} run */
export function migrationPreflight(config, dir, accepted, run) {
  const list = (/** @type {number[]} */ versions) => `ZENITH_ALLOW_CONTRACT_MIGRATIONS=${versions.join(',')}`;
  const attempt = (/** @type {string[]} */ options) => run(compose(config, dir, 'run', '--rm', '--no-deps', '-T', ...options, 'platform-migrate', '--dry-run'), 5 * MINUTE);
  const versions = (/** @type {string} */ text) => text === 'none' ? [] : text.split(', ').map(item => Number(item.split(':')[0]));
  let result = attempt([]);
  const ledger = /^Ledger: (present|absent); applied: (.*); pending: (.*)$/m.exec(result.stdout);
  if (!ledger) return refuse('platform-database-unavailable');
  const named = /^Contract migrations needing operator confirmation.*ZENITH_ALLOW_CONTRACT_MIGRATIONS=([\d,]+)$/m.exec(result.stdout);
  const irreversible = named ? named[1].split(',').map(Number) : [];
  if (irreversible.length) {
    if ([...accepted].sort((a, b) => a - b).join() !== [...irreversible].sort((a, b) => a - b).join())
      throw new OperationError('irreversible-migration', { result: 'refused', irreversibleMigrations: irreversible });
    result = attempt(['-e', list(irreversible)]);
  }
  if (result.status !== 0) refuse('platform-migration-preflight');
  const applied = versions(ledger[2]);
  return { applied: applied.length ? Math.max(...applied) : 0, pending: versions(ledger[3]), irreversible, ahead: /^Ahead of this build/m.test(result.stdout), allow: irreversible.length ? ['-e', list(irreversible)] : [] };
}

/** @param {PreparedInstallation} config @param {string} dir @param {Tools} tools */
function provisionTemporal(config, dir, { run }) {
  if (config.mode !== 'production') return;
  const { status } = run(compose(config, dir, 'run', '--rm', '--no-deps', '-T', 'temporal-provision'), 3 * MINUTE);
  if (status !== 0) refuse(status === 12 ? 'temporal-search-attribute' : 'temporal-namespace');
}

/** @param {PreparedInstallation} config @param {string} dir @param {string} service @param {Tools} tools */
function container(config, dir, service, { run }) {
  const id = run(compose(config, dir, 'ps', '--all', '--quiet', service)).stdout.trim().split('\n')[0];
  if (!id) return undefined;
  const result = run(['inspect', id]);
  if (result.status !== 0) return undefined;
  const [state] = JSON.parse(result.stdout);
  return { imageId: /** @type {string} */ (state.Image), status: state.State?.Status, health: state.State?.Health?.Status, restarts: state.RestartCount ?? 0 };
}

/** @param {PreparedInstallation} config @param {string} dir @param {typeof SERVICES[number]} service @param {Tools} tools @param {boolean} force */
async function replaceService(config, dir, service, tools, force) {
  // Credential and key files keep their path, which Compose does not treat as a change.
  if (tools.run(compose(config, dir, 'up', '--detach', '--no-deps', ...(force ? ['--force-recreate'] : []), service), REPLACE_TIMEOUT).status !== 0) refuse(`${service}-start`);
  for (let attempt = 0; attempt < tools.healthAttempts; attempt++) {
    const state = container(config, dir, service, tools);
    if (state?.health === 'healthy') return;
    if (state && (state.health === 'unhealthy' || state.restarts >= 3)) break;
    await tools.wait(5_000);
  }
  refuse(`${service}-unhealthy`);
}

/** The image each service actually runs, resolved from its container rather than from configuration.
 * @param {PreparedInstallation} config @param {string} dir @param {Tools} tools */
export function runningImages(config, dir, tools) {
  return Object.fromEntries(SERVICES.map(service => {
    const configured = service === 'api' ? config.images.api : config.images.worker, state = container(config, dir, service, tools);
    if (!state) return [service, { configured, running: 'unknown', imageId: null, health: 'unknown', matches: false }];
    const inspected = tools.run(['image', 'inspect', '--format', '{{json .RepoDigests}}', state.imageId]);
    /** @type {string[]} */ let digests = [];
    try { digests = JSON.parse(inspected.stdout) ?? []; } catch { /* reported as unknown */ }
    const digest = configured.split('@')[1], running = digests.find(item => item === configured) ?? digests.find(item => item.endsWith(`@${digest}`)) ?? digests[0] ?? 'unknown';
    return [service, { configured, running, imageId: state.imageId, health: state.health ?? 'unknown', matches: running.endsWith(`@${digest}`) }];
  }));
}

/** Checks on this host, without the public origin. @param {PreparedInstallation} config @param {string} dir @param {Tools} tools */
async function localReadiness(config, dir, tools) {
  /** @type {Record<string, 'passed'|'failed'>} */ const checks = {};
  const verdict = (/** @type {boolean} */ ok) => ok ? 'passed' : 'failed';
  try {
    const response = await tools.fetcher(`http://127.0.0.1:${config.apiPort}/api/readyz`, { redirect: 'error', signal: AbortSignal.timeout(10_000) });
    checks['api-readyz'] = verdict(response.ok && (await response.json()).status === 'ready');
  } catch { checks['api-readyz'] = 'failed'; }
  const probe = "fetch('http://127.0.0.1:9464/readyz',{signal:AbortSignal.timeout(8000)}).then(async r=>process.stdout.write(await r.text()))";
  /** @type {Record<string, string>} */ let workerChecks = {};
  try {
    const worker = JSON.parse(tools.run(compose(config, dir, 'exec', '-T', 'execution-worker', 'node', '-e', probe)).stdout);
    checks['worker-readyz'] = verdict(worker.ready === true); workerChecks = worker.checks ?? {};
  } catch { checks['worker-readyz'] = 'failed'; }
  const schema = tools.run(compose(config, dir, 'run', '--rm', '--no-deps', '-T', 'platform-migrate', '--status'), 5 * MINUTE);
  const applied = /applied: (.*); pending/.exec(schema.stdout)?.[1].match(/\d+(?=:)/g)?.map(Number) ?? [];
  checks['platform-schema'] = verdict(schema.status === 0 && applied.length > 0);
  const images = runningImages(config, dir, tools);
  checks['running-images'] = verdict(Object.values(images).every(item => item.matches));
  return { checks, workerChecks, images, schemaVersionApplied: applied.length ? Math.max(...applied) : null };
}

/** @param {string} directory @param {Dependencies} deps */
export async function installationReadiness(directory, deps = {}) {
  const tools = resolved(deps), dir = privateLocation(directory), config = readPrepared(dir);
  if (config.workerId) refuse('worker-identity');
  const local = await localReadiness(config, dir, tools), http = await probeReadiness(config, tools.fetcher);
  return { schemaVersion: 1, kind: 'installation-readiness', installationId: config.installationId, release: readRelease(dir)?.sequence ?? null,
    local: local.checks, workerChecks: local.workerChecks, images: local.images, schemaVersionApplied: local.schemaVersionApplied, http,
    ready: http.ready && Object.values(local.checks).every(value => value === 'passed'), authenticatedAcceptance: false, productionReady: false };
}

// ---------------------------------------------------------------- journal and snapshots

/** @param {string} dir */
function assertIdle(dir) {
  const file = path.join(dir, JOURNAL);
  if (!fs.existsSync(file)) return;
  const { pid } = JSON.parse(fs.readFileSync(file, 'utf8'));
  let alive = false;
  try { process.kill(pid, 0); alive = true; } catch (error) { alive = /** @type {NodeJS.ErrnoException} */ (error).code === 'EPERM'; }
  refuse(alive ? 'operation-running' : 'operation-interrupted');
}
/** @param {string} dir @param {string} kind @param {number} release */
function openJournal(dir, kind, release) {
  assertIdle(dir);
  writeJson(path.join(dir, JOURNAL), { schemaVersion: 1, kind, release, phase: 'checking', pid: process.pid, startedAt: new Date().toISOString() });
}
/** @param {string} dir @param {string} phase */
function journalPhase(dir, phase) {
  const file = path.join(dir, JOURNAL);
  replaceFile(file, json({ ...JSON.parse(fs.readFileSync(file, 'utf8')), phase }));
}
/** @param {string} dir @param {Record<string, unknown>} receipt */
function record(dir, receipt) {
  const receipts = path.join(dir, 'receipts'); fs.mkdirSync(receipts, { mode: 0o700, recursive: true });
  const name = `${new Date().toISOString().replace(/[:.]/g, '-')}-${receipt.kind}.json`;
  writeJson(path.join(receipts, name), { schemaVersion: 1, recordedAt: new Date().toISOString(), ...receipt });
}

/** Staged credential copies belong to container users; a non-root operator removes them through the engine.
 * @param {string} target @param {string} image @param {Tools} tools */
function removeTree(target, image, { run }) {
  try { fs.rmSync(target, { recursive: true, force: true }); return; } catch { /* owned by another uid */ }
  run(['run', '--rm', '--network', 'none', '--user', '0:0', '--cap-drop', 'ALL', '--cap-add', 'DAC_OVERRIDE', '--cap-add', 'FOWNER', '--mount', `type=bind,source=${path.dirname(target)},target=/out`,
    '--entrypoint', '/bin/rm', image, '-rf', `/out/${path.basename(target)}`]);
  if (fs.existsSync(target)) refuse('candidate-cleanup');
}
const OPERATIONAL = new Set([JOURNAL, PREVIOUS, SNAPSHOT, CANDIDATE, 'staged', 'receipts', 'proxy']);
/** Exact copy of one release's private files. fs.cpSync would widen directory modes. @param {string} from @param {string} to @param {boolean} [top] */
function copyRelease(from, to, top = true) {
  fs.mkdirSync(to, { mode: 0o700, recursive: true });
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    if (top && OPERATIONAL.has(entry.name)) continue;
    const source = path.join(from, entry.name), target = path.join(to, entry.name);
    if (entry.isDirectory()) copyRelease(source, target, false);
    else { assertPrivate(source); fs.copyFileSync(source, target, fs.constants.COPYFILE_EXCL); fs.chmodSync(target, 0o600); }
  }
}
/** @param {string} dir @param {string} snapshot */
function restoreRelease(dir, snapshot) {
  for (const name of fs.readdirSync(dir)) if (!OPERATIONAL.has(name)) fs.rmSync(path.join(dir, name), { recursive: true, force: true });
  copyRelease(snapshot, dir);
}
/** A snapshot is rendered for its original directory, so it is read as data rather than through readPrepared.
 * @param {string} snapshot @returns {PreparedInstallation} */
function readSnapshot(snapshot) {
  assertPrivate(snapshot, true); assertPrivate(path.join(snapshot, 'installation.json'));
  const config = JSON.parse(fs.readFileSync(path.join(snapshot, 'installation.json'), 'utf8'));
  validateInput(config, true);
  return config;
}

// ---------------------------------------------------------------- start

/** First start, or a repeat after a stop. @param {string} directory @param {Dependencies} deps */
export async function startInstallation(directory, deps = {}) {
  const tools = resolved(deps), dir = privateLocation(directory), config = readPrepared(dir);
  if (config.workerId) refuse('worker-identity');
  if (config.mode !== 'production') refuse('production-only-command');
  const release = readRelease(dir)?.sequence ?? 1;
  openJournal(dir, 'start', release);
  try {
    assertTemporalCredentials(config, loadCredentials(config, dir));
    checkImages(config, tools);
    stageLinuxBindsWith(config, dir, tools);
    provisionTemporal(config, dir, tools);
    const plan = migrationPreflight(config, dir, [], tools.run);
    if (plan.pending.length && tools.run(compose(config, dir, 'run', '--rm', '--no-deps', '-T', 'platform-migrate'), 15 * MINUTE).status !== 0) refuse('platform-migration');
    for (const service of SERVICES) await replaceService(config, dir, service, tools, false);
    const local = await localReadiness(config, dir, tools);
    const report = { schemaVersion: 1, kind: 'installation-start', result: Object.values(local.checks).every(value => value === 'passed') ? 'started' : 'started-not-ready', installationId: config.installationId,
      release, migrationsApplied: plan.pending, local: local.checks, images: local.images, schemaVersionApplied: local.schemaVersionApplied, productionReady: false };
    record(dir, report);
    if (report.result !== 'started') throw new OperationError('not-ready', report);
    return report;
  } finally { fs.rmSync(path.join(dir, JOURNAL), { force: true }); }
}
/** @param {PreparedInstallation} config @param {string} dir @param {Tools} tools */
const stageLinuxBindsWith = (config, dir, tools) => stageLinuxBinds(config, dir, args => tools.run(args, 5 * MINUTE).status);

// ---------------------------------------------------------------- upgrade and rollback

/** Fields that select the data a release works on. Changing one is a new installation, not an upgrade. */
const FIXED = new Set(['SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_URL', 'ZENITH_TEMPORAL_NAMESPACE']);
/** @param {PreparedInstallation} current @param {UpgradeInput} input @param {string} dir */
function upgradedConfiguration(current, input, dir) {
  const allowed = new Set(['images', 'databaseBackupReference', 'supabaseMigrationsApplied', 'acceptIrreversibleMigrations', 'environment', 'githubApp', 'temporalNetwork', 'databaseCaFile', 'temporalClientDirectory']);
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(key => !allowed.has(key))) refuse('unknown-upgrade-field');
  // A reference names the backup for a human; it must not be a connection string.
  if (typeof input.databaseBackupReference !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9 ._:/+-]{7,199}$/.test(input.databaseBackupReference)) refuse('databaseBackupReference');
  const accepted = input.acceptIrreversibleMigrations ?? [];
  if (!Array.isArray(accepted) || accepted.some(version => !Number.isInteger(version) || version < 1)) refuse('acceptIrreversibleMigrations');
  const changes = input.environment ?? {};
  if (typeof changes !== 'object' || Array.isArray(changes)) refuse('environment');
  if (Object.keys(changes).some(key => generated.has(key) || key === 'ZENITH_PLATFORM_DB_URL')) refuse('unknown-environment-field');
  if (Object.keys(changes).some(key => FIXED.has(key) && changes[key] !== current.environment[key])) refuse('upgrade-fixed-field');
  /** @type {Record<string,string>} */
  const environment = Object.fromEntries(Object.entries({ ...current.environment, ...changes }).filter(([, value]) => value !== null));
  environment.ZENITH_PLATFORM_DB_URL = environment.SUPABASE_DB_URL;
  // New credential files are read from the operator's paths; otherwise the installation keeps its own copies.
  const tlsFields = Object.keys(TEMPORAL_TLS_PATHS), newTls = tlsFields.filter(field => typeof changes[field] === 'string');
  if (newTls.length && newTls.length !== tlsFields.length) refuse('temporal-authentication');
  if (newTls.length && input.temporalClientDirectory) refuse('temporal-authentication');
  const clients = input.temporalClientDirectory === null || newTls.length ? undefined : input.temporalClientDirectory ?? current.temporalClientDirectory;
  if (input.temporalClientDirectory) Object.assign(environment, TEMPORAL_TLS_PATHS);
  else if (current.temporalClientDirectory && !clients && !newTls.length) for (const field of tlsFields) delete environment[field];
  if (input.githubApp) validateGithubApp(input.githubApp, false);
  const incoming = readInputCredentials({ mode: current.mode, environment: newTls.length ? environment : {}, ...(input.githubApp ? { githubApp: input.githubApp } : {}), ...(input.databaseCaFile ? { databaseCaFile: input.databaseCaFile } : {}) });
  if (newTls.length) Object.assign(environment, TEMPORAL_TLS_PATHS);
  const { githubApp: _app, temporalNetwork: _network, databaseCaFile: _ca, temporalClientDirectory: _clients, ...rest } = current;
  const app = input.githubApp === null ? undefined : input.githubApp ? preparedGithubApp(input.githubApp) : current.githubApp;
  const network = input.temporalNetwork === null ? undefined : input.temporalNetwork ?? current.temporalNetwork;
  const ca = input.databaseCaFile === null ? undefined : input.databaseCaFile ? DATABASE_CA_PATH : current.databaseCaFile;
  /** @type {PreparedInstallation} */
  const config = { ...rest, ...(ca ? { databaseCaFile: ca } : {}), ...(app ? { githubApp: app } : {}), ...(network ? { temporalNetwork: network } : {}), ...(clients ? { temporalClientDirectory: clients } : {}), images: input.images, environment, source: sourceBinding() };
  validateInput(config, true);
  return { config, accepted, credentials: new Map([...loadCredentials(current, dir), ...incoming]) };
}

/** @param {string} directory @param {UpgradeInput} input @param {Dependencies} deps */
export async function upgrade(directory, input, deps = {}) {
  const tools = resolved(deps), dir = privateLocation(directory);
  assertIdle(dir);
  const current = readPrepared(dir), release = readRelease(dir);
  if (current.workerId) refuse('worker-identity');
  if (current.mode !== 'production') refuse('production-only-command');
  const { config, accepted, credentials } = upgradedConfiguration(current, input, dir);
  const latest = latestSupabaseMigration();
  if (release?.supabaseMigration !== latest && input.supabaseMigrationsApplied !== latest) refuse('supabase-migrations-not-confirmed');
  return transition(dir, current, { config, credentials, accepted, release: { sequence: (release?.sequence ?? 1) + 1, kind: 'upgrade', supabaseMigration: latest, databaseBackupReference: input.databaseBackupReference } }, tools);
}

/** Return to the previous release, or recover an interrupted operation. @param {string} directory @param {Dependencies} deps */
export async function rollback(directory, deps = {}) {
  const tools = resolved(deps), dir = privateLocation(directory), journal = path.join(dir, JOURNAL);
  if (fs.existsSync(journal)) {
    try { assertIdle(dir); } catch (error) { if (reason(error) !== 'operation-interrupted') throw error; }
    return recover(dir, tools);
  }
  const current = readPrepared(dir), release = readRelease(dir), previous = path.join(dir, PREVIOUS);
  if (current.workerId) refuse('worker-identity');
  if (release?.irreversibleMigrations?.length) refuse('rollback-irreversible-migration');
  if (!fs.existsSync(previous)) refuse('no-previous-release');
  const target = readSnapshot(previous), old = readRelease(previous);
  if (target.installationId !== current.installationId) refuse('installation-identity');
  // Data written since then needs the current keys, so a rotation is never undone.
  const environment = Object.fromEntries([...Object.entries(target.environment).filter(([key]) => !generated.has(key)), ...Object.entries(current.environment).filter(([key]) => generated.has(key))]);
  /** @type {PreparedInstallation} */
  const config = { ...target, environment };
  validateInput(config, true);
  return transition(dir, current, { config, credentials: loadCredentials(target, previous), accepted: [], composition: path.join(previous, 'compose.yml'),
    release: { sequence: (release?.sequence ?? 1) + 1, kind: 'rollback', supabaseMigration: release?.supabaseMigration ?? old?.supabaseMigration ?? latestSupabaseMigration() } }, tools);
}

/** @param {string} dir @param {PreparedInstallation} current
 * @param {{config:PreparedInstallation, credentials:Map<string,Buffer>, accepted:number[], release:import('./installation.mjs').Release, composition?:string}} target @param {Tools} tools */
async function transition(dir, current, target, tools) {
  const kind = /** @type {'upgrade'|'rollback'} */ (target.release.kind), sequence = target.release.sequence;
  const candidate = path.join(dir, CANDIDATE), snapshot = path.join(dir, SNAPSHOT);
  const write = (/** @type {string} */ location, /** @type {number[]} */ irreversible) => writeInstallation(location, target.config, target.credentials, { ...target.release, irreversibleMigrations: irreversible }, target.composition);
  openJournal(dir, kind, sequence);
  /** @type {ReturnType<typeof migrationPreflight>} */ let plan;
  /** @type {Awaited<ReturnType<typeof probeReadiness>>['checks']} */ let before;
  try {
    // 1. Everything that can be checked without changing the installation.
    assertTemporalCredentials(target.config, target.credentials);
    checkImages(target.config, tools);
    fs.mkdirSync(candidate, { mode: 0o700 });
    write(candidate, []);
    stageLinuxBindsWith(target.config, candidate, tools);
    plan = migrationPreflight(target.config, candidate, target.accepted, tools.run);
    // Another migration image that is behind the ledger is an older release: that is a rollback, not an upgrade.
    if (kind === 'upgrade' && plan.ahead && target.config.images.migration !== current.images.migration) refuse('upgrade-older-than-schema');
    if (kind === 'rollback' && plan.pending.length) refuse('rollback-schema-behind');
    provisionTemporal(target.config, candidate, tools);
    if (plan.irreversible.length && tools.run(['ps', '--quiet', '--filter', `label=io.zenith.installation=${current.installationId}`, '--filter', 'label=io.zenith.worker']).stdout.trim()) refuse('joined-workers-running');
    before = (await probeReadiness(current, tools.fetcher)).checks;
    copyRelease(dir, snapshot);
  } catch (error) {
    for (const name of [candidate, snapshot]) removeTree(name, target.config.images.api, tools);
    fs.rmSync(path.join(dir, JOURNAL), { force: true });
    throw error;
  }
  // 2. Apply. From here a failure restores the snapshot.
  /** @type {Set<typeof SERVICES[number]>} */ const touched = new Set();
  let stage = 'configuration';
  try {
    journalPhase(dir, 'applying');
    write(dir, plan.irreversible);
    stageLinuxBindsWith(target.config, dir, tools);
    if (plan.irreversible.length) {
      // The previous release cannot run on the new schema: drain it completely first.
      SERVICES.forEach(service => touched.add(service));
      if (tools.run(compose(target.config, dir, 'stop', ...SERVICES), REPLACE_TIMEOUT).status !== 0) refuse('services-stop');
    }
    if (plan.pending.length) {
      stage = 'migration';
      if (tools.run(compose(target.config, dir, 'run', '--rm', '--no-deps', '-T', ...plan.allow, 'platform-migrate'), 30 * MINUTE).status !== 0) refuse('platform-migration');
    }
    stage = 'services';
    for (const service of SERVICES) { touched.add(service); await replaceService(target.config, dir, service, tools, true); }
    const local = await localReadiness(target.config, dir, tools);
    const failed = Object.entries(local.checks).find(([, value]) => value !== 'passed');
    if (failed) refuse(`check-${failed[0]}`);
    // The public origin depends on DNS, TLS and the proxy too: fail only on what worked before this change.
    const after = (await probeReadiness(target.config, tools.fetcher)).checks;
    const lost = Object.keys(after).find(id => before[id] === 'passed' && after[id] === 'failed');
    if (lost) refuse(`check-${lost}`);
    const previous = path.join(dir, PREVIOUS);
    fs.rmSync(previous, { recursive: true, force: true }); fs.renameSync(snapshot, previous);
    removeTree(candidate, target.config.images.api, tools);
    const report = { schemaVersion: 1, kind: `installation-${kind}`, result: kind === 'upgrade' ? 'upgraded' : 'rolled-back', installationId: current.installationId, release: sequence,
      previousImages: current.images, images: local.images, migrationsApplied: plan.pending, irreversibleMigrations: plan.irreversible, schemaVersionApplied: local.schemaVersionApplied,
      ...(target.release.databaseBackupReference ? { databaseBackup: { reference: target.release.databaseBackupReference, verified: false } } : {}), local: local.checks, http: after, productionReady: false };
    record(dir, report); fs.rmSync(path.join(dir, JOURNAL));
    return report;
  } catch (error) {
    const report = { kind: `installation-${kind}`, installationId: current.installationId, release: sequence, failure: reason(error), stage, images: runningImages(target.config, dir, tools) };
    if (plan.irreversible.length && stage !== 'configuration' && irreversibleApplied(target.config, dir, plan.irreversible, tools)) {
      const previous = path.join(dir, PREVIOUS);
      fs.rmSync(previous, { recursive: true, force: true }); fs.renameSync(snapshot, previous);
      removeTree(candidate, target.config.images.api, tools);
      record(dir, { ...report, result: 'failed-no-return' }); fs.rmSync(path.join(dir, JOURNAL), { force: true });
      throw new OperationError(`${kind}-failed-no-return`, { ...report, result: 'failed-no-return', irreversibleMigrations: plan.irreversible });
    }
    try { await returnTo(dir, snapshot, touched, tools); }
    catch (again) {
      // The journal and the snapshot stay, so `rollback` can finish the return.
      record(dir, { ...report, result: 'return-failed', returnFailure: reason(again) });
      throw new OperationError(`${kind}-return-failed`, { ...report, result: 'return-failed', returnFailure: reason(again) });
    }
    record(dir, { ...report, result: 'returned', restoredImages: current.images });
    throw new OperationError(`${kind}-failed-returned`, { ...report, result: 'returned', restoredImages: current.images });
  }
}

/** Unknown counts as applied: the previous release then stays stopped. @param {PreparedInstallation} config @param {string} dir @param {number[]} versions @param {Tools} tools */
function irreversibleApplied(config, dir, versions, tools) {
  try { const { pending } = migrationPreflight(config, dir, versions, tools.run); return !versions.every(version => pending.includes(version)); }
  catch { return true; }
}

/** @param {string} dir @param {string} snapshot @param {Set<typeof SERVICES[number]>} touched @param {Tools} tools */
async function returnTo(dir, snapshot, touched, tools) {
  journalPhase(dir, 'returning');
  const image = readSnapshot(snapshot).images.api;
  restoreRelease(dir, snapshot);
  const config = readPrepared(dir);
  stageLinuxBindsWith(config, dir, tools);
  for (const service of SERVICES) if (touched.has(service)) await replaceService(config, dir, service, tools, true);
  for (const name of [path.join(dir, CANDIDATE), snapshot]) removeTree(name, image, tools);
  fs.rmSync(path.join(dir, JOURNAL), { force: true });
  return config;
}

/** Finish what a killed process left. @param {string} dir @param {Tools} tools */
async function recover(dir, tools) {
  const journal = JSON.parse(fs.readFileSync(path.join(dir, JOURNAL), 'utf8')), snapshot = path.join(dir, SNAPSHOT);
  if (!['applying', 'returning'].includes(journal.phase)) {
    const { images } = readPrepared(dir);
    for (const name of [path.join(dir, CANDIDATE), snapshot]) removeTree(name, images.api, tools);
    fs.rmSync(path.join(dir, JOURNAL));
    return { schemaVersion: 1, kind: 'installation-recovery', result: 'cleared', interrupted: journal.kind };
  }
  const candidate = path.join(dir, CANDIDATE);
  const release = fs.existsSync(path.join(dir, 'release.json')) ? readRelease(dir) : undefined;
  if (release?.sequence === journal.release && release?.irreversibleMigrations?.length && irreversibleApplied(readSnapshot(candidate), candidate, release.irreversibleMigrations, tools)) refuse('rollback-irreversible-migration');
  const config = await returnTo(dir, snapshot, new Set(SERVICES), tools);
  const report = { schemaVersion: 1, kind: 'installation-recovery', result: 'recovered', interrupted: journal.kind, images: runningImages(config, dir, tools) };
  record(dir, report);
  return report;
}
