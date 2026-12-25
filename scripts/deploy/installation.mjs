import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, hkdfSync, randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { load } from 'js-yaml';
import { z } from 'zod';
import { stagedComposition, stagingArguments } from './private-staging.mjs';
import { assertPrivate, hash, json, privateLocation, refuse, replaceFile, root, writeJson } from './private-files.mjs';
import { DATABASE_CA_PATH, TEMPORAL_CLIENT_FILES, TEMPORAL_TLS_PATHS, assertCredentials, credentialBinds, credentialDirectories, githubEnvironment, loadCredentials, readInputCredentials,
  usesClientCertificate, validateGithubApp, writeCredentials } from './credentials.mjs';
export { assertPrivate, privateLocation, writeJson };

/** @typedef {import('./credentials.mjs').GithubAppInput} GithubAppInput */
/** @typedef {{mode:'production'|'disposable', apiPort:number, images:{api:string,worker:string,migration:string}, environment:Record<string,string>, githubApp?:GithubAppInput, temporalNetwork?:string, databaseCaFile?:string, temporalClientDirectory?:string}} InstallationInput */
/** @typedef {InstallationInput & {schemaVersion:2,installationId:string,projectName:string,workerId?:string,source:{head:string,contentSha256:string,dirty:boolean}}} PreparedInstallation */
const compose = path.join(root, 'deploy/self-hosted/compose.yml');
const overlay = path.join(root, 'deploy/self-hosted/compose.disposable.yml');
const fields = new Set([
  'ZENITH_BETA_PROFILE', 'ZENITH_HOSTED_MODE', 'ZENITH_WAITLIST_ADMIN_IDS', 'ZENITH_WAITLIST_GATE_ENABLED',
  'SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY',
  'NEXT_PUBLIC_SUPABASE_OAUTH_PROVIDERS', 'NEXT_PUBLIC_SITE_URL', 'SUPABASE_SERVICE_ROLE_KEY',
  'SUPABASE_DB_URL', 'ZENITH_PLATFORM_DB_URL', 'ZENITH_PLATFORM_MIGRATION_URL',
  'ZENITH_TEMPORAL_ADDRESS', 'ZENITH_TEMPORAL_NAMESPACE', 'ZENITH_TEMPORAL_TLS',
  'ZENITH_TEMPORAL_API_KEY', 'ZENITH_TEMPORAL_TLS_CA_FILE', 'ZENITH_TEMPORAL_TLS_CERT_FILE', 'ZENITH_TEMPORAL_TLS_KEY_FILE', 'ZENITH_TEMPORAL_TLS_SERVER_NAME',
  'ZENITH_CLOUD_DISPATCH', 'ZENITH_AGENT_CONTROL', 'ZENITH_WORKER_RECONCILE_SCHEDULE_MODE', 'ZENITH_AGENT_OAUTH_ISSUER', 'ZENITH_AGENT_OAUTH_JWKS',
  'ZENITH_AGENT_OAUTH_CLIENT_CLAIM', 'ZENITH_AGENT_OAUTH_SUBJECT_CLAIM', 'ZENITH_PLUGIN_TRUSTED_PUBLISHERS',
]);
/** Deliberate switches with exact values. An absent switch renders its safe default (environmentsFor). */
const switches = Object.freeze({ ZENITH_CLOUD_DISPATCH: ['off', 'on'], ZENITH_AGENT_CONTROL: ['0', '1'], ZENITH_WORKER_RECONCILE_SCHEDULE_MODE: ['provision', 'observe'] });
export const generated = new Set(['ZENITH_SECRET_KEY', 'ZENITH_PLAN_ARTIFACT_KEY', 'ZENITH_CONTROL_SIGNING_JWK', 'ZENITH_OIDC_SIGNING_JWK',
  // Written only by rotateKeys: the new dedicated roots and every purpose's decrypt-only or verify-only history.
  'ZENITH_TEMPORAL_PAYLOAD_KEY', 'ZENITH_RUNNER_RESULT_KEY', 'ZENITH_VAULT_PREVIOUS_SECRET_KEYS', 'ZENITH_TEMPORAL_PREVIOUS_SECRET_KEYS',
  'ZENITH_PLAN_ARTIFACT_PREVIOUS_KEYS', 'ZENITH_RUNNER_RESULT_PREVIOUS_KEYS', 'ZENITH_CONTROL_EXTRA_PUBLIC_JWKS', 'ZENITH_OIDC_EXTRA_PUBLIC_JWKS']);
const loopback = (/** @type {string} */ host) => ['localhost', '127.0.0.1', '[::1]'].includes(host);

/** Only trusted field identifiers enter errors. Credential values never do.
 * @param {unknown} value @param {string} field @returns {string} */
function singleLine(value, field) {
  if (typeof value !== 'string' || !value.trim() || /[\r\n\0]/.test(value)) refuse(field);
  return /** @type {string} */ (value);
}
/** @param {unknown} value @param {string} field */
function text(value, field) {
  const line = singleLine(value, field);
  if (/(?:change[-_ ]?me|replace[-_ ]?me|placeholder|your[-_]|example\.(?:com|org)|<[^>]*>)/i.test(line)) refuse(field);
  return line;
}

/** @param {unknown} value @param {string} field @param {number} [size] */
function keyBytes(value, field, size) {
  if (typeof value !== 'string' || !value) return refuse(field);
  const bytes = Buffer.from(value, 'base64url');
  if (bytes.toString('base64url') !== value || (size !== undefined && bytes.length !== size)) refuse(field);
}

/** Generated binary material uses its encoding and key format for validation. Its human-readable metadata still uses text().
 * @param {string} value @param {string} field */
function preparedKey(value, field) {
  if (field === 'ZENITH_RUNNER_RESULT_KEY') return keyBytes(value, field, 32);
  const current = field.endsWith('_SIGNING_JWK');
  if (!current && !field.endsWith('_EXTRA_PUBLIC_JWKS') && field !== 'ZENITH_RUNNER_RESULT_PREVIOUS_KEYS') {
    return text(value, field);
  }
  try {
    const parsed = JSON.parse(singleLine(value, field));
    const keys = current ? [parsed] : parsed;
    if (!Array.isArray(keys)) return refuse(field);
    if (field === 'ZENITH_RUNNER_RESULT_PREVIOUS_KEYS') {
      for (const key of keys) keyBytes(key, field, 32);
      return;
    }
    const ed25519 = field.startsWith('ZENITH_CONTROL_');
    const publicMembers = ed25519 ? ['x'] : ['n', 'e'];
    const privateMembers = ed25519 ? ['d'] : ['d', 'p', 'q', 'dp', 'dq', 'qi'];
    const members = current ? [...publicMembers, ...privateMembers] : publicMembers;
    for (const key of keys) {
      if (key?.kty !== (ed25519 ? 'OKP' : 'RSA') || (ed25519 && key.crv !== 'Ed25519')) refuse(field);
      if (!current && ['d', 'p', 'q', 'dp', 'dq', 'qi', 'k'].some(member => member in key)) refuse(field);
      for (const member of members) keyBytes(key[member], field, ed25519 ? 32 : undefined);
      const metadata = Object.fromEntries(Object.entries(key).filter(([name]) => !members.includes(name)));
      text(JSON.stringify(metadata), field);
      const imported = current ? createPrivateKey({ key, format: 'jwk' }) : createPublicKey({ key, format: 'jwk' });
      if (!ed25519 && (imported.asymmetricKeyDetails?.modulusLength ?? 0) < 2048) refuse(field);
    }
  } catch { refuse(field); }
}
/** @param {string} value @param {string} field @returns {URL} */
function url(value, field) {
  try { return new URL(value); } catch { return refuse(field); }
}
/** @param {string} value @param {string} field @param {boolean} https */
function webUrl(value, field, https = true) {
  const parsed = url(text(value, field), field);
  if (parsed.username || parsed.password || parsed.search || parsed.hash
    || (https ? parsed.protocol !== 'https:' : parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && loopback(parsed.hostname)))) refuse(field);
  return parsed;
}
/** @param {string} value @param {string} field @param {boolean} tls */
function databaseUrl(value, field, tls) {
  const parsed = url(text(value, field), field);
  // URLSearchParams.get() reads the first value; postgres.js uses the last.
  // Reject ambiguity before either driver can reinterpret the TLS setting.
  const sslModes = parsed.searchParams.getAll('sslmode');
  if (!['postgres:', 'postgresql:'].includes(parsed.protocol) || !parsed.hostname || !parsed.username
    || !parsed.password || parsed.pathname.length < 2 || parsed.hash
    || sslModes.length > 1
    || (tls && (loopback(parsed.hostname) || sslModes.length !== 1 || sslModes[0] !== 'verify-full'))) refuse(field);
  // Additional URL options can override driver TLS defaults; accept only sslmode.
  if ([...parsed.searchParams.keys()].some(key => key !== 'sslmode')) refuse(field);
  return parsed;
}

