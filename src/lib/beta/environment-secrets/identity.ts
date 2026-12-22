/**
 * These are names, not authorities. Only a trusted, independently scoped
 * store may supply the workspace / environment, new version and generation.
 * No storage, URL normalization, fallback, actor grant, key import or value.
 */
import { executionKeyPattern, reservedExecutionKey } from "@/lib/sources/github/execution-requirements";

export type EnvSecretScope = Readonly<{
  workspaceId: string; projectId: string; environmentId: string; serviceId: string;
}>;
export type EnvSlotParts = Readonly<{ projectId: string; serviceId: string; key: string }>;
export type EnvSecretVersionIdentity = EnvSecretScope & Readonly<{ key: string; versionId: string; generation: number }>;
export type EnvSecretEnvelopeBinding = Readonly<{ workspaceId: string; referenceLabel: string }>;

const scopeFields = ["workspaceId", "projectId", "environmentId", "serviceId"] as const;
const slotFields = ["projectId", "serviceId", "key"] as const;
const versionFields = ["versionId", "generation"] as const;
const identityFields = [...scopeFields, "key", ...versionFields] as const;
const unsafeSegments = new Set(["constructor", "prototype", "__proto__"]);
const idSyntax = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,139}$/;
const uuidSyntax = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
export const MAX_ENV_SECRET_GENERATION = 2_147_483_647;

/** Exact plain data only; no getters, symbol fields or hidden alternate data. */
export function envSecretDataFields<const F extends readonly string[]>(input: unknown, fields: F):
Readonly<Record<F[number], unknown>> | null {
  try {
    if (!input || typeof input !== "object") return null;
    const proto: unknown = Object.getPrototypeOf(input);
    if (proto !== Object.prototype && proto !== null) return null;
    const keys = Reflect.ownKeys(input);
    if (keys.length !== fields.length || keys.some(k => typeof k !== "string" || !fields.includes(k))) return null;
    const copy: Record<string,unknown> = Object.create(null);
    for (const key of fields) {
      const descriptor = Object.getOwnPropertyDescriptor(input, key);
      if (!descriptor || !descriptor.enumerable || !Object.hasOwn(descriptor, "value")) return null;
      copy[key] = descriptor.value;
    }
    return Object.freeze(copy);
  } catch { return null; }
}

export function validEnvSecretId(x: unknown): x is string {
  return typeof x === "string" && x.length >= 1 && x.length <= 140 && !/[^A-Za-z0-9_.-]/.test(x)
    && idSyntax.test(x) && !unsafeSegments.has(x.toLowerCase());
}
export function validEnvSecretKey(x: unknown): x is string {
  return typeof x === "string" && x.length >= 1 && x.length <= 63 && !/[^A-Z0-9_]/.test(x)
    && executionKeyPattern.test(x) && !reservedExecutionKey(x) && !unsafeSegments.has(x.toLowerCase());
}
export function validEnvSecretVersionId(x: unknown): x is string {
  return typeof x === "string" && x.length === 36 && uuidSyntax.test(x);
}
export function validEnvSecretGeneration(x: unknown, allowZero = false): x is number {
  return typeof x === "number" && Number.isSafeInteger(x) && !Object.is(x,-0)
    && x >= (allowZero ? 0 : 1) && x <= MAX_ENV_SECRET_GENERATION;
}

export function parseEnvSecretScope(input: unknown): EnvSecretScope | null {
  const d = envSecretDataFields(input,scopeFields);
  if (!d || !validEnvSecretId(d.workspaceId) || !validEnvSecretId(d.projectId) || !validEnvSecretId(d.environmentId) || !validEnvSecretId(d.serviceId)) return null;
  return Object.freeze({workspaceId:d.workspaceId,projectId:d.projectId,environmentId:d.environmentId,serviceId:d.serviceId});
}

export function formatEnvSlot(input: unknown): string | null {
  const d = envSecretDataFields(input,slotFields);
  if (!d || !validEnvSecretId(d.projectId) || !validEnvSecretId(d.serviceId) || !validEnvSecretKey(d.key)) return null;
  return `envslot:v1/${d.projectId}/${d.serviceId}/${d.key}`;
}
export function parseEnvSlot(input: unknown): EnvSlotParts | null {
  if (typeof input !== "string" || input.length > 356 || !input.startsWith("envslot:v1/")) return null;
  const p = input.split("/");
  if (p.length !== 4) return null;
  const parts = {projectId:p[1],serviceId:p[2],key:p[3]};
  return formatEnvSlot(parts) === input ? Object.freeze(parts) : null;
}

export function parseEnvSecretVersionIdentity(input: unknown): EnvSecretVersionIdentity | null {
  const d = envSecretDataFields(input,identityFields);
  if (!d || !validEnvSecretKey(d.key) || !validEnvSecretVersionId(d.versionId) || !validEnvSecretGeneration(d.generation)) return null;
  const scope = parseEnvSecretScope({workspaceId:d.workspaceId,projectId:d.projectId,environmentId:d.environmentId,serviceId:d.serviceId});
  return scope && Object.freeze({...scope,key:d.key,versionId:d.versionId,generation:d.generation});
}

export function bindEnvSecretVersion(trustedScope: unknown, declaration: unknown, immutableVersion: unknown): EnvSecretVersionIdentity | null {
  const scope = parseEnvSecretScope(trustedScope), slot = parseEnvSlot(declaration), v = envSecretDataFields(immutableVersion,versionFields);
  if (!scope || !slot || !v || slot.projectId !== scope.projectId || slot.serviceId !== scope.serviceId
    || !validEnvSecretVersionId(v.versionId) || !validEnvSecretGeneration(v.generation)) return null;
  return Object.freeze({...scope,key:slot.key,versionId:v.versionId,generation:v.generation});
}

/** An environment-private base name only. A secret must never be opened by this name alone. */
export function formatEnvPhysicalRef(input: unknown): string | null {
  const v = parseEnvSecretVersionIdentity(input);
  return v && `vault-env:v1/${v.projectId}/${v.environmentId}/${v.serviceId}/${v.key}`;
}

/** Existing vault-format authenticated label pair, for an independently
 * commissioned env-custody key purpose. No encryption keys or secret suffixes
 * are derived from credential contents. The two labels cannot alias in v1. */
export function envSecretEnvelopeBinding(input: unknown): EnvSecretEnvelopeBinding | null {
  const v = parseEnvSecretVersionIdentity(input);
  if (!v) return null;
  const base = formatEnvPhysicalRef(v);
  if (!base) return null;
  return Object.freeze({workspaceId:v.workspaceId,referenceLabel:`${base}/versions/${v.versionId}/generations/${v.generation}`});
}
