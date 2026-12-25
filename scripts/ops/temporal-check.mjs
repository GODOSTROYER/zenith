#!/usr/bin/env node
/**
 * Proves that a Temporal server is reachable only with Zenith's certificate, serves only Zenith's namespace, and that a
 * worker completes a job. Usually run by `deploy/temporal/temporal.sh check <worker image>` inside the private network.
 *
 *   node temporal-check.mjs [--json] [--hold-seconds N] [--timeout-seconds N]
 *
 * Environment: ZENITH_TEMPORAL_ADDRESS, _NAMESPACE, _TLS_CA_FILE, _TLS_CERT_FILE, _TLS_KEY_FILE, _TLS_SERVER_NAME as for the
 * worker, ZENITH_WORKER_TASK_QUEUE (default zenith-execution), and ZENITH_TEMPORAL_WRONG_CERT_FILE / _WRONG_KEY_FILE: a
 * client certificate from any other CA (certs.sh untrusted).
 *
 * The only write is one short workflow named zenith-smoke-<random>. Certificates and keys are never printed.
 * Exit code: 0 all passed, 1 something failed, 2 something was not run.
 */
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import net from 'node:net';
import tls from 'node:tls';
import { fileURLToPath } from 'node:url';

const NOT_FOUND = 5, PERMISSION_DENIED = 7;
/** HTTP/2 connection preface and an empty SETTINGS frame. */
const PREFACE = Buffer.concat([Buffer.from('PRI * HTTP/2.0\r\n\r\nSM\r\n\r\n'), Buffer.from([0, 0, 0, 4, 0, 0, 0, 0, 0])]);
const verdict = (status, detail) => ({ status, detail });

/**
 * With TLS 1.3 the client's handshake finishes before the server has judged its certificate, so a completed handshake proves
 * nothing. Accepted means the server spoke HTTP/2; refused means it closed or sent a TLS alert. Anything else is unknown.
 */
export function probe({ host, port, plaintext = false, timeoutMs = 5000, ...options }) {
  return new Promise(resolve => {
    let connected = false;
    const done = (outcome, reason) => { clearTimeout(timer); socket.destroy(); resolve({ outcome, reason }); };
    const opened = () => { connected = true; socket.write(PREFACE); };
    const socket = plaintext ? net.connect({ host, port }, opened) : tls.connect({ host, port, ALPNProtocols: ['h2'], ...options }, opened);
    const timer = setTimeout(() => done('unknown', 'no answer in time'), timeoutMs);
    socket.on('data', data => data.length >= 9 && data[3] === 4 ? done('accepted', 'HTTP/2 settings received')
      : done(plaintext ? 'refused' : 'unknown', 'the answer was not HTTP/2'));
    socket.on('error', error => {
      const code = String(error.code ?? 'error');
      if (/^ERR_SSL_.*ALERT/.test(code)) done('refused', code);
      else if (connected && code === 'ECONNRESET') done('refused', 'connection reset by the server');
      else done('unknown', code);
    });
    socket.on('close', () => connected ? done('refused', 'connection closed by the server') : done('unknown', 'closed before connecting'));
  });
}

export function refusalVerdict(control, attempts) {
  if (control.outcome !== 'accepted') return verdict('not run', 'the valid certificate was not accepted, so a refusal would prove nothing');
  const accepted = attempts.some(attempt => attempt.outcome === 'accepted');
  if (accepted) return verdict('failed', 'the server accepted the connection');
  const unknown = attempts.find(attempt => attempt.outcome !== 'refused');
  return unknown ? verdict('failed', `no clear refusal: ${unknown.reason}`) : verdict('passed', attempts.map(attempt => attempt.reason).join('; '));
}

