/**
 * Operator credential files of a production installation: the Temporal client certificate, the GitHub App secrets and the
 * database CA (Supabase signs its database certificates with its own root, which no container trusts by default).
 * The input names host files; preparation checks and copies them, and only container paths enter the configuration.
 * Each consuming service has its own directory, so a service never receives a file it does not use.
 * The exception is `temporalClientDirectory`: deploy/temporal/certs.sh already issues one directory per service, owned by
 * that service's user, and renews it in place. Those directories are mounted where they are.
 */
import fs from 'node:fs';
import path from 'node:path';
import { X509Certificate, createPrivateKey } from 'node:crypto';
import { assertPrivate, privateLocation, refuse, replaceFile } from './private-files.mjs';

/** @typedef {{appId:string, clientId:string, privateKeyFile?:string, clientSecretFile?:string, webhookSecretFile?:string}} GithubAppInput */
/** @typedef {{mode:string, workerId?:string, environment:Record<string,string>, githubApp?:GithubAppInput, temporalNetwork?:string, databaseCaFile?:string, temporalClientDirectory?:string}} CredentialConfig */
export const TEMPORAL_CLIENT_FILES = Object.freeze(['ca.crt', 'client.crt', 'client.key']);
/** Host file in the input; container path in the prepared configuration. */
export const TEMPORAL_TLS_PATHS = Object.freeze({ ZENITH_TEMPORAL_TLS_CA_FILE: '/run/zenith-temporal/ca.crt',
  ZENITH_TEMPORAL_TLS_CERT_FILE: '/run/zenith-temporal/client.crt', ZENITH_TEMPORAL_TLS_KEY_FILE: '/run/zenith-temporal/client.key' });
export const DATABASE_CA_PATH = '/run/zenith-database/ca.crt';
/** The container user that reads each per-service directory. */
export const TEMPORAL_CLIENT_UIDS = Object.freeze({ api: 1001, worker: 10001 });
const GITHUB_FILES = Object.freeze(['privateKeyFile', 'clientSecretFile', 'webhookSecretFile']);

/** @param {CredentialConfig} config */
export const usesClientCertificate = config => Boolean(config.environment?.ZENITH_TEMPORAL_TLS_CERT_FILE);

/** @param {unknown} app @param {boolean} prepared */
export function validateGithubApp(app, prepared) {
  if (app === undefined) return;
  const expected = ['appId', 'clientId', ...(prepared ? [] : GITHUB_FILES)];
  if (!app || typeof app !== 'object' || Array.isArray(app) || Object.keys(app).sort().join() !== [...expected].sort().join()) refuse('githubApp');
  const value = /** @type {Record<string, unknown>} */ (app);
  if (typeof value.appId !== 'string' || !/^[1-9]\d{0,15}$/.test(value.appId)) refuse('githubApp.appId');
  if (typeof value.clientId !== 'string' || !/^[A-Za-z0-9._-]{1,100}$/.test(value.clientId)) refuse('githubApp.clientId');
  if (!prepared) for (const field of GITHUB_FILES) if (typeof value[field] !== 'string' || !path.isAbsolute(value[field])) refuse(`githubApp.${field}`);
}

/** The private directories one configuration needs and the exact files in each.
 * @param {CredentialConfig} config @returns {Record<string, string[]>} */
export function credentialDirectories(config) {
  if (config.mode !== 'production') return {};
  return { ...(config.databaseCaFile ? { 'database-ca': ['ca.crt'] } : {}), ...(usesClientCertificate(config) && !config.temporalClientDirectory ? { 'temporal-tls': [...TEMPORAL_CLIENT_FILES] } : {}),
    ...(config.githubApp ? { ...(config.workerId ? {} : { 'github/api': ['app-key.pem', 'client-secret'], 'github/webhook': ['webhook-secret'] }), 'github/worker': ['app-key.pem'] } : {}) };
}

/** Production bind mounts per service. The provisioner only authenticates to Temporal, as the API's user.
 * @param {CredentialConfig} config @param {string} dir @returns {Record<string, string[]>} */
