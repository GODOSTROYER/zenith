// Public IDs in configuration, never credential bytes. The four fixed native-Linux
// host files are operator-provisioned after prepare. The API and worker have
// different UIDs; the worker does not receive the web OAuth or webhook secrets.
import fs from 'node:fs';
import path from 'node:path';
import { assertServiceFiles, serviceFileComposition } from './private-service-files.mjs';

/** @typedef {{appId:string, clientId:string}} InstallerGithubApp */
export const GITHUB_MOUNT_FILE = 'github-app.compose.json';
const HOST_DIR = 'github-app-files';
const TARGET = '/run/zenith-github';
/** @type {import('./private-service-files.mjs').ServiceFileRoles} */
const roles = {
  api: { uid: 1001, files: [
    ['api-app.pem', 'app-key.pem', 1, 65536],
    ['api-client-secret', 'client-secret', 1, 65536],
    ['api-webhook-secret', 'webhook-secret', 32, 4096],
  ] },
  worker: { uid: 10001, files: [['worker-app.pem', 'app-key.pem', 1, 65536]] },
};

const layout = { hostDir: HOST_DIR, target: TARGET, error: 'installation:github-app-file-custody', roles };

/** @param {unknown} value @param {string} mode */
export function validateGithubApp(value, mode) {
  if (value === undefined) return;
  const app = /** @type {InstallerGithubApp} */ (value);
  if (mode !== 'production' || !app || typeof app !== 'object' || Array.isArray(app)
    || Object.keys(app).sort().join() !== 'appId,clientId' || typeof app.appId !== 'string' || !/^[1-9]\d{0,15}$/.test(app.appId)
    || !Number.isSafeInteger(Number(app.appId)) || typeof app.clientId !== 'string' || !/^(?:Iv1\.|Iv23)[A-Za-z0-9]{1,80}$/.test(app.clientId))
    throw new Error('installation:github-app-input');
}

/** @param {InstallerGithubApp|undefined} app @param {'api'|'worker'} role @param {string} origin @returns {Record<string,string>} */
export function githubAppEnvironment(app, role, origin) {
  if (!app) return {};
  const common = { ZENITH_GITHUB_APP_ID: app.appId, ZENITH_GITHUB_APP_PRIVATE_KEY_FILE: TARGET + '/app-key.pem' };
  return role === 'worker' ? common : { ...common, ZENITH_GITHUB_APP_CLIENT_ID: app.clientId, ZENITH_PLATFORM_ORIGIN: origin,
    ZENITH_GITHUB_APP_CLIENT_SECRET_FILE: TARGET + '/client-secret', ZENITH_GITHUB_APP_WEBHOOK_SECRET_FILE: TARGET + '/webhook-secret' };
}

/** @param {string} dir */
export function createGithubAppDirectory(dir) {
  fs.mkdirSync(path.join(dir, HOST_DIR), { mode: 0o700 });
}

/** @param {string} dir @param {string} [workerId] */
export function githubAppComposition(dir, workerId) {
  return serviceFileComposition(dir, layout, workerId);
}

/** @param {string} dir @param {boolean} workerOnly @param {(p:string)=>import('node:fs').Stats} [statAt] */
export function assertGithubAppFiles(dir, workerOnly, statAt) {
  assertServiceFiles(dir, workerOnly, layout, statAt);
}