/** `describe` and `start` are gRPC status codes; 0 is success. */
export function namespaceVerdict({ describe, start, namespaces, expected }) {
  for (const [name, code] of [['describe', describe], ['start', start]]) {
    if (code === 0) return verdict('failed', `${name} in another namespace succeeded`);
    if (code !== NOT_FOUND && code !== PERMISSION_DENIED) return verdict('failed', `${name} in another namespace gave no clear refusal (gRPC ${code})`);
  }
  if (!namespaces) return verdict('failed', 'the namespaces could not be listed');
  const others = namespaces.filter(name => name !== expected && name !== 'temporal-system');
  return others.length ? verdict('failed', `the server also serves: ${others.join(', ')}`)
    : verdict('passed', `refused with gRPC ${describe}; only ${expected} exists besides Temporal's own temporal-system`);
}

export function smokeVerdict({ pollers, status, worker }) {
  if (!pollers.length) return verdict('not run', 'no worker is polling the task queue');
  if (status !== 'COMPLETED') return verdict('failed', `the smoke workflow ended as ${status}`);
  return worker ? verdict('passed', `completed by ${worker}`) : verdict('failed', 'no worker identity was recorded for the probe');
}

export const exitCodeFor = checks => checks.some(check => check.status === 'failed') ? 1
  : checks.length && checks.every(check => check.status === 'passed') ? 0 : 2;

function settings(env, argv) {
  const need = name => { const value = env[name]?.trim(); if (!value) throw new Error(`${name} is required`); return value; };
  const file = name => { try { return readFileSync(need(name)); } catch { throw new Error(`${name} must name a readable file`); } };
  const number = (flag, fallback, max) => {
    const at = argv.indexOf(flag); if (at < 0) return fallback;
    const value = Number(argv[at + 1]); if (!Number.isInteger(value) || value < 1 || value > max) throw new Error(`${flag} must be 1 to ${max}`);
    return value;
  };
  const address = need('ZENITH_TEMPORAL_ADDRESS'), match = /^([A-Za-z0-9._-]+):(\d{1,5})$/.exec(address);
  if (!match) throw new Error('ZENITH_TEMPORAL_ADDRESS must be host:port');
  const wrong = env.ZENITH_TEMPORAL_WRONG_CERT_FILE?.trim() ? { cert: file('ZENITH_TEMPORAL_WRONG_CERT_FILE'), key: file('ZENITH_TEMPORAL_WRONG_KEY_FILE') } : undefined;
  return { address, host: match[1], port: Number(match[2]), namespace: need('ZENITH_TEMPORAL_NAMESPACE'), servername: env.ZENITH_TEMPORAL_TLS_SERVER_NAME?.trim() || match[1],
    ca: file('ZENITH_TEMPORAL_TLS_CA_FILE'), cert: file('ZENITH_TEMPORAL_TLS_CERT_FILE'), key: file('ZENITH_TEMPORAL_TLS_KEY_FILE'), wrong,
    taskQueue: env.ZENITH_WORKER_TASK_QUEUE?.trim() || 'zenith-execution', json: argv.includes('--json'),
    holdSeconds: number('--hold-seconds', undefined, 600), timeoutSeconds: number('--timeout-seconds', 60, 900) };
}

async function grpcCode(call) { try { await call(); return 0; } catch (error) { return Number.isInteger(error?.code) ? error.code : -1; } }

async function smoke(client, connection, config) {
  const seen = await connection.workflowService.describeTaskQueue({ namespace: config.namespace, taskQueue: { name: config.taskQueue, kind: 1 }, taskQueueType: 1 });
  const pollers = (seen.pollers ?? []).map(poller => poller.identity ?? 'unnamed');
  if (!pollers.length) return smokeVerdict({ pollers });
  const nonce = randomBytes(16).toString('hex'), limit = config.timeoutSeconds + (config.holdSeconds ?? 0);
  const handle = await client.workflow.start('smokeWorkflow', { workflowId: `zenith-smoke-${nonce}`, taskQueue: config.taskQueue, workflowExecutionTimeout: limit * 1000,
    args: [{ contract: 'zenith.smoke.v1', nonce, ...(config.holdSeconds ? { holdSeconds: config.holdSeconds } : {}) }] });
  // The worker encrypts the result with a key this check does not have, so completion is read from the history, not the payload.
  let status = 'RUNNING';
  for (const deadline = Date.now() + (limit + 5) * 1000; status === 'RUNNING' && Date.now() < deadline;) {
    await new Promise(resolve => setTimeout(resolve, 500));
    // The server may be restarting while a held job waits.
    status = await handle.describe().then(description => description.status.name, () => 'RUNNING');
  }
  const { events } = await handle.fetchHistory();
  const probes = new Set(events.filter(event => event.activityTaskScheduledEventAttributes?.activityType?.name === 'smokeProbe').map(event => String(event.eventId)));
  const completed = events.find(event => probes.has(String(event.activityTaskCompletedEventAttributes?.scheduledEventId)));
  return smokeVerdict({ pollers, status, worker: completed?.activityTaskCompletedEventAttributes?.identity });
}

