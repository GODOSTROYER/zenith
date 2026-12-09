/**
 * Content check for the published one-click CloudFormation template.
 *
 * The configured URL names an S3 object whose key carries the template's
 * sha256 (`aws/connection/<sha256>.yaml`, see deploy/aws/PUBLISHING.md). A URL
 * alone proves nothing about the bytes behind it, so before Zenith offers a
 * quick-create link the server fetches the object and compares its digest.
 *
 *  - The URL must be an https S3 object URL (see `isS3TemplateUrl`) on an
 *    `*.amazonaws.com` host without a port, and its key must contain a sha256.
 *  - The fetch has a timeout, never follows redirects, sends no credentials
 *    and stops reading after TEMPLATE_MAX_BYTES, so a hostile or broken object
 *    cannot redirect the server elsewhere or exhaust memory.
 *  - Success is cached per process for a bounded time. A failure is never
 *    treated as success; it is only remembered briefly so a broken template
 *    does not trigger a fetch on every page view.
 *  - ZENITH_AWS_CONNECTION_TEMPLATE_SHA256 optionally pins the expected digest.
 *    Without it, the template shipped in the repo is the reference when it is
 *    readable at runtime.
 */
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { isS3TemplateUrl } from "./launch";

export const TEMPLATE_MAX_BYTES = 1024 * 1024;
export const TEMPLATE_FETCH_TIMEOUT_MS = 5_000;
export const TEMPLATE_SUCCESS_TTL_MS = 10 * 60_000;
export const TEMPLATE_FAILURE_TTL_MS = 30_000;
const REPO_TEMPLATE = "deploy/aws/zenith-connection.cfn.yaml";
const SHA256 = /(?<![0-9a-fA-F])[0-9a-fA-F]{64}(?![0-9a-fA-F])/g;

export type TemplateCheck = { ok: true } | { ok: false; message: string };

export interface TemplateCheckDeps {
  fetch?: typeof fetch;
  now?: () => number;
  /** The repository's template bytes, or undefined when not shipped with this build. */
  repoTemplate?: () => Promise<Uint8Array | undefined>;
  /** The operator's pinned digest (ZENITH_AWS_CONNECTION_TEMPLATE_SHA256). */
  pinnedSha256?: () => string | undefined;
}

export const TEMPLATE_UNAVAILABLE = "One-click setup is unavailable right now because Zenith could not verify the published template. Use the manual setup below.";
const fail = (): TemplateCheck => ({ ok: false, message: TEMPLATE_UNAVAILABLE });

const cache = new Map<string, { ok: boolean; until: number }>();
const inflight = new Map<string, Promise<TemplateCheck>>();
export const resetTemplateCheckCache = (): void => { cache.clear(); inflight.clear(); };

/** The sha256 in the object key (the last 64-hex run), or undefined. Only the path is searched, never the host. */
export function templateDigestFromUrl(url: string): string | undefined {
  if (!isS3TemplateUrl(url)) return undefined;
  const parsed = new URL(url);
  if (parsed.port || parsed.username || parsed.password || parsed.search || parsed.hash || !parsed.hostname.endsWith(".amazonaws.com")) return undefined;
  return parsed.pathname.match(SHA256)?.at(-1)?.toLowerCase();
}

const sha256Hex = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

async function readBounded(response: Response): Promise<Uint8Array | undefined> {
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > TEMPLATE_MAX_BYTES) { await response.body?.cancel().catch(() => undefined); return undefined; }
  if (!response.body) return undefined;
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > TEMPLATE_MAX_BYTES) { await reader.cancel().catch(() => undefined); return undefined; }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

async function defaultRepoTemplate(): Promise<Uint8Array | undefined> {
  try { return await readFile(path.join(process.cwd(), REPO_TEMPLATE)); } catch { return undefined; }
}
const defaultPin = (): string | undefined => process.env.ZENITH_AWS_CONNECTION_TEMPLATE_SHA256?.trim().toLowerCase() || undefined;

async function check(url: string, deps: TemplateCheckDeps): Promise<TemplateCheck> {
  const digest = templateDigestFromUrl(url);
  if (!digest) return fail();
  const pin = (deps.pinnedSha256 ?? defaultPin)();
  if (pin !== undefined && pin !== digest) return fail();
  try {
    // redirect: "manual" returns the 3xx itself, which is not a 200 and therefore refused; only the configured host is ever contacted.
    const response = await (deps.fetch ?? fetch)(url, { method: "GET", redirect: "manual", credentials: "omit", cache: "no-store", signal: AbortSignal.timeout(TEMPLATE_FETCH_TIMEOUT_MS) });
    if (response.status !== 200 || response.redirected) { await response.body?.cancel().catch(() => undefined); return fail(); }
    const bytes = await readBounded(response);
    if (!bytes || bytes.byteLength === 0 || sha256Hex(bytes) !== digest) return fail();
    if (pin === undefined) {
      const repo = await (deps.repoTemplate ?? defaultRepoTemplate)();
      if (repo && sha256Hex(repo) !== digest) return fail();
    }
    return { ok: true };
  } catch {
    return fail();
  }
}

/** Fail-closed: only an exact digest match on the fetched bytes returns ok. */
export async function verifyPublishedTemplate(url: string, deps: TemplateCheckDeps = {}): Promise<TemplateCheck> {
  const clock = deps.now ?? Date.now;
  const hit = cache.get(url);
  if (hit && hit.until > clock()) return hit.ok ? { ok: true } : fail();
  const pending = inflight.get(url);
  if (pending) return pending;
  const run = check(url, deps).then((result) => {
    cache.set(url, { ok: result.ok, until: clock() + (result.ok ? TEMPLATE_SUCCESS_TTL_MS : TEMPLATE_FAILURE_TTL_MS) });
    return result;
  }).finally(() => { inflight.delete(url); });
  inflight.set(url, run);
  return run;
}
