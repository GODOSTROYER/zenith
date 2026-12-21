/**
 * Minimal deterministic ustar + gzip writer (no npm dependency).
 *
 * Only what a downloadable workspace needs: regular files and directories,
 * fixed mode/uid/gid/owner names, one caller-supplied mtime for every entry, and
 * entries in the order given. The same input always produces the same bytes on
 * the same Node/zlib build (the gzip header carries mtime 0 and no file name).
 *
 * Path safety: every path is relative, `/`-separated, has no empty, `.` or `..`
 * segment, no backslash or control character, and fits the ustar name/prefix
 * split. A refused path throws; nothing is ever silently rewritten.
 */
import { gzipSync } from "node:zlib";

export interface TarEntry {
  path: string;
  /** file contents; omitted for a directory (whose path ends with `/`) */
  content?: string | Uint8Array;
}

const BLOCK = 512;
const MAX_NAME = 100;
const MAX_PREFIX = 155;

export class TarPathError extends Error {}

export function assertSafeArchivePath(path: string): void {
  const bare = path.endsWith("/") ? path.slice(0, -1) : path;
  if (!bare || bare.length > 255) throw new TarPathError("Archive path is empty or too long.");
  if (bare.startsWith("/") || /^[A-Za-z]:/.test(bare)) throw new TarPathError(`Archive path "${bare.slice(0, 80)}" is absolute.`);
  if (/[\\\u0000-\u001f\u007f]/.test(bare)) throw new TarPathError("Archive path contains a backslash or a control character.");
  for (const segment of bare.split("/")) {
    if (!segment || segment === "." || segment === "..") throw new TarPathError(`Archive path "${bare.slice(0, 80)}" has an empty, "." or ".." segment.`);
  }
  if (/[^\x20-\x7e]/.test(bare)) throw new TarPathError("Archive paths are ASCII only.");
}

function splitName(path: string): { name: string; prefix: string } {
  if (path.length <= MAX_NAME) return { name: path, prefix: "" };
  // Split on a `/` so that prefix ≤ 155 and name ≤ 100 (POSIX ustar).
  for (let i = path.length - 1; i > 0; i--) {
    if (path[i] !== "/") continue;
    const prefix = path.slice(0, i);
    const name = path.slice(i + 1);
    if (prefix.length <= MAX_PREFIX && name.length > 0 && name.length <= MAX_NAME) return { name, prefix };
  }
  throw new TarPathError(`Archive path "${path.slice(0, 80)}…" does not fit the ustar name limits.`);
}

function writeString(buf: Buffer, offset: number, length: number, value: string): void {
  buf.write(value, offset, Math.min(length, Buffer.byteLength(value)), "ascii");
}

/** Zero-padded octal with a trailing NUL, filling `length` bytes. */
function writeOctal(buf: Buffer, offset: number, length: number, value: number): void {
  if (!Number.isInteger(value) || value < 0) throw new TarPathError("Invalid numeric tar field.");
  const text = value.toString(8);
  if (text.length > length - 1) throw new TarPathError("Numeric tar field overflow (file too large).");
  writeString(buf, offset, length, text.padStart(length - 1, "0") + "\0");
}

function header(path: string, size: number, mtime: number, directory: boolean): Buffer {
  const h = Buffer.alloc(BLOCK, 0);
  const { name, prefix } = splitName(path);
  writeString(h, 0, 100, name);
  writeOctal(h, 100, 8, directory ? 0o755 : 0o644);
  writeOctal(h, 108, 8, 0); // uid
  writeOctal(h, 116, 8, 0); // gid
  writeOctal(h, 124, 12, size);
  writeOctal(h, 136, 12, mtime);
  h.fill(0x20, 148, 156); // checksum placeholder: spaces
  h[156] = directory ? 0x35 /* '5' */ : 0x30 /* '0' */;
  writeString(h, 257, 6, "ustar\0");
  writeString(h, 263, 2, "00");
  writeString(h, 265, 32, "zenith");
  writeString(h, 297, 32, "zenith");
  writeString(h, 345, 155, prefix);
  let sum = 0;
  for (const byte of h) sum += byte;
  writeString(h, 148, 8, sum.toString(8).padStart(6, "0") + "\0 ");
  return h;
}

/** Uncompressed ustar bytes. `mtime` is seconds since the epoch, applied to every entry. */
export function tarBytes(entries: readonly TarEntry[], mtime: number): Buffer {
  const seen = new Set<string>();
  const parts: Buffer[] = [];
  for (const entry of entries) {
    assertSafeArchivePath(entry.path);
    const directory = entry.path.endsWith("/");
    if (directory && entry.content !== undefined) throw new TarPathError("A directory entry has no content.");
    if (!directory && entry.content === undefined) throw new TarPathError(`File "${entry.path.slice(0, 80)}" has no content.`);
    if (seen.has(entry.path)) throw new TarPathError(`Duplicate archive path "${entry.path.slice(0, 80)}".`);
    seen.add(entry.path);
    const body = directory ? Buffer.alloc(0) : typeof entry.content === "string" ? Buffer.from(entry.content, "utf8") : Buffer.from(entry.content!);
    parts.push(header(entry.path, body.length, Math.floor(mtime), directory));
    if (body.length) {
      parts.push(body);
      const pad = (BLOCK - (body.length % BLOCK)) % BLOCK;
      if (pad) parts.push(Buffer.alloc(pad, 0));
    }
  }
  parts.push(Buffer.alloc(BLOCK * 2, 0)); // end-of-archive marker
  return Buffer.concat(parts);
}

/** gzip-compressed ustar (`.tar.gz`). */
export function tarGz(entries: readonly TarEntry[], mtime: number): Buffer {
  return gzipSync(tarBytes(entries, mtime), { level: 9 });
}
