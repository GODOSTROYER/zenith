/** Private-file custody shared by the installer commands. Errors carry fixed identifiers, never paths or contents. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const hash = (/** @type {string|Buffer} */ value) => createHash('sha256').update(value).digest('hex');
/** @param {string} id @returns {never} */
export function refuse(id) { throw new Error(`installation:${id}`); }

/** @param {string} location */
export function privateLocation(location) {
  const resolved = path.resolve(location);
  if (!/^[A-Za-z0-9_./-]+$/.test(resolved) || resolved === root || resolved.startsWith(`${root}${path.sep}`)) refuse('private-directory-outside-source');
  // Check every existing component, including inputs and reopened installations.
  // A lexical outside-source path may otherwise alias a file inside COPY's context.
  for (let component = resolved; component !== path.dirname(component); component = path.dirname(component)) {
    try {
      if (fs.lstatSync(component).isSymbolicLink()) refuse('private-path-symlink');
    } catch (error) {
      if (!(error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT')) throw error;
    }
  }
  return resolved;
}
/** @param {string} location @param {boolean} directory */
export function assertPrivate(location, directory = false) {
  const stat = fs.lstatSync(location);
  if (stat.isSymbolicLink() || (directory ? !stat.isDirectory() : !stat.isFile())
    || (stat.mode & 0o077) !== 0 || stat.uid !== process.getuid?.()) refuse('private-permissions');
}
/** @param {string} location @param {unknown} value */
export function writeJson(location, value) { fs.writeFileSync(location, json(value), { mode: 0o600, flag: 'wx' }); }
/** @param {unknown} value */
export const json = value => `${JSON.stringify(value, null, 2)}\n`;
/** Replace a private file in one rename, never through a partly written file.
 * @param {string} location @param {string|Buffer} content */
export function replaceFile(location, content) {
  const next = `${location}.next`;
  fs.rmSync(next, { force: true });
  fs.writeFileSync(next, content, { mode: 0o600, flag: 'wx' });
  fs.renameSync(next, location);
}
