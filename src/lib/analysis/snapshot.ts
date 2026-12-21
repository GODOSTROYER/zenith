/**
 * Repository intake: bytes in, a bounded `RepoSnapshot` out.
 *
 * This is the first code that touches a stranger's repository, so it is
 * pessimistic. Nothing is written to disk, executed, installed or evaluated.
 * Every entry is refused rather than "handled" when it could name a file
 * outside the repository (absolute path, `..`, backslash, NUL/control
 * characters) or is not plain text data (symlinks, hard links, devices,
 * binary content). Only files an analyser can use are kept: manifests, build
 * files, config and source by extension, under per-file and total caps.
 * `.env`-style files are rewritten to names-only before they are kept, so a
 * committed secret value never reaches the analysis.
 *
 * Why not `hosted/source/tar.ts`: that reader enforces the React+Vite source
 * contract (500 files, 2 MiB per file, 20 MiB decompressed, every link or
 * unknown entry a hard failure). Repository analysis needs different limits
 * and must SKIP-and-report hostile entries instead of aborting, because real
 * repositories legitimately contain symlinks. Its `safeEntryPath` idea is
 * mirrored here with configurable limits.
 *
 * Limits are a defence against resource exhaustion, not a guarantee:
 * decompression is streamed (off the event loop) and stopped at
 * `maxUncompressedBytes`, but the data of every file within `maxFileBytes` is
 * held in memory until the archive has been read.
 */
import zlib from "node:zlib";
import { redactEnvFile, isEnvExampleName, isEnvFileName } from "./envfile";
import { basename, displayPath } from "./text";
import {
  AnalysisInputError,
  DEFAULT_SNAPSHOT_LIMITS,
  type RepoFile,
  type RepoSnapshot,
  type SkipReason,
  type SkippedSummary,
  type SnapshotLimits,
  type SnapshotSource,
} from "./types";

/* ------------------------------ path relevance --------------------------- */

/** Directories whose contents are never analysed (vendored, generated, tests, docs). */
const IGNORED_DIRS = new Set([
  "node_modules",
  ".git",
  "vendor",
  "dist",
  "build",
  "out",
  ".next",
  ".nuxt",
  ".svelte-kit",
  ".turbo",
  ".cache",
  "target",
  "__pycache__",
  ".venv",
  "venv",
  "site-packages",
  "bower_components",
  ".terraform",
  ".gradle",
  ".idea",
  ".vscode",
  "coverage",
  "test",
  "tests",
  "__tests__",
  "__mocks__",
  "spec",
  "e2e",
  "fixtures",
  "fixture",
  "testdata",
]);

/**
 * Ignored only as the first path segment: a top-level `docs/` or `examples/` is
 * documentation and demos, but `apps/docs` is very often a real deployable site.
 */
const IGNORED_TOP_DIRS = new Set(["docs", "doc", "example", "examples", "sample", "samples"]);

export function isIgnoredPath(path: string): boolean {
  const segments = path.split("/");
  if (segments.length > 1 && IGNORED_TOP_DIRS.has(segments[0])) return true;
  for (let i = 0; i < segments.length - 1; i++) if (IGNORED_DIRS.has(segments[i])) return true;
  return false;
}

const SENSITIVE_BASENAMES = new Set(["id_rsa", "id_dsa", "id_ecdsa", "id_ed25519", ".npmrc", ".pypirc", ".netrc", ".git-credentials", "credentials", "terraform.tfvars", "secrets.yml", "secrets.yaml", "secrets.json"]);
const SENSITIVE_SUFFIXES = [".pem", ".key", ".p12", ".pfx", ".jks", ".keystore", ".tfstate", ".tfstate.backup", ".auto.tfvars", ".kdbx"];

/** Private keys, Terraform state and variables, package-manager credentials: present is a finding, content is never wanted. */
export function isSensitivePath(path: string): boolean {
  const lower = basename(path).toLowerCase();
  return SENSITIVE_BASENAMES.has(lower) || SENSITIVE_SUFFIXES.some((s) => lower.endsWith(s));
}

