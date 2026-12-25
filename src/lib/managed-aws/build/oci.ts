/**
 * Strict reader for the builder's output: a tar holding one OCI image layout with one Linux/amd64 image.
 *
 * Every byte comes from an untrusted task. Nothing is extracted, executed or decompressed. Entries outside the fixed layout,
 * links, duplicates, unreferenced or missing blobs, wrong digests or sizes, foreign layers and other platforms are refused.
 */
import { createHash } from "node:crypto";
import type { FileHandle } from "node:fs/promises";
import { ManagedAwsError } from "../errors";

export const MAX_IMAGE_BYTES = 1024 * 1024 * 1024;
const MAX_JSON_BYTES = 1024 * 1024;
const MAX_LAYERS = 128;
const BLOCK = 512;

export interface OciBlob { digest: string; size: number; offset: number }
export interface OciImage {
  digest: string;
  manifest: string;
  mediaType: string;
  config: OciBlob;
  layers: OciBlob[];
  /** what the image config declares; "" when it declares none */
  user: string;
}

const MANIFESTS = ["application/vnd.oci.image.manifest.v1+json", "application/vnd.docker.distribution.manifest.v2+json"];
const CONFIGS = ["application/vnd.oci.image.config.v1+json", "application/vnd.docker.container.image.v1+json"];
const LAYERS = ["application/vnd.oci.image.layer.v1.tar+gzip", "application/vnd.oci.image.layer.v1.tar", "application/vnd.docker.image.rootfs.diff.tar.gzip"];
const DIGEST = /^sha256:[0-9a-f]{64}$/;

const refuse = (why: string): never => { throw new ManagedAwsError("artifact_refused", `The build output was refused: ${why}.`); };

export async function readExact(file: FileHandle, offset: number, length: number): Promise<Buffer> {
  const buffer = Buffer.alloc(length);
  let done = 0;
  while (done < length) {
    const { bytesRead } = await file.read(buffer, done, length - done, offset + done);
    if (!bytesRead) refuse("it is truncated");
    done += bytesRead;
  }
  return buffer;
}

async function hash(file: FileHandle, offset: number, size: number): Promise<string> {
  const h = createHash("sha256");
  for (let at = 0; at < size;) {
    const chunk = await readExact(file, offset + at, Math.min(4 * 1024 * 1024, size - at));
    h.update(chunk);
    at += chunk.length;
  }
  return `sha256:${h.digest("hex")}`;
}

const text = (b: Buffer): string => b.subarray(0, b.indexOf(0) < 0 ? b.length : b.indexOf(0)).toString("latin1");
const octal = (b: Buffer): number => { const s = text(b).trim(); return /^[0-7]{1,12}$/.test(s) ? parseInt(s, 8) : refuse("an entry has an invalid size"); };

interface Layout { files: Map<string, { offset: number; size: number }>; }

async function readLayout(file: FileHandle, total: number): Promise<Layout> {
  const files = new Map<string, { offset: number; size: number }>();
  let at = 0;
  for (;;) {
    if (at + BLOCK > total) refuse("it has no end marker");
    const header = await readExact(file, at, BLOCK);
    if (header.every(b => b === 0)) return { files };
    const sum = header.reduce((n, b, i) => n + (i >= 148 && i < 156 ? 32 : b), 0);
    if (octal(header.subarray(148, 156)) !== sum) refuse("an entry header is corrupt");
    const type = String.fromCharCode(header[156] || 48);
    const prefix = header.subarray(257, 262).toString("latin1") === "ustar" ? text(header.subarray(345, 500)) : "";
    const name = `${prefix ? `${prefix}/` : ""}${text(header.subarray(0, 100))}`;
    const size = octal(header.subarray(124, 136)), offset = at + BLOCK;
    if (offset + size > total) refuse("it is truncated");
    if (type === "5") {
      if (!["blobs/", "blobs/sha256/", "blobs", "blobs/sha256"].includes(name) || size !== 0) refuse("it holds an unexpected directory");
    } else {
      if (type !== "0") refuse("it holds a link or special entry");
      if (name !== "oci-layout" && name !== "index.json" && !/^blobs\/sha256\/[0-9a-f]{64}$/.test(name)) refuse("it holds an unexpected file");
      if (files.has(name)) refuse("it holds a duplicate file");
      if (files.size > MAX_LAYERS + 8) refuse("it holds too many files");
      files.set(name, { offset, size });
    }
    at = offset + Math.ceil(size / BLOCK) * BLOCK;
  }
}

