// Native, local Docker file binds used by the GitHub App and production Temporal client.
import fs from 'node:fs';
import path from 'node:path';

/** @typedef {Record<'api'|'worker',{uid:number,files:[string,string,number,number][]}>} ServiceFileRoles */
/** @typedef {{hostDir:string,target:string,error:string,roles:ServiceFileRoles}} PrivateFileLayout */

/** Fixed file binds (not the whole host directory). A service-owned tmpfs parent
 * gives each service a private parent and satisfies the webhook directory contract. Compose must not
 * create a missing file's path on the host. No migration or unrelated services.
 * @param {string} dir @param {PrivateFileLayout} layout @param {string} [workerId] */
export function serviceFileComposition(dir, { roles, hostDir: HOST_DIR, target: TARGET }, workerId) {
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
 * @param {string} dir @param {boolean} workerOnly @param {PrivateFileLayout} layout @param {(p:string)=>import('node:fs').Stats} statAt */
export function assertServiceFiles(dir, workerOnly, { roles, hostDir: HOST_DIR, error }, statAt = p => fs.lstatSync(p)) {
  const refused = () => { throw new Error(error); };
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