/** Selective agent evidence; generated/vendor directories remain excluded even when documentation is requested. */
export function isEvidencePath(path: string): boolean {
  const parts = path.toLowerCase().split("/");
  if (parts.some(part => ["node_modules", ".git", "vendor", "dist", "build", "coverage", ".next", ".terraform"].includes(part))) return false;
  const name = parts[parts.length - 1];
  return /^(readme|agents|claude|deploy(?:ment)?|architecture)(?:[._-].*)?\.(?:md|txt|rst)$/.test(name)
    || (parts[0] === ".github" && parts[1] === "workflows" && /\.ya?ml$/.test(name))
    || ((parts.some(p => ["tests", "test", "__tests__", "spec"].includes(p)) || /\.(test|spec)\./.test(name)) && /\.(?:[cm]?[jt]sx?|py|go|rs)$/.test(name));
}

export type FileClass = "source" | "config" | "env" | "marker";

/** Present-or-absent signals; their content is never read, so it is not kept. */
const MARKER_BASENAMES = new Set(["package-lock.json", "yarn.lock", "pnpm-lock.yaml", "bun.lockb", "bun.lock", "gemfile.lock", "poetry.lock", "pipfile.lock", "uv.lock", "go.sum", "gradlew", "mvnw"]);

const SOURCE_EXT = new Set([".js", ".jsx", ".ts", ".tsx", ".mjs", ".cjs", ".mts", ".cts", ".py", ".rb", ".go", ".java", ".kt", ".kts", ".php", ".rs"]);

const CONFIG_BASENAMES = new Set([
  "package.json",
  "composer.json",
  "vercel.json",
  "turbo.json",
  "nx.json",
  "lerna.json",
  "rush.json",
  "pnpm-workspace.yaml",
  "procfile",
  "pyproject.toml",
  "pipfile",
  "setup.cfg",
  "alembic.ini",
  "go.mod",
  "gemfile",
  "pom.xml",
  "build.gradle",
  "build.gradle.kts",
  "settings.gradle",
  "settings.gradle.kts",
  "cargo.toml",
  "fly.toml",
  "netlify.toml",
  "render.yaml",
  "render.yml",
  "serverless.yml",
  "serverless.yaml",
  "schema.prisma",
  ".sequelizerc",
  "database.yml",
  "storage.yml",
  "sidekiq.yml",
  "config.ru",
  ".nvmrc",
  ".node-version",
  ".python-version",
  ".ruby-version",
  ".tool-versions",
  "runtime.txt",
  "containerfile",
  "dockerfile",
]);

/**
 * Static-site generator layout directories. Their files are only evidence that the directory
 * exists (a Jekyll `_posts/`, a Hugo `content/`), so one marker per directory is kept and its
 * bytes are dropped: a site with ten thousand posts costs one slot, not ten thousand.
 */
const SITE_DIRS = new Set(["_layouts", "_posts", "_includes", "_data", "_sass", "content", "layouts", "archetypes", "themes"]);
/** Site-generator config files, read only near the top of the tree. */
const SITE_CONFIG = /^(?:_config\.ya?ml|hugo\.(?:toml|ya?ml|json)|config\.(?:toml|ya?ml)|\.eleventy\.c?js|eleventy\.config\.[cm]?[jt]s|astro\.config\.[cm]?[jt]s|mkdocs\.ya?ml)$/;

/** `blog/_posts/2020-01-01-hello.md` → `blog/_posts`; undefined when the path is not under a site layout directory near the top. */
export function siteMarkerDir(path: string): string | undefined {
  const segments = path.split("/");
  for (let i = 0; i < Math.min(segments.length - 1, 3); i++) if (SITE_DIRS.has(segments[i])) return segments.slice(0, i + 1).join("/");
  return undefined;
}

const K8S_DIRS = new Set(["k8s", "kubernetes", "deploy", "deployment", "deployments", "manifests", "kustomize", "overlays", "base"]);

