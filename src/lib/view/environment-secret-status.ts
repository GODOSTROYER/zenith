/**
 * A display boundary for a future narrowly scoped metadata read. Nothing here authenticates
 * a human, authorizes a write, queries a vault, resolves a reference, or verifies delivery.
 * Never give this parser a credential, a private native slot result, or a cloud response.
 */
import {
  envSecretDataFields, validEnvSecretGeneration, validEnvSecretId, validEnvSecretKey,
} from "@/lib/beta/environment-secrets/identity";
import { isManifestConfigKey } from "./service-config-comparison";

const scopeFields = ["workspaceId", "principalId", "projectId", "environmentId", "serviceId", "key"] as const;
const wireFields = ["format", "scope", "checkedAt", "validUntil", "source", "legacy", "delivery", "effect"] as const;
const windowMs = 120_000;
export type EnvironmentSecretScope = Readonly<Record<typeof scopeFields[number], string>>;
export type EnvironmentSecretReadContext = Readonly<{
  scope: EnvironmentSecretScope;
  workspaceRole: "admin" | "editor" | "viewer" | null;
  /** Current server-authorized human/slot read, not a role-derived permission. */
  access: "scoped-read" | "unconfirmed";
  /** Local, nonreused request identity; change on context, session or authority changes. */
  epoch: number;
}>;
export type EnvironmentSecretSource =
  | Readonly<{ state: "not-enrolled" }>
  | Readonly<{ state: "active" | "retired" | "requires-reenrollment"; generation: number; updatedAt: string }>;
export type EnvironmentSecretLegacy =
  | "project-shared-reference" | "other-reference" | "not-referenced" | "not-checked";
export type EnvironmentSecretStatusWire = Readonly<{
  format: "zenith.environment-secret.metadata.v1"; scope: EnvironmentSecretScope;
  checkedAt: string; validUntil: string; source: EnvironmentSecretSource; legacy: EnvironmentSecretLegacy;
  delivery: "not-established"; effect: "none";
}>;
export type EnvironmentSecretStatus =
  | Readonly<{ kind: "unavailable" }>
  | Readonly<{
      kind: "observed"; scopeKey: string; key: string; checkedAt: string; validUntil: string;
      source: EnvironmentSecretSource; legacy: EnvironmentSecretLegacy; delivery: "not-established"; effect: "none";
    }>;

function parseScope(raw: unknown): EnvironmentSecretScope | null {
  const s = envSecretDataFields(raw, scopeFields);
  if (!s || !validEnvSecretId(s.workspaceId) || !validEnvSecretId(s.principalId)
    || !validEnvSecretId(s.projectId) || !validEnvSecretId(s.environmentId) || !validEnvSecretId(s.serviceId)
    || !validEnvSecretKey(s.key) || !isManifestConfigKey(s.key)) return null;
  return { workspaceId: s.workspaceId, principalId: s.principalId, projectId: s.projectId,
    environmentId: s.environmentId, serviceId: s.serviceId, key: s.key };
}

function currentIdentity(current: EnvironmentSecretReadContext | null): {scope: EnvironmentSecretScope; epoch: number; tag: string} | null {
  const c = envSecretDataFields(current, ["scope", "workspaceRole", "access", "epoch"]);
  if (!c || c.workspaceRole !== "admin" || c.access !== "scoped-read" || typeof c.epoch !== "number"
    || !Number.isSafeInteger(c.epoch) || c.epoch < 0 || Object.is(c.epoch, -0)) return null;
  const scope = parseScope(c.scope);
  if (!scope) return null;
  const tag = JSON.stringify(["environment-secret.read.v1", ...scopeFields.map(k => scope[k]), c.workspaceRole, c.access, c.epoch]);
  return { scope, epoch: c.epoch, tag };
}
/** Internal comparison tag only: do not place ids in markup, analytics, storage, or network requests. */
export function environmentSecretScopeKey(current: EnvironmentSecretReadContext | null): string | null {
  return currentIdentity(current)?.tag ?? null;
}
function stamp(value: unknown): value is string {
  if (typeof value !== "string" || value.length !== 24
    || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) return false;
  const ms = Date.parse(value);
  return Number.isFinite(ms) && new Date(ms).toISOString() === value;
}
function sourceState(raw: unknown, checkedMs: number): EnvironmentSecretSource | null {
  const absent = envSecretDataFields(raw, ["state"]);
  if (absent?.state === "not-enrolled") return { state: "not-enrolled" };
  const s = envSecretDataFields(raw, ["state", "generation", "updatedAt"]);
  if (!s || (s.state !== "active" && s.state !== "retired" && s.state !== "requires-reenrollment")
    || !validEnvSecretGeneration(s.generation) || !stamp(s.updatedAt) || Date.parse(s.updatedAt) > checkedMs) return null;
  return { state: s.state, generation: s.generation, updatedAt: s.updatedAt };
}
function legacy(v: unknown): v is EnvironmentSecretLegacy {
  return v === "project-shared-reference" || v === "other-reference" || v === "not-referenced" || v === "not-checked";
}
const unavailable = Object.freeze({ kind: "unavailable" } as const);

/** Only a successful, current, positively scoped metadata read can establish absence.
 * NOTE: source "active" means stored for this environment only. Even with a stored source
 * or a named legacy reference, no provider delivery or actual workload state is established.
 */
export function readEnvironmentSecretStatus(
  current: EnvironmentSecretReadContext | null, capturedEpoch: number, raw: unknown, nowMs: number,
): EnvironmentSecretStatus {
  const c = currentIdentity(current);
  if (!c || !Object.is(c.epoch, capturedEpoch) || !Number.isSafeInteger(nowMs) || nowMs < 0) return unavailable;
  const w = envSecretDataFields(raw, wireFields);
  if (!w || w.format !== "zenith.environment-secret.metadata.v1" || !legacy(w.legacy)
    || w.delivery !== "not-established" || w.effect !== "none" || !stamp(w.checkedAt) || !stamp(w.validUntil)) return unavailable;
  const scope = parseScope(w.scope);
  if (!scope || scopeFields.some(k => scope[k] !== c.scope[k])) return unavailable;
  const checked = Date.parse(w.checkedAt), until = Date.parse(w.validUntil);
  if (checked > nowMs || until <= checked || until - checked > windowMs || nowMs >= until) return unavailable;
  const source = sourceState(w.source, checked);
  if (!source) return unavailable;
  return { kind: "observed", scopeKey: c.tag, key: c.scope.key, checkedAt: w.checkedAt, validUntil: w.validUntil,
    source, legacy: w.legacy, delivery: "not-established", effect: "none" };
}
