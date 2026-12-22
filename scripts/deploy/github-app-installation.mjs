// Public IDs in configuration, never credential bytes. The four fixed native-Linux
// host files are operator-provisioned after prepare. The API and worker have
// different UIDs; the worker does not receive the web OAuth or webhook secrets.
import fs from 'node:fs';
import path from 'node:path';

/** @typedef {{appId:string, clientId:string}} InstallerGithubApp */
export const GITHUB_MOUNT_FILE = 'github-app.compose.json';
const HOST_DIR = 'github-app-files';
const TARGET = '/run/zenith-github';
const refused = () => { throw new Error('installation:github-app-file-custody'); };
/** @type {Record<'api'|'worker',{uid:number,files:[string,string,number,number][]}>} */
const roles = {
  api: { uid: 1001, files: [
    ['api-app.pem', 'app-key.pem', 1, 65536],
    ['api-client-secret', 'client-secret', 1, 65536],
    ['api-webhook-secret', 'webhook-secret', 32, 4096],
  ] },
  worker: { uid: 10001, files: [['worker-app.pem', 'app-key.pem', 1, 65536]] },
};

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

/** Fixed file binds (not the whole host directory). A service-owned tmpfs parent
 * satisfies the runtime's 0700 webhook-directory custody check. Compose must not
 * create a missing file's path on the host. No migration or unrelated services.
 * @param {string} dir @param {string} [workerId] */
export function githubAppComposition(dir, workerId) {
  /** @param {'api'|'worker'} role */
  const mounts = role => {
    const { uid, files } = roles[role];
    return {
      tmpfs: [`${TARGET}:rw,noexec,nosuid,nodev,size=64k,uid=${uid},gid=${uid},mode=0700`],
      volumes: files.map(([host, name]) => ({ type: 'bind', source: path.join(dir, HOST_DIR, host),
        target: TARGET + '/' + name, read_only: true, bind: { create_host_path: false } })),
    };
  };
  return { services: workerId ? { [`execution-worker-${workerId}`]: mounts('worker') }
    : { api: mounts('api'), 'execution-worker': mounts('worker') } };
}

/** Metadata only: never open, copy, print, hash or parse a credential. Check the
 * native Docker host, not a remote daemon. The parent installer already checks
 * that its private path has no symlink components. Errors carry no host paths.
 * @param {string} dir @param {boolean} workerOnly @param {(p:string)=>import('node:fs').Stats} statAt */
export function assertGithubAppFiles(dir, workerOnly, statAt = p => fs.lstatSync(p)) {
  try {
    if (process.platform !== 'linux') refused();
    const owner = process.getuid?.();
    if (owner === undefined || !path.isAbsolute(dir) || path.normalize(dir) !== dir) refused();
    for (let p = dir; ; p = path.dirname(p)) {
      const ancestor = statAt(p);
      const trustedSticky = ancestor.uid === 0 && (ancestor.mode & 0o1000) !== 0;
      if (!ancestor.isDirectory() || ![0, owner].includes(ancestor.uid) || ((ancestor.mode & 0o022) !== 0 && !trustedSticky)) refused();
      if (p === dir && (ancestor.uid !== owner || (ancestor.mode & 0o7777) !== 0o700)) refused();
      if (p === path.dirname(p)) break;
    }
    const root = path.join(dir, HOST_DIR);
    const parent = statAt(root);
    if (!parent.isDirectory() || parent.uid !== owner || (parent.mode & 0o7777) !== 0o700) refused();
    for (const role of workerOnly ? [roles.worker] : [roles.api, roles.worker]) {
      for (const [host, , min, max] of role.files) {
        const file = statAt(path.join(root, host));
        if (!file.isFile() || file.nlink !== 1 || file.uid !== role.uid || ![0o400, 0o600].includes(file.mode & 0o7777)
          || file.size < min || file.size > max) refused();
      }
    }
  } catch { refused(); }
}