/** What a path is for, or undefined when no analyser reads it. */
export function classifyPath(path: string): FileClass | undefined {
  if (isIgnoredPath(path)) return undefined;
  const base = basename(path);
  const lower = base.toLowerCase();
  if (isEnvFileName(lower)) return "env";
  if (CONFIG_BASENAMES.has(lower)) return "config";
  if (MARKER_BASENAMES.has(lower)) return "marker";
  if (lower === "index.html" && path.split("/").length <= 4) return "config";
  if (SITE_CONFIG.test(lower) && path.split("/").length <= 3) return "config";
  if (lower.startsWith("dockerfile.") || lower.endsWith(".dockerfile")) return "config";
  if (/^(?:docker-)?compose(?:\.[a-z0-9_-]{1,30})?\.ya?ml$/.test(lower)) return "config";
  if (/^requirements(?:[-_.][a-z0-9_.-]{1,40})?\.txt$/.test(lower)) return "config";
  if (/^application(?:-[a-z0-9_]{1,30})?\.(?:properties|ya?ml)$/.test(lower)) return "config";
  if (lower.endsWith(".tf")) return "config";
  const dot = lower.lastIndexOf(".");
  const ext = dot === -1 ? "" : lower.slice(dot);
  const segments = path.split("/");
  if (ext === ".txt" && segments.length > 1 && segments[segments.length - 2] === "requirements") return "config";
  if ((ext === ".yml" || ext === ".yaml") && segments.slice(0, -1).some((s) => K8S_DIRS.has(s))) return "config";
  if (ext === ".sql" && segments.slice(0, -1).some((s) => /^(?:migrations?|migrate|db)$/.test(s))) return "marker";
  if (SOURCE_EXT.has(ext)) return "source";
  if (siteMarkerDir(path) !== undefined) return "marker";
  return undefined;
}

/* -------------------------------- path safety ---------------------------- */

/** Letters, digits and the punctuation real repositories use; no quotes, backticks, `;|&<>*?{}!` or `\`. */
const SAFE_PATH_CHARS = /^[\p{L}\p{N}._\-/@+~$()[\]#,= ]+$/u;

export type PathCheck = { ok: true; path: string } | { ok: false; reason: SkipReason };

/**
 * Normalise an entry path to forward-slash, repository-relative form, or say
 * why not. `.` segments and doubled slashes are dropped; `..` is refused.
 */
export function checkEntryPath(raw: string, limits: SnapshotLimits = DEFAULT_SNAPSHOT_LIMITS): PathCheck {
  if (raw.length === 0) return { ok: false, reason: "bad_path" };
  for (let i = 0; i < raw.length; i++) {
    const code = raw.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) return { ok: false, reason: "bad_path" };
  }
  if (raw.includes("\\")) return { ok: false, reason: "bad_path" };
  if (raw.startsWith("/") || /^[A-Za-z]:/.test(raw)) return { ok: false, reason: "absolute_path" };
  // Paths reach evidence, explanations and manifests, so refuse shell/markup metacharacters outright.
  if (!SAFE_PATH_CHARS.test(raw)) return { ok: false, reason: "bad_path" };
  const segments: string[] = [];
  for (const segment of raw.split("/")) {
    if (segment === "" || segment === ".") continue;
    if (segment === "..") return { ok: false, reason: "traversal" };
    segments.push(segment);
  }
  if (segments.length === 0) return { ok: false, reason: "bad_path" };
  const joined = segments.join("/");
  if (joined.length > limits.maxPathLength) return { ok: false, reason: "path_too_long" };
  if (segments.length > limits.maxDepth) return { ok: false, reason: "too_deep" };
  return { ok: true, path: joined };
}

/**
 * Why an entry whose path failed `checkEntryPath` is skipped. A name that is only unusual
 * (`it's.png`, `a&b.svg`, an emoji) on a file no analyser would read anyway is irrelevant, not a
 * security refusal: it can name nothing outside the repository. Traversal, absolute paths,
 * backslashes and control characters stay refusals, as does an odd name on a file that matters.
 */
function refusalReason(raw: string, reason: SkipReason): SkipReason {
  if (reason !== "bad_path" || raw.length === 0 || raw.includes("\\")) return reason;
  for (let i = 0; i < raw.length; i++) {
    const code = raw.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) return reason;
  }
  return classifyPath(raw) === undefined ? "irrelevant" : reason;
}