export function credentialBinds(config, dir) {
  const directories = credentialDirectories(config);
  const bind = (/** @type {string} */ name, /** @type {string} */ target) => directories[name] ? [`${path.join(dir, name)}:${target}:ro`] : [];
  const temporal = (/** @type {keyof typeof TEMPORAL_CLIENT_UIDS} */ service) => config.temporalClientDirectory ? [`${path.join(config.temporalClientDirectory, service)}:/run/zenith-temporal:ro`] : bind('temporal-tls', '/run/zenith-temporal');
  const database = bind('database-ca', '/run/zenith-database');
  return { api: [...database, ...temporal('api'), ...bind('github/api', '/run/zenith-github/app'), ...bind('github/webhook', '/run/zenith-github/webhook')],
    'execution-worker': [...database, ...temporal('worker'), ...bind('github/worker', '/run/zenith-github/app')], 'temporal-provision': temporal('api'), 'platform-migrate': database };
}

/** @param {CredentialConfig} config @param {'api'|'worker'} service @returns {Record<string,string>} */
export function githubEnvironment(config, service) {
  if (!config.githubApp) return {};
  const shared = { ZENITH_GITHUB_APP_ID: config.githubApp.appId, ZENITH_GITHUB_APP_PRIVATE_KEY_FILE: '/run/zenith-github/app/app-key.pem' };
  return service === 'worker' ? shared : { ...shared, ZENITH_GITHUB_APP_CLIENT_ID: config.githubApp.clientId,
    ZENITH_GITHUB_APP_CLIENT_SECRET_FILE: '/run/zenith-github/app/client-secret', ZENITH_GITHUB_APP_WEBHOOK_SECRET_FILE: '/run/zenith-github/webhook/webhook-secret' };
}

/** @param {string} location @param {string} field */
function readPrivate(location, field) {
  const file = privateLocation(location);
  if (!fs.existsSync(file)) refuse(field);
  assertPrivate(file);
  const stat = fs.statSync(file);
  if (stat.nlink !== 1 || stat.size < 1 || stat.size > 64 * 1024) refuse(field);
  return fs.readFileSync(file);
}
/** @param {Buffer} value @param {number} minimum @param {number} maximum */
const printable = (value, minimum, maximum) => new RegExp(`^[\\x21-\\x7e]{${minimum},${maximum}}[\\r\\n]*$`).test(value.toString('latin1'));

/** Read and check the host files an input names. Nothing is written.
 * @param {CredentialConfig} input @returns {Map<string, Buffer>} private relative path to content */
export function readInputCredentials(input) {
  /** @type {Map<string, Buffer>} */ const files = new Map();
  if (input.databaseCaFile) {
    const ca = readPrivate(input.databaseCaFile, 'databaseCaFile');
    try {
      const blocks = ca.toString('utf8').match(/-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g) ?? [];
      if (!blocks.length || !blocks.every(block => new X509Certificate(block).ca)) throw new Error();
    } catch { refuse('databaseCaFile'); }
    files.set('database-ca/ca.crt', ca);
  }
  if (input.temporalClientDirectory) assertTemporalClients(input.temporalClientDirectory);
  else if (input.mode === 'production' && usesClientCertificate(input)) {
    const [ca, cert, key] = Object.keys(TEMPORAL_TLS_PATHS).map(field => readPrivate(input.environment[field], field));
    try { new X509Certificate(ca); } catch { refuse('ZENITH_TEMPORAL_TLS_CA_FILE'); }
    assertClientCertificate(cert, key);
    TEMPORAL_CLIENT_FILES.forEach((name, index) => files.set(`temporal-tls/${name}`, [ca, cert, key][index]));
  }
  if (input.githubApp) {
    const [key, client, webhook] = GITHUB_FILES.map(field => readPrivate(/** @type {any} */ (input.githubApp)[field], `githubApp.${field}`));
    try {
      const parsed = createPrivateKey(key);
      if (parsed.asymmetricKeyType !== 'rsa' || (parsed.asymmetricKeyDetails?.modulusLength ?? 0) < 2048) throw new Error();
    } catch { refuse('githubApp.privateKeyFile'); }
    if (!printable(client, 16, 1024)) refuse('githubApp.clientSecretFile');
    if (!printable(webhook, 32, 4000)) refuse('githubApp.webhookSecretFile');
    for (const [name, content] of /** @type {const} */ ([['api/app-key.pem', key], ['worker/app-key.pem', key], ['api/client-secret', client], ['webhook/webhook-secret', webhook]])) files.set(`github/${name}`, content);
  }
  return files;
}
/** The leaf must match its key and be inside its validity period. @param {Buffer} cert @param {Buffer} key */
export function assertClientCertificate(cert, key) {
  /** @type {X509Certificate} */ let leaf;
  try { leaf = new X509Certificate(cert); } catch { return refuse('ZENITH_TEMPORAL_TLS_CERT_FILE'); }
  try { if (!leaf.checkPrivateKey(createPrivateKey(key))) throw new Error(); } catch { refuse('ZENITH_TEMPORAL_TLS_KEY_FILE'); }
  if (Date.now() < Date.parse(leaf.validFrom) || Date.now() >= Date.parse(leaf.validTo)) refuse('temporal-client-certificate-expired');
}

