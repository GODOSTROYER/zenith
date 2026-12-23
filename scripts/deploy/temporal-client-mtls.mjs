// Opt-in client identity mounts for an *existing*, separately operated Temporal service.
// Preparation does not issue a CA, copy keys, start Temporal, or grant access to a namespace.
import fs from 'node:fs';
import path from 'node:path';
import { assertServiceFiles, serviceFileComposition } from './private-service-files.mjs';

export const TEMPORAL_MTLS_MOUNT_FILE = 'temporal-client-mtls.compose.json';
const hostDir = 'temporal-client-files';
const target = '/run/zenith-temporal-client';
// Same upper bound the Temporal SDK adapter accepts. Preflight inspects metadata only.
const maxBytes = 1024 * 1024;
/** @param {'api'|'worker'} role @returns {[string,string,number,number][]} */
const files = role => ['ca.crt', 'client.crt', 'client.key'].map(name => [role + '-' + name, name, 1, maxBytes]);
const layout = { hostDir, target, error: 'installation:temporal-mtls-file-custody', roles: {
  api: { uid: 1001, files: files('api') }, worker: { uid: 10001, files: files('worker') },
} };

export const temporalMtlsEnvironment = Object.freeze({
  ZENITH_TEMPORAL_TLS_CA_FILE: target + '/ca.crt',
  ZENITH_TEMPORAL_TLS_CERT_FILE: target + '/client.crt',
  ZENITH_TEMPORAL_TLS_KEY_FILE: target + '/client.key',
});

/** @param {string} dir */
export function createTemporalMtlsDirectory(dir) {
  fs.mkdirSync(path.join(dir, hostDir), { mode: 0o700 });
}
/** @param {string} dir @param {string} [workerId] */
export function temporalMtlsComposition(dir, workerId) {
  return serviceFileComposition(dir, layout, workerId);
}
/** @param {string} dir @param {boolean} workerOnly @param {(p:string)=>import('node:fs').Stats} [statAt] */
export function assertTemporalMtlsFiles(dir, workerOnly, statAt) {
  assertServiceFiles(dir, workerOnly, layout, statAt);
}