/* ---------------------------------- builder ------------------------------ */

const BINARY_SNIFF = 8_000;

function looksBinary(bytes: Uint8Array): boolean {
  const n = Math.min(bytes.length, BINARY_SNIFF);
  for (let i = 0; i < n; i++) if (bytes[i] === 0) return true;
  return false;
}

/**
 * Accumulates accepted files and a summary of everything refused. Every
 * intake path (tarball, GitHub, hand-built fixtures) goes through `add`, so
 * the same rules apply to all of them.
 */
export class SnapshotBuilder {
  private readonly kept = new Map<string, string>();
  /** Site layout directories that already have their one marker. */
  private readonly siteDirs = new Set<string>();
  private keptBytes = 0;
  private readonly skips = new Map<SkipReason, { count: number; examples: string[] }>();
  truncated = false;

  constructor(
    readonly limits: SnapshotLimits,
    private source: SnapshotSource,
    private includeEvidence = false
  ) {}

  setCommit(commit: string): void {
    this.source = { ...this.source, commit };
  }

  skip(reason: SkipReason, path?: string): void {
    const entry = this.skips.get(reason) ?? { count: 0, examples: [] };
    entry.count++;
    if (path !== undefined && reason !== "irrelevant" && entry.examples.length < 3) entry.examples.push(displayPath(path));
    this.skips.set(reason, entry);
  }

  /**
   * Offer one regular file (already path-normalised) to the snapshot. `size`
   * is the file's real length; a tar reader passes it with empty `bytes` for a
   * file it did not retain because it is over `maxFileBytes` (such a file is
   * either refused as oversize or kept as a content-less marker).
   */
  add(path: string, bytes: Uint8Array, size: number = bytes.length): void {
    if (this.kept.has(path)) return this.skip("duplicate", path);
    const evidence = this.includeEvidence && isEvidencePath(path);
    if (isIgnoredPath(path) && !evidence) return this.skip("irrelevant", path);
    // Files that usually hold secrets are never read; they are counted so the analysis can say they exist.
    if (isSensitivePath(path)) return this.skip("sensitive", path);
    const cls = evidence ? "evidence" : classifyPath(path);
    if (cls === undefined) return this.skip("irrelevant", path);
    const lowerBase = basename(path).toLowerCase();
    const siteDir = cls === "marker" && !MARKER_BASENAMES.has(lowerBase) && !lowerBase.endsWith(".sql") ? siteMarkerDir(path) : undefined;
    if (siteDir !== undefined) {
      if (this.siteDirs.has(siteDir)) return this.skip("irrelevant", path);
      this.siteDirs.add(siteDir);
    }
    // A marker's bytes are dropped, so its size and encoding do not matter.
    if (cls !== "marker" && size > this.limits.maxFileBytes) return this.skip("oversize", path);
    if (this.kept.size >= this.limits.maxKeptFiles) {
      this.truncated = true;
      return this.skip("limit_kept_files", path);
    }
    if (cls !== "marker" && this.keptBytes + bytes.length > this.limits.maxKeptBytes) {
      this.truncated = true;
      return this.skip("limit_kept_bytes", path);
    }
    if (cls !== "marker" && looksBinary(bytes)) return this.skip("binary", path);
    let text = cls === "marker" ? "" : Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("utf8");
    if (cls === "env") text = redactEnvFile(text, { example: isEnvExampleName(basename(path).toLowerCase()) });
    this.keptBytes += text.length;
    this.kept.set(path, text);
  }

  finish(): RepoSnapshot {
    const files: RepoFile[] = [...this.kept.entries()]
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([path, content]) => ({ path, content }));
    const skipped: SkippedSummary[] = [...this.skips.entries()]
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([reason, v]) => ({ reason, count: v.count, examples: v.examples }));
    return { files, truncated: this.truncated, source: this.source, ...(skipped.length > 0 ? { skipped } : {}) };
  }
}

