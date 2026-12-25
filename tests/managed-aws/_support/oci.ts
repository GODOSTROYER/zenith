import { createHash } from "node:crypto";

export const sha = (b: Buffer | string) => `sha256:${createHash("sha256").update(b).digest("hex")}`;
export interface Entry { name: string; body?: Buffer; type?: string; size?: number; badSum?: boolean }

export function tar(entries: Entry[], end = true): Buffer {
  const parts: Buffer[] = [];
  for (const e of entries) {
    const body = e.body ?? Buffer.alloc(0), h = Buffer.alloc(512);
    h.write(e.name, 0, 100, "latin1"); h.write("0000644\0", 100); h.write((e.size ?? body.length).toString(8).padStart(11, "0") + "\0", 124);
    h.write(e.type ?? "0", 156); h.write("ustar\0" + "00", 257); h.fill(" ", 148, 156);
    h.write((h.reduce((n, b) => n + b, 0) + (e.badSum ? 1 : 0)).toString(8).padStart(6, "0") + "\0 ", 148);
    parts.push(h, body, Buffer.alloc((512 - (body.length % 512)) % 512));
  }
  return Buffer.concat([...parts, ...(end ? [Buffer.alloc(1024)] : [])]);
}

type Doc = Record<string, unknown>;
export interface ImageParts { config?: Doc; manifest?: Doc; index?: Doc; layer?: Buffer; layerDescriptor?: Doc; extra?: Entry[]; drop?: string; swap?: Record<string, Buffer> }

/** A valid one-layer image archive, with any part replaced. */
export function image(p: ImageParts = {}): Buffer {
  const json = (d: Doc) => Buffer.from(JSON.stringify(d)), layer = p.layer ?? Buffer.from("layer bytes");
  const config = json({ os: "linux", architecture: "amd64", rootfs: { type: "layers", diff_ids: [sha("diff")] }, config: { User: "app" }, ...p.config });
  const manifest = json({ schemaVersion: 2, mediaType: "application/vnd.oci.image.manifest.v1+json", config: { mediaType: "application/vnd.oci.image.config.v1+json", digest: sha(config), size: config.length }, layers: [{ mediaType: "application/vnd.oci.image.layer.v1.tar+gzip", digest: sha(layer), size: layer.length, ...p.layerDescriptor }], ...p.manifest });
  const index = json({ schemaVersion: 2, manifests: [{ mediaType: "application/vnd.oci.image.manifest.v1+json", digest: sha(manifest), size: manifest.length }], ...p.index });
  const blob = (b: Buffer): Entry => ({ name: `blobs/sha256/${sha(b).slice(7)}`, body: b });
  const entries: Entry[] = [{ name: "oci-layout", body: json({ imageLayoutVersion: "1.0.0" }) }, { name: "index.json", body: index }, blob(config), blob(layer), blob(manifest), ...(p.extra ?? [])];
  const names: Record<string, string> = { config: entries[2].name, layer: entries[3].name, manifest: entries[4].name };
  return tar(entries.filter(e => e.name !== (names[p.drop ?? ""] ?? p.drop)).map(e => { const k = Object.keys(names).find(n => names[n] === e.name); return k && p.swap?.[k] ? { ...e, body: p.swap[k] } : e; }));
}
