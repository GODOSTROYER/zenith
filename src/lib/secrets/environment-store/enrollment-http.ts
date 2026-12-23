/**
 * Private input reader for a reviewed human change, not a route or a saved-secret reader.
 * Never clone the Request, call json()/text() on an unbounded stream, log parse errors,
 * or use this for historical/source material. Call only after native scope/intent admission.
 */
import { MAX_ENV_SECRET_BYTES } from '@/lib/beta/environment-secrets/custody';
import { refuse } from './contract';

// JSON can encode every byte as a six-character Unicode escape. Bound before decoding.
const maxWire = 6 * MAX_ENV_SECRET_BYTES + 64;
const json = /^application\/json(?:[ \t]*;[ \t]*charset[ \t]*=[ \t]*(?:utf-8|"utf-8"))?$/i;
const oneValue = /^[ \t\r\n]*\{[ \t\r\n]*"value"[ \t\r\n]*:[ \t\r\n]*("(?:[^"\\\x00-\x1f]|\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))*")[ \t\r\n]*\}[ \t\r\n]*$/u;

async function consumeJson<T>(request: Request, signal: AbortSignal, limit: number, parse: (text: string) => T): Promise<T> {
  if (signal.aborted || request.method !== 'POST' || request.bodyUsed || !request.body || request.body.locked ||
      !json.test(request.headers.get('content-type') ?? '') || request.headers.has('content-encoding')) {
    return refuse('invalid');
  }
  const length = request.headers.get('content-length');
  if (length !== null && (!/^[1-9]\d{0,4}$/.test(length) || Number(length) > limit)) return refuse('invalid');
  const body = request.body.getReader();
  const raw = new Uint8Array(length === null ? limit : Number(length));
  let used = 0;
  let completed = false;
  // Cancellation settles pending reads, including streams that have supplied no first chunk.
  // A producer's cancel promise may hang. Never wait for it or propagate an arbitrary reason.
  const cancel = () => { void body.cancel().catch(() => {}); };
  signal.addEventListener('abort', cancel, { once: true });
  try {
    for (;;) {
      if (signal.aborted) return refuse('invalid');
      const part = await body.read();
      if (signal.aborted) return refuse('invalid');
      if (part.done) break;
      if (!(part.value instanceof Uint8Array) || !part.value.byteLength || part.value.byteLength > raw.length - used) return refuse('invalid');
      raw.set(part.value, used);
      used += part.value.byteLength;
    }
    completed = true;
    if (!used || (length !== null && used !== raw.length)) return refuse('invalid');
    return parse(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(raw.subarray(0, used)));
  } catch {
    return refuse('invalid'); // never propagate input, decoding/error text, length, parser details or AbortSignal.reason
  } finally {
    raw.fill(0); // JS/framework-owned strings and request chunks cannot be promised erased
    signal.removeEventListener('abort', cancel);
    if (!completed) cancel();
    body.releaseLock();
  }
}

export const readFreshEnrollmentInput = (request: Request, signal: AbortSignal): Promise<Uint8Array> =>
  consumeJson(request, signal, maxWire, text => {
    // Single ordinary key, no repeated members, no coercions. Reject malformed Unicode
    // instead of silently enrolling replacement bytes. The caller owns the returned bytes.
    const match = oneValue.exec(text);
    if (!match) return refuse('invalid');
    const value: string = JSON.parse(match[1]);
    if (!value.length || value.includes('\0') || /[\uD800-\uDFFF]/u.test(value) || value.length > MAX_ENV_SECRET_BYTES) {
      return refuse('invalid');
    }
    const result = new TextEncoder().encode(value);
    if (result.length > MAX_ENV_SECRET_BYTES) { result.fill(0); return refuse('invalid'); }
    return result;
  });

/** A deliberate, value-free confirmation. A body with a key or value is never a retire. */
export const readRetirementConfirmation = (request: Request, signal: AbortSignal): Promise<void> =>
  consumeJson(request, signal, 32, text => {
    if (!/^[ \t\r\n]*\{[ \t\r\n]*\}[ \t\r\n]*$/u.test(text)) return refuse('invalid');
  });