/** Canonical base64 of 32 bytes that imports as an Ed25519 public key (SPKI prefix 302a300506032b6570032100).
 * @param {string} text */
function ed25519PublicKey(text) {
  const raw = Buffer.from(text, 'base64');
  if (raw.length !== 32 || raw.toString('base64') !== text) return false;
  try { return createPublicKey({ key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), raw]), format: 'der', type: 'spki' }).asymmetricKeyType === 'ed25519'; } catch { return false; }
}
/** Public verify keys only (docs/platform/operations/DEPLOYING.md); the web app parses the same shape at runtime.
 * @param {string} value */
function trustedPublishers(value) {
  const field = 'ZENITH_PLUGIN_TRUSTED_PUBLISHERS';
  let parsed; try { parsed = JSON.parse(value); } catch { refuse(field); }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || !Object.keys(parsed).length) refuse(field);
  for (const keys of Object.values(parsed)) {
    if (!Array.isArray(keys) || !keys.length || keys.length > 10) refuse(field);
    for (const key of keys) {
      if (!key || typeof key !== 'object' || Object.keys(key).sort().join() !== 'keyId,publicKey' || !/^[A-Za-z0-9_.-]{1,64}$/.test(key.keyId)
        || typeof key.publicKey !== 'string' || !ed25519PublicKey(key.publicKey)) refuse(field);
    }
  }
}

const operatorId = z.guid();

/** @param {InstallationInput['mode']} mode @param {Record<string,string>} env */
function assertPrivateBetaInput(mode, env) {
  const profile = env.ZENITH_BETA_PROFILE;
  const { ZENITH_HOSTED_MODE: hosted, ZENITH_WAITLIST_ADMIN_IDS: admins, ZENITH_WAITLIST_GATE_ENABLED: gate } = env;
  if (profile !== undefined && profile !== 'off' && profile !== 'aws-private') refuse('ZENITH_BETA_PROFILE');
  if (profile !== 'aws-private') {
    if ([hosted, admins, gate].some(value => value !== undefined)) refuse('private-beta-profile-required');
    return;
  }
  if (mode !== 'production') refuse('private-beta-requires-production-installation');
  if (hosted !== '1') refuse('ZENITH_HOSTED_MODE');
  if (gate !== undefined && gate !== '1') refuse('ZENITH_WAITLIST_GATE_ENABLED');
  // Supabase UUIDs are looked up by their canonical lowercase spelling.
  if (!admins || !admins.split(',').every(id => id.trim() === id.trim().toLowerCase() && operatorId.safeParse(id.trim()).success))
    refuse('ZENITH_WAITLIST_ADMIN_IDS');
}

const temporalCredentials = Object.freeze(['ZENITH_TEMPORAL_API_KEY', ...Object.keys(TEMPORAL_TLS_PATHS), 'ZENITH_TEMPORAL_TLS_SERVER_NAME']);
/** Exactly one of an API key over TLS, a CA with a client certificate and key, or per-service client directories.
 * @param {Record<string,string>} env @param {boolean} prepared @param {boolean} perService */