type Json = Record<string, unknown>;
const object = (v: unknown): Json => (v && typeof v === "object" && !Array.isArray(v) ? (v as Json) : refuse("a document has the wrong shape"));

function parse(bytes: Buffer): Json {
  const s = bytes.toString("utf8");
  if (!Buffer.from(s, "utf8").equals(bytes)) refuse("a document is not plain UTF-8");
  try { return object(JSON.parse(s)); } catch (e) { if (e instanceof ManagedAwsError) throw e; return refuse("a document is not JSON"); }
}

function descriptor(v: unknown, allowed: string[]): { digest: string; size: number; mediaType: string } {
  const d = object(v);
  if (typeof d.mediaType !== "string" || !allowed.includes(d.mediaType)) refuse("it uses an unsupported media type");
  if (typeof d.digest !== "string" || !DIGEST.test(d.digest) || !Number.isSafeInteger(d.size) || (d.size as number) < 1) refuse("a reference is malformed");
  if (d.urls !== undefined || d.data !== undefined) refuse("it references content outside the archive");
  return { digest: d.digest as string, size: d.size as number, mediaType: d.mediaType as string };
}

/** `total` is the file size. The returned offsets stay valid for as long as the file is unchanged. */
export async function verifyOciArchive(file: FileHandle, total: number): Promise<OciImage> {
  if (!Number.isSafeInteger(total) || total < BLOCK * 2 || total > MAX_IMAGE_BYTES) refuse("its size is outside the limit");
  const { files } = await readLayout(file, total);
  const json = async (name: string): Promise<Buffer> => {
    const entry = files.get(name);
    if (!entry || entry.size > MAX_JSON_BYTES) return refuse("a required document is missing or too large");
    return readExact(file, entry.offset, entry.size);
  };
  if (parse(await json("oci-layout")).imageLayoutVersion !== "1.0.0") refuse("its layout version is unknown");
  const index = parse(await json("index.json"));
  if (index.schemaVersion !== 2 || !Array.isArray(index.manifests) || index.manifests.length !== 1) refuse("it does not hold exactly one image");
  const used = new Set<string>();
  const blob = async (d: { digest: string; size: number }): Promise<OciBlob> => {
    const name = `blobs/sha256/${d.digest.slice(7)}`, entry = files.get(name);
    if (!entry || entry.size !== d.size) return refuse("a referenced part is missing or has another size");
    if (!used.has(name) && await hash(file, entry.offset, entry.size) !== d.digest) refuse("a part does not match its digest");
    used.add(name);
    return { ...d, offset: entry.offset };
  };
  const top = descriptor((index.manifests as unknown[])[0], MANIFESTS);
  await blob(top);
  const manifestBytes = await json(`blobs/sha256/${top.digest.slice(7)}`);
  const manifest = parse(manifestBytes);
  if (manifest.schemaVersion !== 2 || (manifest.mediaType !== undefined && manifest.mediaType !== top.mediaType) || !Array.isArray(manifest.layers) || manifest.layers.length < 1 || manifest.layers.length > MAX_LAYERS || manifest.subject !== undefined) refuse("its manifest is not a plain image");
  const wanted = descriptor(manifest.config, CONFIGS);
  const config = await blob(wanted);
  const layers: OciBlob[] = [];
  for (const l of manifest.layers as unknown[]) { const d = descriptor(l, LAYERS); layers.push(await blob({ digest: d.digest, size: d.size })); }
  if (used.size !== files.size - 2) refuse("it holds parts that no image uses");
  const image = parse(await json(`blobs/sha256/${config.digest.slice(7)}`));
  const rootfs = object(image.rootfs);
  if (image.os !== "linux" || image.architecture !== "amd64") refuse("the image is not for linux/amd64");
  if (rootfs.type !== "layers" || !Array.isArray(rootfs.diff_ids) || rootfs.diff_ids.length !== layers.length) refuse("its config and layers disagree");
  const runtime = image.config === undefined || image.config === null ? {} : object(image.config);
  if (runtime.User !== undefined && typeof runtime.User !== "string") refuse("its config is malformed");
  return { digest: top.digest, manifest: manifestBytes.toString("utf8"), mediaType: top.mediaType, config: { digest: config.digest, size: config.size, offset: config.offset }, layers, user: (runtime.User as string | undefined) ?? "" };
}
