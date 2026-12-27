/**
 * S3 query-string signatures (Signature Version 4) for the builder's two links. The builder has no AWS identity, so these
 * links are its entire access. Written out rather than taken from the SDK's transitive signer; checked against the
 * worked example in the S3 documentation.
 */
import { createHash, createHmac } from "node:crypto";

export interface PresignInput {
  method: "GET" | "PUT";
  bucket: string;
  key: string;
  region: string;
  expiresSec: number;
  now: Date;
  credentials: { accessKeyId: string; secretAccessKey: string; sessionToken?: string };
  /** default: the regional virtual-hosted endpoint */
  host?: string;
}

const hmac = (key: string | Buffer, text: string): Buffer => createHmac("sha256", key).update(text).digest();
const encode = (s: string): string => encodeURIComponent(s).replace(/[!'()*]/g, c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

export function presignS3(i: PresignInput): string {
  if (!Number.isInteger(i.expiresSec) || i.expiresSec < 1 || i.expiresSec > 604800) throw new Error("The link lifetime is not valid.");
  const stamp = i.now.toISOString().replace(/[-:]|\.\d{3}/g, "");
  const day = stamp.slice(0, 8), scope = `${day}/${i.region}/s3/aws4_request`;
  const host = i.host ?? `${i.bucket}.s3.${i.region}.amazonaws.com`;
  const path = `/${i.key.split("/").map(encode).join("/")}`;
  const query = Object.entries({
    "X-Amz-Algorithm": "AWS4-HMAC-SHA256",
    "X-Amz-Credential": `${i.credentials.accessKeyId}/${scope}`,
    "X-Amz-Date": stamp,
    "X-Amz-Expires": String(i.expiresSec),
    ...(i.credentials.sessionToken ? { "X-Amz-Security-Token": i.credentials.sessionToken } : {}),
    "X-Amz-SignedHeaders": "host",
  }).map(([k, v]) => `${encode(k)}=${encode(v)}`).sort().join("&");
  const request = [i.method, path, query, `host:${host}\n`, "host", "UNSIGNED-PAYLOAD"].join("\n");
  const toSign = ["AWS4-HMAC-SHA256", stamp, scope, createHash("sha256").update(request).digest("hex")].join("\n");
  const key = ["s3", "aws4_request"].reduce((k, part) => hmac(k, part), hmac(hmac(`AWS4${i.credentials.secretAccessKey}`, day), i.region));
  return `https://${host}${path}?${query}&X-Amz-Signature=${hmac(key, toSign).toString("hex")}`;
}