function assertTemporalAuthentication(env, prepared, perService) {
  const tls = Object.entries(TEMPORAL_TLS_PATHS), supplied = tls.some(([field]) => env[field] !== undefined);
  if (perService && (prepared ? !supplied : supplied || env.ZENITH_TEMPORAL_API_KEY !== undefined)) refuse('temporal-authentication');
  if (perService && !prepared) { /* the directories are checked when they are read */ }
  else if (!supplied) {
    if (text(env.ZENITH_TEMPORAL_API_KEY, 'ZENITH_TEMPORAL_API_KEY').length < 20) refuse('ZENITH_TEMPORAL_API_KEY');
  } else {
    if (env.ZENITH_TEMPORAL_API_KEY !== undefined) refuse('temporal-authentication');
    // An input names host files; the prepared configuration holds only the fixed container paths.
    for (const [field, target] of tls) if (prepared ? env[field] !== target : !path.isAbsolute(text(env[field], field))) refuse(field);
  }
  const name = env.ZENITH_TEMPORAL_TLS_SERVER_NAME;
  if (name !== undefined && (name.length > 253 || !/^[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?$/.test(name))) refuse('ZENITH_TEMPORAL_TLS_SERVER_NAME');
}

/** Structural preflight only: no assertion of network, identity or tool readiness.
 * @param {InstallationInput|PreparedInstallation} input @param {boolean} prepared @returns {InstallationInput|PreparedInstallation} */
export function validateInput(input, prepared = false) {
  if (prepared) assertPreparedVersion(input);
  if (!input || typeof input !== 'object' || Array.isArray(input) || !['production', 'disposable'].includes(input.mode)) refuse('mode');
  const allowed = new Set(['mode', 'apiPort', 'images', 'environment', 'githubApp', 'temporalNetwork', 'databaseCaFile', 'temporalClientDirectory', ...(prepared ? ['schemaVersion', 'installationId', 'projectName', 'source', 'workerId'] : [])]);
  if (Object.keys(input).some(key => !allowed.has(key))) refuse('unknown-installation-field');
  if (!Number.isInteger(input.apiPort) || input.apiPort < 1024 || input.apiPort > 65535) refuse('apiPort');
  if (!input.images || typeof input.images !== 'object' || Array.isArray(input.images)) refuse('images');
  if (Object.keys(input.images).some(key => !['api', 'worker', 'migration'].includes(key))) refuse('unknown-image-field');
  for (const id of /** @type {const} */ (['api', 'worker', 'migration'])) {
    if (!/^[a-zA-Z0-9][a-zA-Z0-9./:_-]*@sha256:[a-f0-9]{64}$/.test(text(input.images?.[id], `images.${id}`))) refuse(`images.${id}`);
  }
  const env = input.environment;
  if (!env || typeof env !== 'object' || Array.isArray(env)) refuse('environment');
  for (const key of Object.keys(env)) {
    if (fields.has(key)) text(env[key], key);
    else if (prepared && generated.has(key)) preparedKey(env[key], key);
    else refuse('unknown-environment-field');
  }
  assertPrivateBetaInput(input.mode, env);
  for (const [field, values] of Object.entries(switches)) if (env[field] !== undefined && !values.includes(env[field])) refuse(field);
  if (input.mode !== 'production' && (input.githubApp !== undefined || input.temporalNetwork !== undefined || input.databaseCaFile !== undefined || input.temporalClientDirectory !== undefined)) refuse('production-only-field');
  if (input.databaseCaFile !== undefined && (prepared ? input.databaseCaFile !== DATABASE_CA_PATH : typeof input.databaseCaFile !== 'string' || !path.isAbsolute(input.databaseCaFile))) refuse('databaseCaFile');
  validateGithubApp(input.githubApp, prepared);
  if (input.temporalClientDirectory !== undefined && (typeof input.temporalClientDirectory !== 'string' || !path.isAbsolute(input.temporalClientDirectory) || privateLocation(input.temporalClientDirectory) !== input.temporalClientDirectory)) refuse('temporalClientDirectory');
  if (input.temporalNetwork !== undefined && !/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/.test(input.temporalNetwork)) refuse('temporalNetwork');
  if (env.ZENITH_PLUGIN_TRUSTED_PUBLISHERS !== undefined) trustedPublishers(env.ZENITH_PLUGIN_TRUSTED_PUBLISHERS);
  const site = webUrl(env.NEXT_PUBLIC_SITE_URL, 'NEXT_PUBLIC_SITE_URL', input.mode === 'production');
  if (site.pathname !== '/' || site.origin !== env.NEXT_PUBLIC_SITE_URL) refuse('NEXT_PUBLIC_SITE_URL');
  const supabase = webUrl(env.SUPABASE_URL, 'SUPABASE_URL');
  if (supabase.pathname !== '/' || env.SUPABASE_URL !== env.NEXT_PUBLIC_SUPABASE_URL) refuse('NEXT_PUBLIC_SUPABASE_URL');
  if (text(env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, 'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY').length < 20) refuse('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY');
  if (text(env.SUPABASE_SERVICE_ROLE_KEY, 'SUPABASE_SERVICE_ROLE_KEY').length < 32
    || env.SUPABASE_SERVICE_ROLE_KEY === env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY) refuse('SUPABASE_SERVICE_ROLE_KEY');
  const product = databaseUrl(env.SUPABASE_DB_URL, 'SUPABASE_DB_URL', true);
  if (product.port !== '6543') refuse('SUPABASE_DB_URL-transaction-pooler');
  if ((env.ZENITH_PLATFORM_DB_URL !== undefined || prepared) && env.ZENITH_PLATFORM_DB_URL !== env.SUPABASE_DB_URL) refuse('platform-authority-is-product-database');
  const migrationUrl = input.mode === 'disposable' ? localMigrationUrl(product) : env.ZENITH_PLATFORM_MIGRATION_URL;
  const migrator = databaseUrl(env.ZENITH_PLATFORM_MIGRATION_URL ?? migrationUrl, 'ZENITH_PLATFORM_MIGRATION_URL', input.mode === 'production');
  if (input.mode === 'production') {
    const project = /^([a-z0-9]{20})\.supabase\.co$/.exec(supabase.hostname)?.[1];
    const sameProject = (/** @type {URL} */ target) => target.pathname === '/postgres' && (
      target.hostname === `db.${project}.supabase.co` && decodeURIComponent(target.username) === 'postgres'
      || /^[a-z0-9-]+\.pooler\.supabase\.com$/.test(target.hostname) && decodeURIComponent(target.username) === `postgres.${project}`);
    if (!project || supabase.port || !sameProject(product)) refuse('SUPABASE_DB_URL-project');
    if (migrator.port !== '5432' || !sameProject(migrator)) refuse('platform-migration-authority');
  } else {
    // Same origins the runtime MCP topology guard admits: 54321 or a whole-thousand shift of it.
    if (!/^https:\/\/supabase\.localhost:(5[4-9]|6[0-4])321$/.test(supabase.origin) || product.hostname !== 'supabase-pooler'
      || decodeURIComponent(product.username) !== 'postgres.pooler-dev' || product.pathname !== '/postgres') refuse('disposable-engine-binding');
    if (env.ZENITH_PLATFORM_MIGRATION_URL !== undefined && env.ZENITH_PLATFORM_MIGRATION_URL !== migrationUrl) refuse('platform-migration-authority');
  }
  if (input.mode === 'production' || prepared) {
    text(env.ZENITH_TEMPORAL_NAMESPACE, 'ZENITH_TEMPORAL_NAMESPACE');
    const address = url(`http://${text(env.ZENITH_TEMPORAL_ADDRESS, 'ZENITH_TEMPORAL_ADDRESS')}`, 'ZENITH_TEMPORAL_ADDRESS');
    if (!address.port || address.pathname !== '/' || address.username || address.password || address.search || address.hash) refuse('ZENITH_TEMPORAL_ADDRESS');
    if (input.mode === 'production') {
      if (loopback(address.hostname) || env.ZENITH_TEMPORAL_TLS !== 'true') refuse('ZENITH_TEMPORAL_TLS');
      assertTemporalAuthentication(env, prepared, input.temporalClientDirectory !== undefined);
    } else if (address.host !== 'temporal:7233' || env.ZENITH_TEMPORAL_TLS !== 'true'
      || temporalCredentials.some(key => env[key])) refuse('disposable-engine-binding');
  } else if (['ZENITH_TEMPORAL_ADDRESS', 'ZENITH_TEMPORAL_NAMESPACE', 'ZENITH_TEMPORAL_TLS', ...temporalCredentials].some(key => env[key])) {
    refuse('disposable-engine-overrides');
  }
  if (env.ZENITH_AGENT_OAUTH_ISSUER || env.ZENITH_AGENT_OAUTH_JWKS) {
    webUrl(env.ZENITH_AGENT_OAUTH_ISSUER, 'ZENITH_AGENT_OAUTH_ISSUER');
    webUrl(env.ZENITH_AGENT_OAUTH_JWKS, 'ZENITH_AGENT_OAUTH_JWKS');
    if (env.ZENITH_AGENT_OAUTH_CLIENT_CLAIM && !['client_id', 'azp'].includes(env.ZENITH_AGENT_OAUTH_CLIENT_CLAIM)) refuse('ZENITH_AGENT_OAUTH_CLIENT_CLAIM');
    if (env.ZENITH_AGENT_OAUTH_SUBJECT_CLAIM && !/^[A-Za-z][A-Za-z0-9_:/.-]{0,199}$/.test(env.ZENITH_AGENT_OAUTH_SUBJECT_CLAIM)) refuse('ZENITH_AGENT_OAUTH_SUBJECT_CLAIM');
  }
  if (prepared) {
    if ('workerId' in input && !/^[a-f0-9]{24}$/.test(input.workerId)) refuse('worker-identity');
    if (!('source' in input) || !input.source || typeof input.source !== 'object' || Array.isArray(input.source)) refuse('source-binding');
    const binding = input.source;
    if (Object.keys(binding).some(key => !['head', 'contentSha256', 'dirty'].includes(key))) refuse('unknown-source-field');
    if (!/^[a-f0-9]{40}$/.test(binding.head) || !/^[a-f0-9]{64}$/.test(binding.contentSha256) || typeof binding.dirty !== 'boolean') refuse('source-binding');
    if (!/^[a-f0-9]{64}$/.test(env.ZENITH_SECRET_KEY)) refuse('ZENITH_SECRET_KEY');
    if (!/^[a-f0-9]{64}$/.test(env.ZENITH_PLAN_ARTIFACT_KEY) || env.ZENITH_PLAN_ARTIFACT_KEY === env.ZENITH_SECRET_KEY) refuse('ZENITH_PLAN_ARTIFACT_KEY');
    for (const field of ['ZENITH_CONTROL_SIGNING_JWK', 'ZENITH_OIDC_SIGNING_JWK']) {
      if (!Object.hasOwn(env, field)) refuse(field);
    }
  }
  return input;
}

/** No credential or data transfer from the obsolete separate-server topology.
 * @param {{schemaVersion?:number}} config */
export function assertPreparedVersion(config) {
  if (config?.schemaVersion === 1) refuse('schema-v1-reprepare-required-no-data-copy');
  if (config?.schemaVersion !== 2) refuse('installation-identity');
}
/** @param {URL} product */
function localMigrationUrl(product) {
  return `postgresql://postgres:${product.password}@supabase-db:5432/postgres`;
}
/** Shared by private preparation and pure installation/admission contracts.
 * @param {InstallationInput} input @returns {Record<string,string>} */
export function installationEnvironment(input) {
  validateInput(input);
  const environment = { ...input.environment, ZENITH_PLATFORM_DB_URL: input.environment.SUPABASE_DB_URL };
  if (usesClientCertificate(input) || input.temporalClientDirectory) Object.assign(environment, TEMPORAL_TLS_PATHS);
  if (input.mode === 'disposable') Object.assign(environment, {
    ZENITH_PLATFORM_MIGRATION_URL: localMigrationUrl(new URL(environment.SUPABASE_DB_URL)),
    ZENITH_TEMPORAL_ADDRESS: 'temporal:7233', ZENITH_TEMPORAL_NAMESPACE: 'zenith-disposable', ZENITH_TEMPORAL_TLS: 'true',
  });
  return environment;
}

/** Hash current tracked AND untracked nonignored source contents; no contents emitted. */
export function sourceBinding() {
  const run = (/** @type {string[]} */ args) => {
    const result = spawnSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
    if (result.status !== 0) refuse('source-binding');
    return result.stdout;
  };
  const digest = createHash('sha256');
  const files = run(['ls-files', '--cached', '--others', '--exclude-standard', '-z']).split('\0').filter(Boolean).sort();
  for (const file of files) {
    digest.update(file).update('\0');
    const location = path.join(root, file);
    if (!fs.existsSync(location)) { digest.update('deleted\0'); continue; }
    digest.update(fs.lstatSync(location).isSymbolicLink() ? fs.readlinkSync(location) : fs.readFileSync(location)).update('\0');
  }
  return { head: run(['rev-parse', 'HEAD']).trim(), contentSha256: digest.digest('hex'), dirty: Boolean(run(['status', '--porcelain']).trim()) };
}
/** Raw Compose env_file syntax. Keys trusted, values single-line; $ stays literal.
 * @param {Record<string,string>} env */
const envFile = env => Object.entries(env).map(([k, v]) => `${k}=${v}`).join('\n') + '\n';

export const TEMPORAL_TLS_FILES = Object.freeze(['ca.crt', 'server.crt', 'server.key', 'client.crt', 'client.key']);
/** Paths inside the API/worker containers; compose.disposable.yml mounts them read-only. */
const disposableTemporalClient = Object.freeze({ ...TEMPORAL_TLS_PATHS, ZENITH_TEMPORAL_TLS_SERVER_NAME: 'temporal' });
/** One private CA per disposable installation; its key is discarded once both leaves exist.
 * shortcut: files are 0600 for the preparing user, which Docker Desktop shares with container
 * users; a native Linux engine needs the files owned by the container uids instead.
 * @param {string} dir */
function issueTemporalTls(dir) {
  const tls = path.join(dir, 'temporal-tls'); fs.mkdirSync(tls, { mode: 0o700 });
  const openssl = (/** @type {string[]} */ args) => {
    if (spawnSync('openssl', args, { cwd: tls, stdio: 'ignore', timeout: 30_000 }).status !== 0) refuse('temporal-tls');
  };
  openssl(['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-sha256', '-days', '30', '-subj', '/CN=Zenith disposable Temporal CA',
    '-addext', 'basicConstraints=critical,CA:TRUE', '-addext', 'keyUsage=critical,keyCertSign,cRLSign', '-keyout', 'ca.key', '-out', 'ca.crt']);
  for (const [name, usage, names] of [['server', 'serverAuth,clientAuth', 'DNS:temporal,DNS:localhost,IP:127.0.0.1'], ['client', 'clientAuth', 'DNS:zenith-client.invalid']]) {
    fs.writeFileSync(path.join(tls, `${name}.ext`), `basicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature,keyEncipherment\nextendedKeyUsage=${usage}\nsubjectAltName=${names}\n`, { mode: 0o600, flag: 'wx' });
    openssl(['req', '-new', '-newkey', 'rsa:2048', '-nodes', '-sha256', '-subj', `/CN=zenith-temporal-${name}`, '-keyout', `${name}.key`, '-out', `${name}.csr`]);
    openssl(['x509', '-req', '-sha256', '-days', '30', '-in', `${name}.csr`, '-CA', 'ca.crt', '-CAkey', 'ca.key', '-CAcreateserial', '-extfile', `${name}.ext`, '-out', `${name}.crt`]);
    for (const extra of [`${name}.csr`, `${name}.ext`]) fs.rmSync(path.join(tls, extra));
  }
  fs.rmSync(path.join(tls, 'ca.key')); fs.rmSync(path.join(tls, 'ca.srl'), { force: true });
  if (fs.readdirSync(tls).sort().join() !== [...TEMPORAL_TLS_FILES].sort().join()) refuse('temporal-tls');
  for (const name of TEMPORAL_TLS_FILES) fs.chmodSync(path.join(tls, name), 0o600);
}
/** @param {string} dir @param {readonly string[]} names */
function assertTemporalTls(dir, names) {
  assertPrivate(path.join(dir, 'temporal-tls'), true);
  for (const name of names) assertPrivate(path.join(dir, 'temporal-tls', name));
}

/** @param {PreparedInstallation} config @param {string} dir @returns {Record<string,Record<string,string>>} */
export function environmentsFor(config, dir) {
  const { ZENITH_PLATFORM_MIGRATION_URL: migrationUrl, ZENITH_PLAN_ARTIFACT_KEY: artifactKey, ZENITH_PLAN_ARTIFACT_PREVIOUS_KEYS: artifactPrevious, ZENITH_PLUGIN_TRUSTED_PUBLISHERS: publishers,
    ZENITH_WAITLIST_ADMIN_IDS: admins, ZENITH_WAITLIST_GATE_ENABLED: _gate, ZENITH_WORKER_RECONCILE_SCHEDULE_MODE: scheduleMode, ...runtime } = config.environment;
  // Browser admission settings belong only to the web process. The profile
  // and hosted intent remain in the shared environment used by both tiers.
  const admission = runtime.ZENITH_BETA_PROFILE === 'aws-private'
    ? { ZENITH_WAITLIST_GATE_ENABLED: '1', ZENITH_WAITLIST_ADMIN_IDS: admins } : {};
  // Added to the public roots for these Node processes; it replaces nothing.
  const databaseCa = config.databaseCaFile ? { NODE_EXTRA_CA_CERTS: DATABASE_CA_PATH } : {};
  const common = { ...runtime, NODE_ENV: 'production', ZENITH_STORE: 'postgres', ZENITH_HOSTED_STORE: 'postgres', ZENITH_PLATFORM_DB: 'postgres', ZENITH_PLATFORM_DB_MAX: '5',
    // Production starts with cloud dispatch and the agent surface off. The disposable acceptance stack exercises linked agents.
    ZENITH_CLOUD_DISPATCH: runtime.ZENITH_CLOUD_DISPATCH ?? 'off', ZENITH_AGENT_CONTROL: runtime.ZENITH_AGENT_CONTROL ?? (config.mode === 'production' ? '0' : '1'),
    ZENITH_AGENT_ORIGIN: runtime.NEXT_PUBLIC_SITE_URL, ZENITH_OIDC_ISSUER: `${runtime.NEXT_PUBLIC_SITE_URL}/api/oidc`,
    ...databaseCa, ...(config.mode === 'disposable' ? disposableTemporalClient : {}) };
  return {
    // Plugin publisher trust is a web-app setting; the worker never registers plugins.
    'api.env': { ...common, ...admission, ...githubEnvironment(config, 'api'), ZENITH_PLATFORM_ORIGIN: runtime.NEXT_PUBLIC_SITE_URL, PORT: '3400', HOSTNAME: '0.0.0.0', ZENITH_DATA: '/data', ...(publishers ? { ZENITH_PLUGIN_TRUSTED_PUBLISHERS: publishers } : {}) },
    'worker.env': { ...common, ZENITH_PLAN_ARTIFACT_KEY: artifactKey, ...(artifactPrevious ? { ZENITH_PLAN_ARTIFACT_PREVIOUS_KEYS: artifactPrevious } : {}), ZENITH_DATA: '/var/lib/zenith', HOME: '/var/lib/zenith', ZENITH_WORKER_PLAN_DIR: '/var/lib/zenith/plans', ZENITH_WORKER_HEALTH_PORT: '9464', ZENITH_WORKER_TASK_QUEUE: 'zenith-execution', ...githubEnvironment(config, 'worker'),
      // The worker is ready only with its schedules present. Provisioning creates a missing schedule, adopts an exact one and keeps an operator pause.
      ZENITH_WORKER_RECONCILE_SCHEDULE_MODE: scheduleMode ?? 'provision' },
    // Temporal CLI settings for the one-shot temporal-provision service.
    'temporal.env': { TEMPORAL_ADDRESS: common.ZENITH_TEMPORAL_ADDRESS, TEMPORAL_NAMESPACE: common.ZENITH_TEMPORAL_NAMESPACE, TEMPORAL_TLS: 'true',
      ...(common.ZENITH_TEMPORAL_API_KEY ? { TEMPORAL_API_KEY: common.ZENITH_TEMPORAL_API_KEY } : {}),
      ...(common.ZENITH_TEMPORAL_TLS_CERT_FILE ? { TEMPORAL_TLS_SERVER_CA_CERT_PATH: common.ZENITH_TEMPORAL_TLS_CA_FILE, TEMPORAL_TLS_CLIENT_CERT_PATH: common.ZENITH_TEMPORAL_TLS_CERT_FILE, TEMPORAL_TLS_CLIENT_KEY_PATH: common.ZENITH_TEMPORAL_TLS_KEY_FILE } : {}),
      ...(common.ZENITH_TEMPORAL_TLS_SERVER_NAME ? { TEMPORAL_TLS_SERVER_NAME: common.ZENITH_TEMPORAL_TLS_SERVER_NAME } : {}) },
    'migration.env': { NODE_ENV: 'production', ZENITH_PLATFORM_DB: 'postgres', ZENITH_PLATFORM_DB_URL: migrationUrl, ZENITH_PLATFORM_DB_MAX: '1', ...databaseCa },
    'compose.env': { ZENITH_INSTALLATION_ID: config.installationId, ZENITH_PRIVATE_DIR: dir, ZENITH_API_PORT: String(config.apiPort), ZENITH_API_IMAGE: config.images.api, ZENITH_WORKER_IMAGE: config.images.worker, ZENITH_MIGRATION_IMAGE: config.images.migration },
  };
}

/** @param {InstallationInput} input @param {string} directory @returns {PreparedInstallation} */
export function prepare(input, directory) {
  validateInput(input);
  const dir = privateLocation(directory);
  if (fs.existsSync(dir)) refuse('private-directory-already-exists');
  const environment = installationEnvironment(input), credentials = readInputCredentials(input);
  const id = randomBytes(12).toString('hex');
  environment.ZENITH_SECRET_KEY = randomBytes(32).toString('hex');
  environment.ZENITH_PLAN_ARTIFACT_KEY = randomBytes(32).toString('hex');
  const control = generateKeyPairSync('ed25519');
  const oidc = generateKeyPairSync('rsa', { modulusLength: 2048 });
  environment.ZENITH_CONTROL_SIGNING_JWK = JSON.stringify({ ...control.privateKey.export({ format: 'jwk' }), kid: `control-${id}`, alg: 'EdDSA' });
  environment.ZENITH_OIDC_SIGNING_JWK = JSON.stringify({ ...oidc.privateKey.export({ format: 'jwk' }), kid: `oidc-${id}`, alg: 'RS256' });
  /** @type {PreparedInstallation} */
  const result = { ...input, ...(input.githubApp ? { githubApp: preparedGithubApp(input.githubApp) } : {}), ...(input.databaseCaFile ? { databaseCaFile: DATABASE_CA_PATH } : {}), environment, schemaVersion: 2, installationId: id, projectName: `zenith-${id}`, source: sourceBinding() };
  validateInput(result, true);
  fs.mkdirSync(dir, { mode: 0o700, recursive: true });
  assertPrivate(dir, true);
  if (result.mode === 'disposable') issueTemporalTls(dir);
  writeInstallation(dir, result, credentials, { sequence: 1, kind: 'install' });
  return result;
}
/** @param {GithubAppInput} app */
export const preparedGithubApp = app => ({ appId: app.appId, clientId: app.clientId });

/** The newest committed product migration. Operators apply these to Supabase; the platform migrator does not. */
export function latestSupabaseMigration() {
  return fs.readdirSync(path.join(root, 'supabase/migrations')).filter(name => /^\d{4}_[a-z0-9_]+\.sql$/.test(name)).sort().at(-1) ?? refuse('source-binding');
}
/** @typedef {{schemaVersion?:1, sequence:number, kind:'install'|'upgrade'|'rollback', createdAt?:string, supabaseMigration?:string, databaseBackupReference?:string,
 *   irreversibleMigrations?:number[], configurationSha256?:string, renderedSha256?:Record<string,string>}} Release */

/** Every file derived from one configuration. @param {PreparedInstallation} config @param {string} dir @returns {Record<string,string>} */
function renderedFiles(config, dir) {
  return { ...Object.fromEntries(Object.entries(environmentsFor(config, dir)).map(([name, env]) => [name, envFile(env)])),
    ...(config.workerId ? { 'worker.compose.json': json(joinComposition(config, dir)) } : {}),
    ...(config.mode === 'production' && !config.workerId ? { 'compose.yml': fs.readFileSync(compose, 'utf8'), ...(hasBinds(config) ? { [PRIVATE_BINDS_FILE]: json(privateBinds(config, dir)) } : {}) } : {}) };
}
/** Write a complete installation. `release.json` records the digest of each derived file, so a later installer version
 * recognises what an earlier one rendered. installation.json is last: an interrupted write leaves drift that is refused.
 * @param {string} dir @param {PreparedInstallation} config @param {Map<string, Buffer>} credentials @param {Release} release
 * @param {string} [composition] the compose.yml recorded with this release; the committed one otherwise */
export function writeInstallation(dir, config, credentials, release, composition) {
  writeCredentials(config, dir, credentials);
  const files = renderedFiles(config, dir), content = json(config);
  if (composition && files['compose.yml']) files['compose.yml'] = fs.readFileSync(composition, 'utf8');
  for (const name of ['worker.compose.json', 'compose.yml', PRIVATE_BINDS_FILE]) if (!files[name]) fs.rmSync(path.join(dir, name), { force: true });
  for (const [name, value] of Object.entries(files)) replaceFile(path.join(dir, name), value);
  if (!config.workerId) replaceFile(path.join(dir, 'keyring.json'), content);
  replaceFile(path.join(dir, 'plan.json'), json(planFor(config)));
  replaceFile(path.join(dir, 'release.json'), json({ supabaseMigration: latestSupabaseMigration(), irreversibleMigrations: [], ...release, schemaVersion: 1, createdAt: new Date().toISOString(),
    configurationSha256: hash(JSON.stringify(config)), renderedSha256: Object.fromEntries(Object.entries(files).map(([name, value]) => [name, hash(value)])) }));
  replaceFile(path.join(dir, 'installation.json'), content);
}
/** @param {string} dir @returns {Release|undefined} */
export function readRelease(dir) {
  const file = path.join(dir, 'release.json');
  if (!fs.existsSync(file)) return undefined;
  assertPrivate(file);
  const release = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (release?.schemaVersion !== 1 || !Number.isInteger(release.sequence)) refuse('release-record');
  return release;
}

/** The result sealing key the registry derives from a control signing JWK (src/lib/keycustody/registry.ts derivedResultKey).
 * @param {string} raw @returns {string} base64url */
function legacyResultKey(raw) {
  const d = JSON.parse(raw).d;
  if (typeof d !== 'string' || d.length !== 43) refuse('ZENITH_CONTROL_SIGNING_JWK');
  return Buffer.from(hkdfSync('sha256', Buffer.from(d, 'base64url'), Buffer.alloc(0), 'zenith.runner.result-seal.v1', 32)).toString('base64url');
}

/**
 * Rotate every generated key (docs/platform/operations/KEY-CUSTODY.md, PROD-OPS-05). Each purpose gets a new current key and
 * keeps the old one decrypt-only (vault, Temporal, plan artifacts, results) or verify-only (control and OIDC signing).
 * Temporal and results move to their own roots, so later rotations no longer follow the vault or the signing key.
 * The installation id, images and every other field stay. Recreate api and worker together afterwards: Temporal payloads
 * and results need the client and the worker on one keyring. A joined worker re-joins from the rotated keyring.
 * @param {string} directory @returns {PreparedInstallation}
 */
export function rotateKeys(directory) {
  const dir = privateLocation(directory);
  const config = readPrepared(dir);
  if (config.workerId) refuse('worker-identity');
  if (fs.existsSync(path.join(dir, 'operation.json'))) refuse('operation-interrupted');
  const old = config.environment;
  /** @param {string} name @returns {unknown[]} */
  const history = (name) => old[name] ? JSON.parse(old[name]) : [];
  /** @param {string} raw */
  const publicJwk = (raw) => {
    const { d: _d, p: _p, q: _q, dp: _dp, dq: _dq, qi: _qi, ...pub } = JSON.parse(raw);
    return pub;
  };
  const tag = randomBytes(6).toString('hex');
  const control = generateKeyPairSync('ed25519');
  const oidc = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const environment = {
    ...old,
    ZENITH_SECRET_KEY: randomBytes(32).toString('hex'),
    ZENITH_VAULT_PREVIOUS_SECRET_KEYS: JSON.stringify([old.ZENITH_SECRET_KEY, ...history('ZENITH_VAULT_PREVIOUS_SECRET_KEYS')]),
    // Payloads written under the old root (dedicated, or the vault key's HKDF domain before the first rotation) stay readable.
    ZENITH_TEMPORAL_PAYLOAD_KEY: randomBytes(32).toString('hex'),
    ZENITH_TEMPORAL_PREVIOUS_SECRET_KEYS: JSON.stringify([old.ZENITH_TEMPORAL_PAYLOAD_KEY ?? old.ZENITH_SECRET_KEY, ...history('ZENITH_TEMPORAL_PREVIOUS_SECRET_KEYS')]),
    ZENITH_PLAN_ARTIFACT_KEY: randomBytes(32).toString('hex'),
    ZENITH_PLAN_ARTIFACT_PREVIOUS_KEYS: JSON.stringify([old.ZENITH_PLAN_ARTIFACT_KEY, ...history('ZENITH_PLAN_ARTIFACT_PREVIOUS_KEYS')]),
    // Results sealed before the first rotation used the key derived from the old control signing key.
    ZENITH_RUNNER_RESULT_KEY: randomBytes(32).toString('base64url'),
    ZENITH_RUNNER_RESULT_PREVIOUS_KEYS: JSON.stringify([old.ZENITH_RUNNER_RESULT_KEY ?? legacyResultKey(old.ZENITH_CONTROL_SIGNING_JWK), ...history('ZENITH_RUNNER_RESULT_PREVIOUS_KEYS')]),
    ZENITH_CONTROL_SIGNING_JWK: JSON.stringify({ ...control.privateKey.export({ format: 'jwk' }), kid: `control-${config.installationId}-${tag}`, alg: 'EdDSA' }),
    ZENITH_CONTROL_EXTRA_PUBLIC_JWKS: JSON.stringify([publicJwk(old.ZENITH_CONTROL_SIGNING_JWK), ...history('ZENITH_CONTROL_EXTRA_PUBLIC_JWKS')]),
    ZENITH_OIDC_SIGNING_JWK: JSON.stringify({ ...oidc.privateKey.export({ format: 'jwk' }), kid: `oidc-${config.installationId}-${tag}`, alg: 'RS256' }),
    ZENITH_OIDC_EXTRA_PUBLIC_JWKS: JSON.stringify([publicJwk(old.ZENITH_OIDC_SIGNING_JWK), ...history('ZENITH_OIDC_EXTRA_PUBLIC_JWKS')]),
  };
  /** @type {PreparedInstallation} */
  const result = { ...config, environment };
  validateInput(result, true);
  writeInstallation(dir, result, loadCredentials(config, dir), readRelease(dir) ?? { sequence: 1, kind: 'install' });
  return result;
}

/** A joined worker inherits the exact private authority, never new signing keys.
 * @param {PreparedInstallation} parent @param {string} workerId @returns {PreparedInstallation} */
export function joinedConfiguration(parent, workerId) {
  validateInput(parent, true);
  if (parent.workerId || !/^[a-f0-9]{24}$/.test(workerId) || workerId === parent.installationId) refuse('worker-identity');
  return { ...parent, workerId, images: { ...parent.images }, environment: { ...parent.environment }, source: { ...parent.source } };
}

/** The shared file remains beside its canonical installation and effective env.
 * @param {string} keyringFile @param {string} directory @returns {PreparedInstallation} */
export function prepareJoin(keyringFile, directory) {
  const file = privateLocation(keyringFile), dir = privateLocation(directory);
  if (path.basename(file) !== 'keyring.json') refuse('join-keyring');
  assertPrivate(file);
  const parent = readPrepared(path.dirname(file));
  if (fs.readFileSync(file, 'utf8') !== `${JSON.stringify(parent, null, 2)}\n`) refuse('join-keyring-drift');
  if (fs.existsSync(dir)) refuse('private-directory-already-exists');
  const config = joinedConfiguration(parent, randomBytes(12).toString('hex'));
  fs.mkdirSync(dir, { mode: 0o700, recursive: true });
  assertPrivate(dir, true);
  if (config.mode === 'disposable') {
    fs.mkdirSync(path.join(dir, 'temporal-tls'), { mode: 0o700 });
    for (const name of TEMPORAL_CLIENT_FILES) fs.copyFileSync(path.join(path.dirname(file), 'temporal-tls', name), path.join(dir, 'temporal-tls', name), fs.constants.COPYFILE_EXCL);
    for (const name of TEMPORAL_CLIENT_FILES) fs.chmodSync(path.join(dir, 'temporal-tls', name), 0o600);
  }
  writeInstallation(dir, config, loadCredentials(parent, path.dirname(file)), readRelease(path.dirname(file)) ?? { sequence: 1, kind: 'install' });
  return config;
}

/** Standalone extra worker on the parent's network, with its own named scratch.
 * @param {PreparedInstallation} config @param {string} directory */
export function joinComposition(config, directory) {
  if (!config.workerId) refuse('worker-identity');
  const name = `execution-worker-${config.workerId}`, volume = `worker-${config.workerId}`;
  const labels = { 'io.zenith.installation': config.installationId, 'io.zenith.worker': config.workerId };
  return { services: { [name]: {
    image: config.images.worker, user: '10001:10001', read_only: true, init: true,
    restart: 'unless-stopped', cap_drop: ['ALL'], security_opt: ['no-new-privileges:true'], labels,
    env_file: [{ path: path.join(privateLocation(directory), 'worker.env'), format: 'raw' }],
    volumes: [`${volume}:/var/lib/zenith`, ...(config.mode === 'disposable' ? TEMPORAL_CLIENT_FILES.map(name => `${path.join(privateLocation(directory), 'temporal-tls', name)}:/run/zenith-temporal/${name}:ro`) : credentialBinds(config, privateLocation(directory))['execution-worker'])],
    networks: ['installation', ...(config.temporalNetwork ? ['temporal'] : [])],
    tmpfs: ['/tmp:rw,nosuid,size=256m,uid=10001,gid=10001,mode=1770'],
    cpus: 1, mem_limit: '1g', pids_limit: 512, stop_grace_period: '11m',
    healthcheck: { test: ['CMD', 'node', '-e', "fetch('http://127.0.0.1:9464/readyz',{signal:AbortSignal.timeout(4000)}).then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"], interval: '15s', timeout: '5s', start_period: '60s', retries: 8 },
  } }, networks: { installation: { external: true, name: `${config.projectName}_installation` }, ...(config.temporalNetwork ? { temporal: { external: true, name: config.temporalNetwork } } : {}) }, volumes: { [volume]: { labels } } };
}

/** @param {PreparedInstallation} config */
export function planFor(config) {
  return { schemaVersion: 1, installationId: config.installationId, projectName: config.projectName, mode: config.mode,
    source: { head: config.source.head, contentSha256: config.source.contentSha256, dirty: config.source.dirty }, configurationSha256: hash(JSON.stringify(config)),
    services: config.workerId ? [`execution-worker-${config.workerId}`] : config.mode === 'production' ? ['api', 'execution-worker'] : ['api', 'execution-worker', 'temporal'],
    maintenance: config.workerId ? [] : ['platform-migrate'], workerReplicasPerProject: 1, additionalWorkerPreparationSupported: true, workerId: config.workerId, apiBinding: `127.0.0.1:${config.apiPort}`, siteOrigin: config.environment.NEXT_PUBLIC_SITE_URL, publishedEnginePorts: [],
    limits: { production: { cpu: 4, memoryGiB: 5 }, disposable: { cpu: 5, memoryGiB: 6 }, maintenanceAdditional: { cpu: 1, memoryGiB: 1 } },
    volumes: config.workerId ? [`worker-${config.workerId}`] : ['api-data', 'worker-data', ...(config.mode === 'disposable' ? ['temporal-data'] : [])],
    images: { api: config.images.api, worker: config.images.worker, migration: config.images.migration }, externalSupabaseRequired: true, fullyLocal: false, apiStartupApprovalRequired: true,
    networkValidated: false, productionReady: false,
    pendingAcceptance: ['image-build-and-baked-public-auth', 'supabase-migrations-and-sign-in', 'pooler-and-platform-tls', 'temporal-auth-and-recovery', 'api-browser-and-mcp-live', 'customer-agent-registration-and-real-execution', 'multiworker-concurrency-and-backup-restore'],
    cloudDispatch: config.environment.ZENITH_CLOUD_DISPATCH ?? 'off', agentAccess: environmentsFor(config, '/')['api.env'].ZENITH_AGENT_CONTROL === '1' ? 'on' : 'off',
    temporalAuthentication: config.mode === 'disposable' || usesClientCertificate(config) ? 'client-certificate' : 'api-key', githubApp: config.githubApp ? 'configured' : 'not-configured',
    mcpOAuthConfigured: Boolean(config.environment.ZENITH_AGENT_OAUTH_ISSUER),
  };
}

/** @param {string} directory @returns {PreparedInstallation} */
export function readPrepared(directory) {
  const dir = privateLocation(directory);
  assertPrivate(dir, true);
  assertPrivate(path.join(dir, 'installation.json'));
  const config = JSON.parse(fs.readFileSync(path.join(dir, 'installation.json'), 'utf8'));
  assertPreparedVersion(config);
  if (!/^[a-f0-9]{24}$/.test(config.installationId) || config.projectName !== `zenith-${config.installationId}`) refuse('installation-identity');
  validateInput(config, true);
  if (config.mode === 'disposable') assertTemporalTls(dir, config.workerId ? TEMPORAL_CLIENT_FILES : TEMPORAL_TLS_FILES);
  assertCredentials(config, dir);
  const release = readRelease(dir), recorded = release?.configurationSha256 === hash(JSON.stringify(config)) ? release.renderedSha256 ?? {} : {};
  for (const [name, expected] of Object.entries(renderedFiles(config, dir))) {
    const file = path.join(dir, name);
    // Releases before compose.yml was recorded have no copy and run the committed composition.
    if (name === 'compose.yml' && !release) continue;
    assertPrivate(file);
    const content = fs.readFileSync(file, 'utf8');
    if (content !== expected && hash(content) !== recorded[name]) refuse('effective-configuration-drift');
  }
  const linuxBinds = path.join(dir, LINUX_BINDS_FILE);
  if (fs.existsSync(linuxBinds)) {
    assertPrivate(linuxBinds);
    if (fs.readFileSync(linuxBinds, 'utf8') !== `${JSON.stringify(linuxPrivateBinds(config, dir).document, null, 2)}\n`) refuse('effective-configuration-drift');
  }
  return config;
}
/** Safe argv, with no secret values; no startup/cleanup commands.
 * @param {PreparedInstallation} config @param {string} directory */
export function composeArgs(config, directory) {
  const linuxBinds = path.join(privateLocation(directory), LINUX_BINDS_FILE);
  const staged = fs.existsSync(linuxBinds) ? ['-f', linuxBinds] : [];
  if (config.workerId) return ['compose', '--project-name', config.projectName, '--env-file', path.join(privateLocation(directory), 'compose.env'), '-f', path.join(privateLocation(directory), 'worker.compose.json'), ...staged];
  const dir = privateLocation(directory), recorded = path.join(dir, 'compose.yml');
  return ['compose', '--project-name', config.projectName, '--env-file', path.join(dir, 'compose.env'), '-f', config.mode === 'production' && fs.existsSync(recorded) ? recorded : compose,
    ...(config.mode === 'production' && hasBinds(config) ? ['-f', path.join(dir, PRIVATE_BINDS_FILE)] : []), ...(config.mode === 'disposable' ? ['-f', overlay] : []), ...staged];
}

export const PRIVATE_BINDS_FILE = 'private-binds.compose.json';
/** @param {PreparedInstallation} config */
const hasBinds = config => Boolean(Object.keys(credentialDirectories(config)).length || config.temporalNetwork || config.temporalClientDirectory);
/** Production credential mounts and the optional existing Temporal network, as a Compose override.
 * @param {PreparedInstallation} config @param {string} dir */
function privateBinds(config, dir) {
  const services = Object.fromEntries(Object.entries(credentialBinds(config, dir)).filter(([name, volumes]) => volumes.length || config.temporalNetwork && name !== 'platform-migrate')
    .map(([name, volumes]) => [name, { ...(volumes.length ? { volumes } : {}), ...(config.temporalNetwork && name !== 'platform-migrate' ? { networks: ['temporal'] } : {}) }]));
  return { services, ...(config.temporalNetwork ? { networks: { temporal: { external: true, name: config.temporalNetwork } } } : {}) };
}
export const LINUX_BINDS_FILE = 'linux-private-binds.compose.json';
/** Private binds on native Linux. Compose bind mounts keep the host owner and mode, so a container
 * user other than the operator cannot read a 0600 private file (Docker Desktop maps ownership).
 * The override remaps each private bind target to a 0400 copy owned by its consuming uid; Compose
 * merges service volumes by target path. Empty without private binds and on other platforms.
 * @param {PreparedInstallation} config @param {string} directory */
export function linuxPrivateBinds(config, directory, platform = process.platform) {
  const dir = privateLocation(directory), stageRoot = path.join(dir, 'staged');
  /** @type {Record<string, { user?: string, volumes?: unknown[] }>} */
  let services;
  if (config.workerId) services = joinComposition(config, dir).services;
  else if (config.mode === 'production') {
    const users = { api: '1001:1001', 'execution-worker': '10001:10001', 'temporal-provision': '1001:1001', 'platform-migrate': '1001:1001' };
    services = Object.fromEntries(Object.entries(credentialBinds(config, dir)).map(([name, volumes]) => [name, { user: users[/** @type {keyof typeof users} */ (name)], volumes }]));
  } else {
    const base = load(fs.readFileSync(compose, 'utf8')), engines = load(fs.readFileSync(overlay, 'utf8'));
    services = Object.fromEntries(Object.entries(engines.services).filter(([, service]) => service.volumes).map(([name, service]) => [name, {
      user: service.user ?? base.services[name]?.user,
      volumes: service.volumes.map(mount => mount.replace('${ZENITH_PRIVATE_DIR:?prepare private configuration}', dir)) }]));
  }
  const staged = stagedComposition({ services }, { privateRoot: dir, stageRoot, platform,
    directories: Object.fromEntries(Object.entries(credentialDirectories(config)).map(([name, files]) => [path.join(dir, name), files])) });
  const document = { services: Object.fromEntries(Object.entries(staged.document.services).flatMap(([name, service]) => {
    const volumes = (service.volumes ?? []).filter(mount => typeof mount === 'string' && mount.startsWith(stageRoot + path.sep));
    return volumes.length ? [[name, { volumes }]] : [];
  })) };
  return { document, copies: staged.copies };
}
/** Write the per-uid copies and the Compose override (native Linux only).
 * @param {PreparedInstallation} config @param {string} directory @param {(args:string[])=>number|null} run */
export function stageLinuxBinds(config, directory, run = args => spawnSync('docker', args, { stdio: 'ignore', timeout: 300_000 }).status) {
  const { document, copies } = linuxPrivateBinds(config, directory);
  const dir = privateLocation(directory);
  if (!copies.length) { fs.rmSync(path.join(dir, LINUX_BINDS_FILE), { force: true }); return { schemaVersion: 1, kind: 'linux-private-binds', staged: 0 }; }
  const stageRoot = path.join(dir, 'staged');
  fs.mkdirSync(stageRoot, { mode: 0o700, recursive: true }); assertPrivate(stageRoot, true);
  const image = config.mode === 'production' ? config.workerId ? config.images.worker : config.images.api : load(fs.readFileSync(overlay, 'utf8')).services.temporal.image;
  if (run(stagingArguments(copies, { stageRoot, image, labels: { 'io.zenith.installation': config.installationId } })) !== 0) refuse('linux-private-binds');
  replaceFile(path.join(dir, LINUX_BINDS_FILE), json(document));
  return { schemaVersion: 1, kind: 'linux-private-binds', staged: copies.length };
}
/** Compose interpolation must use validated private settings, not shell overrides.
 * @param {Record<string,string|undefined>} environment @returns {Record<string,string|undefined>} */
export function composeEnvironment(environment = process.env) {
  const result = { ...environment };
  for (const key of ['ZENITH_INSTALLATION_ID', 'ZENITH_PRIVATE_DIR', 'ZENITH_API_PORT', 'ZENITH_API_IMAGE', 'ZENITH_WORKER_IMAGE', 'ZENITH_MIGRATION_IMAGE']) delete result[key];
  return result;
}
/** @param {PreparedInstallation} config @param {string} directory */
export function checkCompose(config, directory) {
  const result = spawnSync('docker', [...composeArgs(config, directory), 'config', '--quiet'], { cwd: root, env: composeEnvironment(), encoding: 'utf8', timeout: 30_000 });
  if (result.status !== 0) refuse('compose-config'); // Never emit stderr; Compose can expand secrets.
  return { schemaVersion: 1, kind: 'configuration-only', configurationSha256: hash(JSON.stringify(config)), composeConfigValid: true, servicesStarted: false };
}

/** Read-only real endpoint checks. Results contain trusted IDs, never bodies/errors.
 * @param {PreparedInstallation} config @param {typeof fetch} fetcher */
export async function probeReadiness(config, fetcher = fetch) {
  const origin = config.environment.NEXT_PUBLIC_SITE_URL;
  /** @type {Record<string,string>} */ const checks = {};
  const probe = async (/** @type {string} */ id, /** @type {string} */ endpoint, /** @type {(response:Response)=>Promise<boolean>} */ accept, /** @type {RequestRedirect} */ redirect = 'error') => {
    try {
      const response = await fetcher(`${origin}${endpoint}`, { redirect, signal: AbortSignal.timeout(5000), headers: { accept: 'application/json' } });
      checks[id] = await accept(response) ? 'passed' : 'failed';
    } catch { checks[id] = 'failed'; }
  };
  await probe('api-configured', '/api/me', async r => r.ok && (await r.json()).configured === true);
  await probe('browser-login-http', '/login', async r => r.ok && (r.headers.get('content-type') ?? '').includes('text/html'));
  // A redirect that leaves the configured origin breaks sign-in behind a proxy even when every page loads.
  const toLogin = async (/** @type {Response} */ r) => {
    if (r.status < 300 || r.status > 399) return false;
    const target = new URL(r.headers.get('location') ?? '', `${origin}/`);
    return target.origin === origin && target.pathname === '/login';
  };
  await probe('origin-readyz', '/api/readyz', async r => r.ok && (await r.json()).status === 'ready');
  await probe('login-redirect', '/overview', toLogin, 'manual');
  await probe('auth-callback', '/auth/callback?error=access_denied', toLogin, 'manual');
  if (environmentsFor(config, '/')['api.env'].ZENITH_AGENT_CONTROL !== '1') {
    await probe('mcp-bearer-boundary', '/api/agent/v3/mcp', async r => r.status >= 400);
    if (checks['mcp-bearer-boundary'] === 'passed') checks['mcp-bearer-boundary'] = 'not-enabled';
  } else await probe('mcp-bearer-boundary', '/api/agent/v3/mcp', async r => r.status === 401 && (r.headers.get('www-authenticate') ?? '').includes(`Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource/api/agent/v3/mcp"`));
  if (config.environment.ZENITH_AGENT_OAUTH_ISSUER) {
    await probe('mcp-oauth-metadata', '/api/agent/v3/mcp?metadata=oauth-protected-resource', async r => {
      if (!r.ok) return false;
      const body = await r.json();
      return body.resource === `${origin}/api/agent/v3/mcp` && body.authorization_servers?.length === 1 && body.authorization_servers[0] === config.environment.ZENITH_AGENT_OAUTH_ISSUER;
    });
  } else checks['mcp-oauth-metadata'] = 'not-configured';
  return { schemaVersion: 1, kind: 'http-readiness-only', configurationSha256: hash(JSON.stringify(config)), checks,
    ready: Object.values(checks).every(status => status === 'passed' || status === 'not-configured' || status === 'not-enabled'),
    authenticatedAcceptance: false, browserInteractiveAcceptance: false, productionReady: false };
}

/** @param {string[]} args */
async function main(args) {
  const [command, directory, inputFile] = args;
  const print = (/** @type {unknown} */ value) => { process.stdout.write(`${JSON.stringify(value)}\n`); };
  const readInput = () => {
    if (!inputFile) refuse('input-file');
    privateLocation(inputFile); assertPrivate(inputFile);
    return JSON.parse(fs.readFileSync(inputFile, 'utf8'));
  };
  if (command === 'host-check') return print((await import('./host-check.mjs')).hostCheck(args.slice(1)));
  if (command === 'caddy') return print((await import('./caddy.mjs')).caddyCommand(args.slice(1)));
  if (command === 'prepare' && directory === '--join') {
    if (args.length !== 4) refuse('usage');
    return print(planFor(prepareJoin(args[2], args[3])));
  }
  if (!directory || args.length > 3) refuse('usage');
  if (command === 'prepare') return print(planFor(prepare(readInput(), directory)));
  if (command === 'upgrade') return print(await (await import('./operations.mjs')).upgrade(directory, readInput()));
  if (inputFile) refuse('usage');
  if (command === 'rotate') return print(planFor(rotateKeys(directory)));
  if (command === 'rollback') return print(await (await import('./operations.mjs')).rollback(directory));
  if (command === 'start') return print(await (await import('./operations.mjs')).startInstallation(directory));
  if (command === 'readiness') {
    const result = await (await import('./operations.mjs')).installationReadiness(directory);
    print(result);
    if (!result.ready) process.exitCode = 1;
    return;
  }
  const config = readPrepared(directory);
  if (command === 'preflight') print(planFor(config));
  else if (command === 'compose-check') print(checkCompose(config, directory));
  else if (command === 'compose-args') print(composeArgs(config, directory));
  else if (command === 'stage-linux-binds') print(stageLinuxBinds(config, directory));
  else refuse('usage');
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch(error => {
    // An operation report holds only fixed identifiers, release numbers and image digests.
    if (error?.report) process.stdout.write(`${JSON.stringify(error.report)}\n`);
    // Filesystem, JSON and provider failures may contain credentials or paths.
    const id = error instanceof Error && /^installation:[A-Za-z0-9._-]+$/.test(error.message) ? error.message : 'installation:preparation-failed';
    process.stderr.write(`${id}\n`);
    process.exitCode = 1;
  });
}
