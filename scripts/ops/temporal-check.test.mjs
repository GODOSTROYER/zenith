import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import http2 from 'node:http2';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { exitCodeFor, namespaceVerdict, probe, refusalVerdict, smokeVerdict } from './temporal-check.mjs';

const certs = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../deploy/temporal/certs.sh');
let dir, server, silent, port, silentPort;
const pair = name => ({ cert: readFileSync(path.join(dir, name, 'client.crt')), key: readFileSync(path.join(dir, name, 'client.key')) });
before(async () => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'temporal-check-'));
  for (const name of ['good', 'wrong']) execFileSync('bash', [certs, 'untrusted', path.join(dir, name)], { env: { PATH: process.env.PATH } });
  execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-days', '1', '-subj', '/CN=server',
    '-addext', 'subjectAltName=IP:127.0.0.1', '-keyout', path.join(dir, 'server.key'), '-out', path.join(dir, 'server.crt')], { stdio: 'ignore' });
  // A real HTTP/2 server requiring client certificates, as the Temporal frontend does.
  server = http2.createSecureServer({ cert: readFileSync(path.join(dir, 'server.crt')), key: readFileSync(path.join(dir, 'server.key')), ca: readFileSync(path.join(dir, 'good/ca.crt')), requestCert: true, rejectUnauthorized: true });
  server.on('error', () => undefined);
  silent = net.createServer(() => undefined);
  await Promise.all([new Promise(done => server.listen(0, '127.0.0.1', done)), new Promise(done => silent.listen(0, '127.0.0.1', done))]);
  port = server.address().port; silentPort = silent.address().port;
});
after(() => { server.close(); silent.close(); rmSync(dir, { recursive: true }); });
const target = extra => ({ host: '127.0.0.1', port, ca: readFileSync(path.join(dir, 'server.crt')), timeoutMs: 3000, ...extra });

test('the probe tells acceptance, certificate refusal and no answer apart', async () => {
  assert.equal((await probe(target(pair('good')))).outcome, 'accepted');
  assert.equal((await probe(target({}))).outcome, 'refused');
  assert.equal((await probe(target(pair('wrong')))).outcome, 'refused');
  assert.equal((await probe(target({ plaintext: true }))).outcome, 'refused');
  assert.equal((await probe(target({ port: silentPort, timeoutMs: 200, plaintext: true }))).outcome, 'unknown');
  assert.equal((await probe(target({ port: 1 }))).outcome, 'unknown');
  // The client distrusting the server is not the server refusing the client.
  assert.equal((await probe(target({ ...pair('good'), ca: readFileSync(path.join(dir, 'wrong/ca.crt')) }))).outcome, 'unknown');
});
test('a refusal counts only while the same probe accepts the valid certificate', () => {
  const accepted = { outcome: 'accepted' }, refused = { outcome: 'refused', reason: 'x' }, unknown = { outcome: 'unknown', reason: 'timeout' };
  assert.equal(refusalVerdict(accepted, [refused, refused]).status, 'passed');
  assert.equal(refusalVerdict(accepted, [refused, accepted]).status, 'failed');
  assert.equal(refusalVerdict(accepted, [refused, unknown]).status, 'failed');
  assert.equal(refusalVerdict(unknown, [refused]).status, 'not run');
});
test('another namespace must be refused and none may exist', () => {
  const base = { describe: 5, start: 5, namespaces: ['temporal-system', 'zenith-beta'], expected: 'zenith-beta' };
  assert.equal(namespaceVerdict(base).status, 'passed');
  assert.equal(namespaceVerdict({ ...base, describe: 7, start: 7 }).status, 'passed');
  assert.equal(namespaceVerdict({ ...base, start: 0 }).status, 'failed');
  assert.equal(namespaceVerdict({ ...base, describe: 14 }).status, 'failed');
  assert.equal(namespaceVerdict({ ...base, namespaces: [...base.namespaces, 'default'] }).status, 'failed');
  assert.equal(namespaceVerdict({ ...base, namespaces: undefined }).status, 'failed');
});
test('smoke passes only on completion by an observed worker', () => {
  assert.equal(smokeVerdict({ pollers: [] }).status, 'not run');
  assert.equal(smokeVerdict({ pollers: ['w1'], status: 'COMPLETED', worker: 'w1' }).status, 'passed');
  assert.equal(smokeVerdict({ pollers: ['w1'], status: 'COMPLETED' }).status, 'failed');
  assert.equal(smokeVerdict({ pollers: ['w1'], status: 'RUNNING' }).status, 'failed');
  assert.equal(smokeVerdict({ pollers: ['w1'], status: 'FAILED', worker: 'w1' }).status, 'failed');
});
test('exit code: 0 only when everything passed, 1 on a failure, 2 when something did not run', () => {
  const checks = (...statuses) => statuses.map(status => ({ status }));
  assert.equal(exitCodeFor(checks('passed', 'passed')), 0);
  assert.equal(exitCodeFor(checks('passed', 'not run')), 2);
  assert.equal(exitCodeFor(checks('failed', 'not run')), 1);
  assert.equal(exitCodeFor([]), 2);
});