/**
 * Build a snapshot from an in-memory file map (fixtures, tests, callers that
 * already have the files). The same path-safety, relevance, size and redaction
 * rules apply as for a tarball.
 */
export function snapshotFromFiles(
  files: Record<string, string> | RepoFile[],
  opts: { source?: SnapshotSource; limits?: Partial<SnapshotLimits>; includeEvidence?: boolean } = {}
): RepoSnapshot {
  const limits = { ...DEFAULT_SNAPSHOT_LIMITS, ...opts.limits };
  const builder = new SnapshotBuilder(limits, opts.source ?? { kind: "fixture" }, opts.includeEvidence);
  const list: RepoFile[] = Array.isArray(files) ? files : Object.entries(files).map(([path, content]) => ({ path, content }));
  for (const f of [...list].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))) {
    const check = checkEntryPath(f.path, limits);
    if (!check.ok) {
      builder.skip(refusalReason(f.path, check.reason), f.path);
      continue;
    }
    builder.add(check.path, Buffer.from(f.content, "utf8"));
  }
  return builder.finish();
}

/* ------------------------------------ tar -------------------------------- */

const BLOCK = 512;

const cstr = (buf: Buffer, offset: number, length: number): string => {
  const slice = buf.subarray(offset, offset + length);
  const end = slice.indexOf(0);
  return slice.subarray(0, end === -1 ? slice.length : end).toString("utf8");
};

