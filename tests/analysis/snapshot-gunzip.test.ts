import { afterEach, describe, expect, it, vi } from "vitest";
import zlib from "node:zlib";
import { DEFAULT_SNAPSHOT_LIMITS, snapshotFromTarball } from "@/lib/analysis";
import { paxRecord, writeTar, type TarEntry } from "../_support/tar";

const MIB = 1024 * 1024;
const text = (s: string): Buffer => Buffer.from(s, "utf8");
const file = (path: string, content: string | Buffer): TarEntry => ({ path, bytes: typeof content === "string" ? text(content) : content });
const paths = (s: { files: { path: string }[] }): string[] => s.files.map((f) => f.path);
const SHA = "0123456789abcdef0123456789abcdef01234567";

/** Gzip `total` bytes of zeros without ever holding them: the bomb itself is a few hundred KiB. */
async function zeroBomb(total: number): Promise<Buffer> {
  const gz = zlib.createGzip({ level: 9 });
  const out: Buffer[] = [];
  gz.on("data", (c: Buffer) => out.push(c));
  const done = new Promise<void>((resolve, reject) => {
    gz.on("end", resolve);
    gz.on("error", reject);
  });
  const block = Buffer.alloc(MIB, 0);
  for (let written = 0; written < total; written += MIB) {
    if (!gz.write(block)) await new Promise((r) => gz.once("drain", r));
  }
  gz.end();
  await done;
  return Buffer.concat(out);
}

/** Records every gunzip stream snapshot.ts creates and how many bytes it produced. */
function watchGunzip() {
  const real = zlib.createGunzip.bind(zlib);
  const streams: { stream: zlib.Gunzip; produced: number }[] = [];
  const spy = vi.spyOn(zlib, "createGunzip").mockImplementation((opts?: zlib.ZlibOptions) => {
    const stream = real(opts);
    const rec = { stream, produced: 0 };
    const push = stream.push.bind(stream);
    stream.push = (chunk: unknown, encoding?: BufferEncoding) => {
      if (Buffer.isBuffer(chunk)) rec.produced += chunk.length;
      return push(chunk, encoding);
    };
    streams.push(rec);
    return stream;
  });
  return { streams, spy };
}

