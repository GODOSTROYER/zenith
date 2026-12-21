/**
 * API key tokens: `zk_<KEYID>_<SECRET>`.
 *
 *  - `zk_<KEYID>` (19 chars) is the key's id AND its public prefix — safe to show, log and list, like an AWS access key id.
 *  - `<SECRET>` is 32 random bytes, base64url (43 chars). It exists only in the one creation response.
 *  - At rest the store keeps `sha256(token)` (hex) and nothing that can recover the token. The secret is 256 bits of
 *    randomness, so a fast hash is the right tool (no password stretching is needed or useful).
 *
 * Distinct from `za_` agent credentials by prefix, so the bearer path can route each token to its own authority
 * without trying one and then the other.
 */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

export const API_KEY_PREFIX = "zk_";
const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const KEY_ID = /^zk_[A-Z2-7]{16}$/;
const TOKEN = /^(zk_[A-Z2-7]{16})_([A-Za-z0-9_-]{43})$/;

export interface MintedApiKey {
  id: string;
  token: string;
  secretHash: string;
}

function base32(bytes: Buffer, length: number): string {
  let out = "";
  for (let i = 0; out.length < length; i++) out += BASE32[bytes[i % bytes.length]! & 31];
  return out;
}

export function mintApiKey(): MintedApiKey {
  const id = `${API_KEY_PREFIX}${base32(randomBytes(16), 16)}`;
  const token = `${id}_${randomBytes(32).toString("base64url")}`;
  return { id, token, secretHash: hashApiKey(token) };
}

export const hashApiKey = (token: string): string => createHash("sha256").update(token, "utf8").digest("hex");

export const isApiKeyId = (value: unknown): value is string => typeof value === "string" && KEY_ID.test(value);

/** True when the header is shaped like an API key bearer (not whether it is valid). */
export function isApiKeyAuthorization(authorization: string | null | undefined): boolean {
  return typeof authorization === "string" && /^Bearer zk_\S+$/.test(authorization);
}

/** `Bearer zk_…` → the key id and the full token, or undefined when malformed. */
export function parseApiKeyAuthorization(authorization: string): { id: string; token: string } | undefined {
  const match = /^Bearer (\S+)$/.exec(authorization);
  const parsed = match ? TOKEN.exec(match[1]!) : null;
  return parsed ? { id: parsed[1]!, token: match![1]! } : undefined;
}

/** Constant-time comparison of two hex digests. */
export function sameHash(a: string, b: string): boolean {
  const left = Buffer.from(a, "hex");
  const right = Buffer.from(b, "hex");
  return left.length === 32 && right.length === 32 && timingSafeEqual(left, right);
}