/** Each service's directory holds a current pair that its own user, and nobody else, can read. @param {string} location */
export function assertTemporalClients(location) {
  const base = privateLocation(location);
  for (const [service, uid] of Object.entries(TEMPORAL_CLIENT_UIDS)) {
    /** @type {Buffer[]} */ let files;
    try {
      const at = path.join(base, service);
      files = ['', ...TEMPORAL_CLIENT_FILES].map(name => {
        const file = path.join(at, name), stat = fs.lstatSync(file);
        if (!(name ? stat.isFile() : stat.isDirectory()) || stat.uid !== uid || (stat.mode & 0o077) !== 0) throw new Error();
        return name ? fs.readFileSync(file) : Buffer.alloc(0);
      });
      new X509Certificate(files[1]);
    } catch { return refuse('temporalClientDirectory'); }
    assertClientCertificate(files[2], files[3]);
  }
}
/** The Temporal client certificate a configuration will use, checked before anything starts.
 * @param {CredentialConfig} config @param {Map<string, Buffer>} credentials */
export function assertTemporalCredentials(config, credentials) {
  if (config.temporalClientDirectory) assertTemporalClients(config.temporalClientDirectory);
  else if (usesClientCertificate(config)) assertClientCertificate(/** @type {Buffer} */ (credentials.get('temporal-tls/client.crt')), /** @type {Buffer} */ (credentials.get('temporal-tls/client.key')));
}

/** @param {CredentialConfig} config @returns {string[]} */
const credentialPaths = config => Object.entries(credentialDirectories(config)).flatMap(([directory, names]) => names.map(name => `${directory}/${name}`));
/** @param {CredentialConfig} config @param {string} dir */
export function assertCredentials(config, dir) {
  for (const [directory, names] of Object.entries(credentialDirectories(config))) {
    assertPrivate(path.join(dir, directory), true);
    if (fs.readdirSync(path.join(dir, directory)).sort().join() !== [...names].sort().join()) refuse('credential-files');
    for (const name of names) assertPrivate(path.join(dir, directory, name));
  }
}
/** @param {CredentialConfig} config @param {string} dir @returns {Map<string, Buffer>} */
export function loadCredentials(config, dir) {
  return new Map(credentialPaths(config).map(file => [file, fs.readFileSync(path.join(dir, file))]));
}
/** Write the exact files this configuration uses and remove ones it no longer does.
 * @param {CredentialConfig} config @param {string} dir @param {Map<string, Buffer>} credentials */
export function writeCredentials(config, dir, credentials) {
  if (config.mode !== 'production') return;
  const directories = credentialDirectories(config);
  for (const name of ['database-ca', 'temporal-tls', 'github/api', 'github/webhook', 'github/worker']) if (!directories[name]) fs.rmSync(path.join(dir, name), { recursive: true, force: true });
  if (!config.githubApp) fs.rmSync(path.join(dir, 'github'), { recursive: true, force: true });
  for (const file of credentialPaths(config)) {
    const content = credentials.get(file);
    if (!content) refuse('credential-files');
    fs.mkdirSync(path.join(dir, path.dirname(file)), { mode: 0o700, recursive: true });
    replaceFile(path.join(dir, file), /** @type {Buffer} */ (content));
  }
}