/** A sizeable, valid, mostly-compressible repository archive (~`mib` MiB decompressed). */
function bigRepo(mib: number): Buffer {
  const entries: TarEntry[] = [file("repo/package.json", '{"name":"big"}'), file("repo/src/index.js", "console.log(1)")];
  const chunk = Buffer.alloc(2 * MIB, "abcdefghij");
  for (let i = 0; i < mib / 2; i++) entries.push(file(`repo/assets/blob${i}.js`, chunk));
  return writeTar(entries);
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("snapshotFromTarball: streamed, bounded decompression", () => {
  it("rejects a 300 MiB gzip bomb at the default ceiling and stops inflating right there", async () => {
    const bomb = await zeroBomb(300 * MIB);
    expect(bomb.length).toBeLessThan(DEFAULT_SNAPSHOT_LIMITS.maxCompressedBytes);
    const { streams } = watchGunzip();
    const before = process.memoryUsage();
    await expect(snapshotFromTarball(bomb)).rejects.toMatchObject({ name: "AnalysisInputError", code: "uncompressed_too_large" });
    const after = process.memoryUsage();
    expect(streams).toHaveLength(1);
    // Destroyed as soon as the ceiling was passed: a few output chunks of slack, never the 300 MiB.
    expect(streams[0].stream.destroyed).toBe(true);
    expect(streams[0].produced).toBeGreaterThan(DEFAULT_SNAPSHOT_LIMITS.maxUncompressedBytes);
    expect(streams[0].produced).toBeLessThan(DEFAULT_SNAPSHOT_LIMITS.maxUncompressedBytes + 4 * MIB);
    // Nothing is concatenated: retained memory is nowhere near the ceiling (loose, GC-tolerant bound).
    expect(after.arrayBuffers - before.arrayBuffers).toBeLessThan(64 * MIB);
  }, 60_000);

  it("keeps the event loop responsive while a large valid archive decompresses", async () => {
    const tar = bigRepo(180);
    const gz = zlib.gzipSync(tar, { level: 1 });
    let ticks = 0;
    let longestGap = 0;
    let last = Date.now();
    const timer = setInterval(() => {
      const now = Date.now();
      longestGap = Math.max(longestGap, now - last);
      last = now;
      ticks++;
    }, 1);
    try {
      const snap = await snapshotFromTarball(gz, {}, { stripComponents: 1 });
      expect(paths(snap)).toEqual(["package.json", "src/index.js"]);
      expect(snap.skipped?.find((s) => s.reason === "oversize")?.count).toBe(90);
    } finally {
      clearInterval(timer);
    }
    expect(ticks).toBeGreaterThanOrEqual(3);
    // Inflating ~180 MiB synchronously stalls for ~400 ms or more; streamed, the loop keeps turning.
    expect(longestGap).toBeLessThan(200);
  }, 60_000);

  it("cancels through an abort signal, before and during decompression", async () => {
    const tar = bigRepo(60);
    const gz = zlib.gzipSync(tar, { level: 1 });
    const pre = new AbortController();
    pre.abort();
    await expect(snapshotFromTarball(gz, {}, { signal: pre.signal })).rejects.toMatchObject({ name: "AnalysisInputError", code: "fetch_failed" });

    const { streams } = watchGunzip();
    const mid = new AbortController();
    const pending = snapshotFromTarball(gz, {}, { signal: mid.signal });
    setImmediate(() => mid.abort());
    await expect(pending).rejects.toMatchObject({ name: "AnalysisInputError", code: "fetch_failed" });
    expect(streams).toHaveLength(1);
    expect(streams[0].stream.destroyed).toBe(true);
    expect(streams[0].produced).toBeLessThan(tar.length);
  }, 60_000);

  it("reads chunked gzip input exactly as the same tar read in one piece", async () => {
    const long = `${"deeply/".repeat(20)}nested/package.json`;
    const entries: TarEntry[] = [
      { path: "pax_global_header", type: "paxGlobal", bytes: paxRecord("comment", SHA) },
      { path: "w/", type: "dir" },
      file("w/package.json", '{"name":"x"}'),
      { path: "PaxHeaders", type: "pax", bytes: paxRecord("path", `w/${long}`) },
      file("w/short-name", "{}"),
      { path: "././@LongLink", type: "gnuLongName", bytes: Buffer.from(`w/src/${"n".repeat(150)}.js\u0000`) },
      file("w/x", "1"),
      file("w/src/exact.js", Buffer.alloc(DEFAULT_SNAPSHOT_LIMITS.maxFileBytes, "a")),
      file("w/src/over.js", Buffer.alloc(DEFAULT_SNAPSHOT_LIMITS.maxFileBytes + 1, "a")),
      file("w/package-lock.json", Buffer.alloc(3 * MIB + 7, "x")),
      { path: "w/link.js", type: "symlink", linkname: "/etc/passwd" },
      { path: "w/blob.js", bytes: Buffer.from([0x61, 0x00, 0x62]) },
      ...Array.from({ length: 200 }, (_, i) => file(`w/src/m${String(i).padStart(3, "0")}.ts`, `export const v${i} = ${"9".repeat(i * 37)};`)),
      file("w/.env", "API_SECRET=sk_live_CANARY123456789012345\n"),
      file("w/package.json", '{"dup":1}'),
    ];
    const tar = writeTar(entries);
    const plain = await snapshotFromTarball(tar);
    const streamed = await snapshotFromTarball(zlib.gzipSync(tar));
    expect(streamed).toEqual(plain);
    expect(plain.source.commit).toBe(SHA);
    expect(paths(plain)).toContain(long);
    expect(paths(plain)).toContain("src/exact.js");
    expect(paths(plain)).toContain("package-lock.json");
    expect(paths(plain)).not.toContain("src/over.js");
    expect(plain.files.find((f) => f.path === "src/exact.js")?.content.length).toBe(DEFAULT_SNAPSHOT_LIMITS.maxFileBytes);
    expect(plain.files.find((f) => f.path === "package.json")?.content).toBe('{"name":"x"}');
    expect(plain.files.find((f) => f.path === ".env")?.content).not.toContain("CANARY");
    expect(plain.skipped?.map((s) => s.reason)).toEqual(["binary", "duplicate", "oversize", "symlink"]);
    expect(plain.truncated).toBe(false);

    // Entry limit and a tar cut mid-entry behave the same whether chunked or not.
    const limited = { maxEntries: 50 };
    expect(await snapshotFromTarball(zlib.gzipSync(tar), limited)).toEqual(await snapshotFromTarball(tar, limited));
    const cut = tar.subarray(0, 3 * MIB);
    const cutStreamed = await snapshotFromTarball(zlib.gzipSync(cut));
    expect(cutStreamed).toEqual(await snapshotFromTarball(cut));
    expect(cutStreamed.truncated).toBe(true);
  }, 60_000);

  it("still treats a gzip stream cut short, or bytes past the ceiling after the tar ends, as before", async () => {
    const tar = writeTar([file("package.json", "{}")]);
    const gz = zlib.gzipSync(tar);
    await expect(snapshotFromTarball(gz.subarray(0, gz.length - 6))).rejects.toMatchObject({ code: "not_gzip" });
    // The tar ends after one entry, but the decompressed stream is still held to the ceiling.
    const padded = zlib.gzipSync(Buffer.concat([tar, Buffer.alloc(2 * MIB)]));
    await expect(snapshotFromTarball(padded, { maxUncompressedBytes: MIB })).rejects.toMatchObject({ code: "uncompressed_too_large" });
    expect(paths(await snapshotFromTarball(padded))).toEqual(["package.json"]);
  });
});