export async function run(config) {
  const { Client, Connection } = await import('@temporalio/client');
  const target = { host: config.host, port: config.port, servername: config.servername, ca: config.ca };
  const control = await probe({ ...target, cert: config.cert, key: config.key });
  const checks = [], add = (name, result) => checks.push({ name, ...result });
  let connection;
  try {
    connection = await Connection.connect({ address: config.address, connectTimeout: 10_000,
      tls: { serverRootCACertificate: config.ca, serverNameOverride: config.servername, clientCertPair: { crt: config.cert, key: config.key } } });
    const { namespaceInfo } = await connection.workflowService.describeNamespace({ namespace: config.namespace });
    add('valid client accepted', namespaceInfo?.name === config.namespace && control.outcome === 'accepted' ? verdict('passed', `namespace ${config.namespace} answered`)
      : verdict('failed', 'the namespace did not answer as expected'));
  } catch (error) { add('valid client accepted', verdict('failed', `connection ${control.outcome} (${control.reason}); gRPC ${error?.code ?? 'unavailable'}`)); }
  add('anonymous refused', refusalVerdict(control, control.outcome === 'accepted' ? [await probe(target), await probe({ ...target, plaintext: true })] : []));
  add('wrong certificate refused', !config.wrong ? verdict('not run', 'no certificate from another CA was given')
    : refusalVerdict(control, control.outcome === 'accepted' ? [await probe({ ...target, ...config.wrong })] : []));
  if (checks[0].status !== 'passed') {
    add('wrong namespace refused', verdict('not run', 'the valid client was not accepted'));
    add('smoke job completed', verdict('not run', 'the valid client was not accepted'));
  } else {
    const service = connection.workflowService, other = `not-${config.namespace}`.slice(0, 40) + `-${randomBytes(4).toString('hex')}`;
    const describe = await grpcCode(() => service.describeNamespace({ namespace: other }));
    const start = await grpcCode(() => service.startWorkflowExecution({ namespace: other, workflowId: other, requestId: other, workflowType: { name: 'smokeWorkflow' },
      taskQueue: { name: config.taskQueue }, workflowExecutionTimeout: { seconds: 10 } }));
    let namespaces;
    try {
      namespaces = []; let nextPageToken;
      do {
        const page = await service.listNamespaces({ pageSize: 100, nextPageToken });
        namespaces.push(...page.namespaces.map(item => item.namespaceInfo?.name ?? 'unnamed')); nextPageToken = page.nextPageToken;
      } while (nextPageToken?.length);
    } catch { namespaces = undefined; }
    add('wrong namespace refused', namespaceVerdict({ describe, start, namespaces, expected: config.namespace }));
    try { add('smoke job completed', await smoke(new Client({ connection, namespace: config.namespace }), connection, config)); }
    catch (error) { add('smoke job completed', verdict('failed', `gRPC ${error?.code ?? 'error'}`)); }
  }
  await connection?.close().catch(() => undefined);
  return checks;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    const config = settings(process.env, process.argv.slice(2)), checks = await run(config);
    console.log(config.json ? JSON.stringify({ checks }) : checks.map(check => `${check.status.padEnd(8)} ${check.name}: ${check.detail}`).join('\n'));
    process.exitCode = exitCodeFor(checks);
  } catch (error) { console.error(`temporal-check: ${error.message}`); process.exitCode = 2; }
}