/** Octal header field; null when empty, malformed or GNU base-256. */
function readOctal(buf: Buffer, offset: number, length: number): number | null {
  if (((buf[offset] ?? 0) & 0x80) !== 0) return null;
  const text = buf
    .subarray(offset, offset + length)
    .toString("latin1")
    .replace(/\u0000/g, " ")
    .trim();
  if (text === "" || !/^[0-7]{1,20}$/.test(text)) return null;
  const value = Number.parseInt(text, 8);
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function checksumOk(header: Buffer): boolean {
  const stored = readOctal(header, 148, 8);
  if (stored === null) return false;
  let unsigned = 0;
  let signed = 0;
  for (let i = 0; i < BLOCK; i++) {
    const raw = i >= 148 && i < 156 ? 0x20 : (header[i] ?? 0);
    unsigned += raw;
    signed += raw > 127 ? raw - 256 : raw;
  }
  return stored === unsigned || stored === signed;
}

const isZeroBlock = (buf: Buffer): boolean => {
  for (let i = 0; i < buf.length; i++) if (buf[i] !== 0) return false;
  return true;
};

/** `path`, `size` and (global) `comment` from a pax record body. Other keys are ignored. */
function parsePax(data: Buffer): { path?: string; size?: number; comment?: string } {
  const out: { path?: string; size?: number; comment?: string } = {};
  let offset = 0;
  while (offset < data.length) {
    const space = data.indexOf(0x20, offset);
    if (space === -1) break;
    const length = Number.parseInt(data.subarray(offset, space).toString("latin1"), 10);
    if (!Number.isSafeInteger(length) || length <= 0 || offset + length > data.length) break;
    const record = data
      .subarray(space + 1, offset + length)
      .toString("utf8")
      .replace(/\n$/, "");
    const eq = record.indexOf("=");
    if (eq !== -1) {
      const key = record.slice(0, eq);
      const value = record.slice(eq + 1);
      if (key === "path") out.path = value;
      else if (key === "comment") out.comment = value;
      else if (key === "size") {
        const parsed = Number.parseInt(value, 10);
        if (Number.isSafeInteger(parsed) && parsed >= 0) out.size = parsed;
      }
    }
    offset += length;
  }
  return out;
}

interface RawEntry {
  path: string;
  kind: "file" | "dir" | "symlink" | "hardlink" | "special";
  /** The entry's bytes, or undefined when they were not retained (not a file, or over `maxFileBytes`). */
  data?: Buffer;
  size: number;
}

const SINGLE_TOP_KEEP = new Set(["src", "app", "lib", "pkg", "cmd", "internal", "config", "public", "static", "scripts", "apps", "packages", "services", "prisma", "db"]);

const isGzip = (input: Buffer): boolean => input.length >= 2 && input[0] === 0x1f && input[1] === 0x8b;

const cancelled = (): AnalysisInputError => new AnalysisInputError("fetch_failed", "Reading the archive was cancelled.");

/**
 * Decompressed bytes of `input`, chunk by chunk, never more than
 * `maxUncompressedBytes` in total. Inflation runs in a zlib stream (libuv
 * threadpool), so a large archive does not block the event loop; the stream is
 * destroyed the moment the output passes the ceiling, so a gzip bomb is
 * stopped after at most one chunk beyond it and nothing is buffered here.
 */
async function* decompressedChunks(input: Buffer, limits: SnapshotLimits, signal?: AbortSignal): AsyncGenerator<Buffer> {
  if (signal?.aborted) throw cancelled();
  if (!isGzip(input)) {
    if (input.length > limits.maxUncompressedBytes)
      throw new AnalysisInputError("uncompressed_too_large", `The archive is larger than the ${limits.maxUncompressedBytes} byte ceiling.`);
    yield input;
    return;
  }
  const gz = zlib.createGunzip();
  const onAbort = () => gz.destroy();
  signal?.addEventListener("abort", onAbort, { once: true });
  let total = 0;
  try {
    gz.end(input);
    try {
      for await (const chunk of gz as AsyncIterable<Buffer>) {
        if (signal?.aborted) throw cancelled();
        total += chunk.length;
        if (total > limits.maxUncompressedBytes)
          throw new AnalysisInputError("uncompressed_too_large", `The archive expands past the ${limits.maxUncompressedBytes} byte decompression ceiling.`);
        yield chunk;
      }
    } catch (err) {
      if (err instanceof AnalysisInputError) throw err;
      if (signal?.aborted) throw cancelled();
      throw new AnalysisInputError("not_gzip", "The upload is not a readable gzip stream.");
    }
    if (signal?.aborted) throw cancelled();
  } finally {
    signal?.removeEventListener("abort", onAbort);
    gz.destroy();
  }
}

/** FIFO of buffers: take/skip from the front without re-concatenating everything received. */
class ByteQueue {
  private chunks: Buffer[] = [];
  private head = 0;
  length = 0;

  push(chunk: Buffer): void {
    if (chunk.length === 0) return;
    this.chunks.push(chunk);
    this.length += chunk.length;
  }

  /** Remove up to `n` bytes from the front; returns the pieces (views into the received chunks). */
  shift(n: number): Buffer[] {
    const out: Buffer[] = [];
    while (n > 0 && this.chunks.length > 0) {
      const first = this.chunks[0];
      const avail = first.length - this.head;
      const take = Math.min(avail, n);
      out.push(first.subarray(this.head, this.head + take));
      this.head += take;
      n -= take;
      this.length -= take;
      if (this.head === first.length) {
        this.chunks.shift();
        this.head = 0;
      }
    }
    return out;
  }

  take(n: number): Buffer {
    const parts = this.shift(n);
    return parts.length === 1 ? parts[0] : Buffer.concat(parts);
  }
}

/**
 * Incremental tar header walk. Feeds on decompressed chunks and records the
 * entries the snapshot needs; only data that can be used is retained (pax /
 * GNU long-name records and regular files within `maxFileBytes`), everything
 * else is skipped as it streams past.
 */
class TarWalker {
  readonly entries: RawEntry[] = [];
  commit: string | undefined;
  truncated = false;
  limitEntries = false;
  /** No further entries will be read (end marker, damage or entry limit); remaining input is only drained. */
  done = false;

  private readonly queue = new ByteQueue();
  private pendingPath: string | undefined;
  private pendingSize: number | undefined;
  private seen = 0;
  /** Current entry, while its data is streaming. */
  private cur: { typeflag: string; rawPath: string; size: number; remaining: number; keep: boolean; parts: Buffer[]; padding: number } | undefined;

  constructor(private readonly lim: SnapshotLimits) {}

  push(chunk: Buffer): void {
    if (this.done) return;
    this.queue.push(chunk);
    this.drain();
  }

  /** End of input: an entry whose data did not fully arrive means the archive was cut short. */
  end(): void {
    if (this.done) return;
    if (this.cur !== undefined && this.cur.remaining > 0) this.truncated = true;
    this.done = true;
  }

  private drain(): void {
    while (!this.done) {
      const cur = this.cur;
      if (cur === undefined) {
        if (this.queue.length < BLOCK) return;
        this.header(this.queue.take(BLOCK));
        continue;
      }
      if (cur.remaining > 0) {
        if (this.queue.length === 0) return;
        const n = Math.min(cur.remaining, this.queue.length);
        const pieces = this.queue.shift(n);
        if (cur.keep) for (const p of pieces) cur.parts.push(p);
        cur.remaining -= n;
        if (cur.remaining > 0) return;
        this.complete(cur);
        continue;
      }
      if (cur.padding > 0) {
        if (this.queue.length === 0) return;
        const n = Math.min(cur.padding, this.queue.length);
        this.queue.shift(n);
        cur.padding -= n;
        if (cur.padding > 0) return;
      }
      this.cur = undefined;
    }
  }

  private header(header: Buffer): void {
    if (isZeroBlock(header)) {
      this.done = true;
      return;
    }
    if (!checksumOk(header)) {
      this.truncated = true;
      this.done = true;
      return;
    }
    const size = this.pendingSize ?? readOctal(header, 124, 12);
    if (size === null || size === undefined) {
      this.truncated = true;
      this.done = true;
      return;
    }
    const typeflag = String.fromCharCode(header[156] ?? 0);
    const posix = header.subarray(257, 263).toString("latin1") === "ustar\u0000" && header.subarray(263, 265).toString("latin1") === "00";
    const prefix = posix ? cstr(header, 345, 155) : "";
    const named = cstr(header, 0, 100);
    const rawPath = this.pendingPath ?? (prefix ? `${prefix}/${named}` : named);
    this.pendingPath = undefined;
    this.pendingSize = undefined;
    const meta = typeflag === "x" || typeflag === "X" || typeflag === "g" || typeflag === "L";
    const regular = typeflag === "0" || typeflag === "\u0000";
    const keep = meta || (regular && size <= this.lim.maxFileBytes);
    const cur = { typeflag, rawPath, size, remaining: size, keep, parts: [] as Buffer[], padding: Math.ceil(size / BLOCK) * BLOCK - size };
    this.cur = cur;
    if (size === 0) this.complete(cur);
  }

  /** The entry's data has fully arrived (padding may still follow). */
  private complete(cur: NonNullable<TarWalker["cur"]>): void {
    const data = cur.keep ? (cur.parts.length === 1 ? cur.parts[0] : Buffer.concat(cur.parts, cur.size)) : undefined;
    cur.parts = [];
    const { typeflag, rawPath, size } = cur;
    if (typeflag === "x" || typeflag === "X") {
      const pax = parsePax(data!);
      this.pendingPath = pax.path;
      this.pendingSize = pax.size;
      return;
    }
    if (typeflag === "g") {
      const c = parsePax(data!).comment;
      if (c !== undefined && /^[0-9a-f]{40}$/.test(c)) this.commit = c;
      return;
    }
    if (typeflag === "L") {
      this.pendingPath = data!.toString("utf8").replace(/\u0000+$/, "");
      return;
    }
    if (typeflag === "K") return; // GNU long link target: only ever paired with a link entry

    this.seen++;
    if (this.seen > this.lim.maxEntries) {
      this.truncated = true;
      this.limitEntries = true;
      this.done = true;
      return;
    }
    const kind: RawEntry["kind"] =
      typeflag === "0" || typeflag === "\u0000" ? "file" : typeflag === "5" ? "dir" : typeflag === "2" ? "symlink" : typeflag === "1" ? "hardlink" : "special";
    // Copy out of the (possibly much larger) decompressed chunk so only the entry itself stays alive.
    this.entries.push({ path: rawPath, kind, size, ...(kind === "file" && data !== undefined ? { data: Buffer.from(data) } : {}) });
  }
}

/**
 * Read a (gzipped) tar buffer into a snapshot.
 *
 * Refused-and-reported, never thrown, per entry: links, devices, traversal and
 * absolute paths, oversize and binary files. Thrown for the archive as a
 * whole: empty input, compressed size over the cap, decompression over the
 * cap, unreadable gzip, cancellation through `signal` (`fetch_failed`). A
 * damaged or truncated tar stops the read and marks the snapshot `truncated`.
 *
 * Decompression is streamed off the event loop and the tar is walked as it
 * arrives, so the decompressed archive is never held whole: only the data of
 * files within `maxFileBytes` is retained until the strip decision is made.
 *
 * `stripComponents`: `"auto"` removes a single shared top-level directory
 * (what `git archive --prefix` and GitHub produce) unless it is a conventional
 * source directory such as `src`; a number strips exactly that many leading
 * components.
 */
export async function snapshotFromTarball(
  input: Buffer,
  limits: Partial<SnapshotLimits> = {},
  opts: { source?: SnapshotSource; stripComponents?: number | "auto"; includeEvidence?: boolean; signal?: AbortSignal } = {}
): Promise<RepoSnapshot> {
  const lim: SnapshotLimits = { ...DEFAULT_SNAPSHOT_LIMITS, ...limits };
  if (input.length === 0) throw new AnalysisInputError("empty_archive", "The upload is empty.");
  if (input.length > lim.maxCompressedBytes)
    throw new AnalysisInputError("compressed_too_large", `The archive is ${input.length} bytes; the ceiling is ${lim.maxCompressedBytes}.`);

  /* pass 1: walk headers as the archive decompresses. The whole stream is
     still read after the tar ends so the decompression ceiling and gzip
     integrity are enforced exactly as for the full archive. */
  const walker = new TarWalker(lim);
  for await (const chunk of decompressedChunks(input, lim, opts.signal)) walker.push(chunk);
  walker.end();
  if (opts.signal?.aborted) throw cancelled();

  const builder = new SnapshotBuilder(lim, opts.source ?? { kind: "tarball" }, opts.includeEvidence);
  if (walker.truncated) builder.truncated = true;
  if (walker.limitEntries) builder.skip("limit_entries");
  const entries = walker.entries;

  /* strip prefix */
  const strip = decideStrip(
    entries.filter((e) => e.kind === "file" || e.kind === "dir"),
    opts.stripComponents ?? "auto"
  );

  /* pass 2: filter and keep */
  for (const e of entries) {
    if (e.kind === "symlink") {
      builder.skip("symlink", e.path);
      continue;
    }
    if (e.kind === "hardlink") {
      builder.skip("hardlink", e.path);
      continue;
    }
    if (e.kind === "special") {
      builder.skip("special_entry", e.path);
      continue;
    }
    const check = checkEntryPath(e.path, lim);
    if (!check.ok) {
      builder.skip(refusalReason(e.path, check.reason), e.path);
      continue;
    }
    if (e.kind === "dir") continue;
    const parts = check.path.split("/");
    if (parts.length <= strip) continue; // the stripped directory's own files (none) or a bare top entry
    const rel = parts.slice(strip).join("/");
    builder.add(rel, e.data ?? EMPTY, e.size);
  }

  const snapshot = builder.finish();
  return walker.commit !== undefined ? { ...snapshot, source: { ...snapshot.source, commit: walker.commit } } : snapshot;
}

const EMPTY = new Uint8Array(0);

function decideStrip(entries: { path: string; kind: RawEntry["kind"] }[], mode: number | "auto"): number {
  if (typeof mode === "number") return Math.max(0, Math.floor(mode));
  const tops = new Set<string>();
  let rootFile = false;
  for (const e of entries) {
    const check = checkEntryPath(e.path);
    if (!check.ok) continue; // refused entries must not influence how the rest is read
    const parts = check.path.split("/");
    tops.add(parts[0]);
    if (parts.length === 1 && e.kind === "file") rootFile = true;
  }
  if (tops.size !== 1 || rootFile) return 0;
  const [only] = [...tops];
  return SINGLE_TOP_KEEP.has(only) ? 0 : 1;
}
