import {
  environmentSecretScopeKey, type EnvironmentSecretReadContext, type EnvironmentSecretStatus,
} from "./environment-secret-status";

const absent = Object.freeze({kind: "unavailable"} as const);
const sourceCopy = {
  "not-enrolled": {label:"Not enrolled", lead:"Enrollment requires a fresh value for this environment.", next:"Only enter it when a secure enrollment flow is enabled for this service. This view does not accept values."},
  active: {label:"Enrolled in Zenith", lead:"Provider delivery is not established by this record.", next:"Rotation requires a new value entered for this environment. It does not change a running service."},
  retired: {label:"Retired in Zenith", lead:"Retiring this record does not revoke a provider credential or change a running service.", next:"Re-enrollment requires a fresh value for this environment."},
  "requires-reenrollment": {label:"Re-entry required", lead:"A fresh value is needed in this environment; an older entry cannot replace it.", next:"Only re-enter the intended value when secure enrollment is enabled. This view does not accept values."},
} as const;
const sharedCopy = {
  "project-shared-reference":"Project-shared reference",
  "other-reference":"Other reference",
  "not-referenced":"No project-shared reference identified",
  "not-checked":"Not checked",
} as const;
const stamp = (s: unknown) => {
  if(typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(s)) return NaN;
  const t=Date.parse(s);
  return Number.isFinite(t) && new Date(t).toISOString()===s ? t : NaN;
};
export type EnvironmentSecretSummary = typeof absent | {
  kind:"observed"; key:string; sourceLabel:string; lead:string; guidance:string; projectLabel:string;
  changed?:{generation:number;at:string}; checkedAt:string; readUntil:number;
};

/** Pure display-only comparison. Source observations can never authorize an operation.
 * Keep identifiers, receipts, issuer/custody details, locator and byte values out of the projection.
 * The caller supplies current signed context independently, not by reading the observation back. */
export function environmentSecretSummary(
  current:EnvironmentSecretReadContext|null, status:EnvironmentSecretStatus, nowMs:number,
):EnvironmentSecretSummary {
  const expected=environmentSecretScopeKey(current);
  if(!current || !expected || !status || status.kind!=="observed" || status.scopeKey!==expected ||
      status.key!==current.scope.key || typeof status.key!=="string" || !/^[A-Z_][A-Z0-9_]{0,62}$/.test(status.key) ||
      status.delivery!=="not-established" || status.effect!=="none" || !status.source ||
      !Object.hasOwn(sourceCopy,status.source.state) || !Object.hasOwn(sharedCopy,status.legacy)) return absent;
  const read=stamp(status.checkedAt), end=stamp(status.validUntil), source=status.source;
  if(!Number.isFinite(nowMs) || !Number.isFinite(read) || !Number.isFinite(end) ||
      read>nowMs || end<=nowMs || end<=read || end-read>120000) return absent;
  if(source.state!=="not-enrolled" && (!Number.isSafeInteger(source.generation) || source.generation<1 || source.generation>2_147_483_647 ||
      !Number.isFinite(stamp(source.updatedAt)) || stamp(source.updatedAt)>read)) return absent;
  return {kind:"observed", key:status.key, sourceLabel:sourceCopy[source.state].label, lead:sourceCopy[source.state].lead,
    guidance:sourceCopy[source.state].next, projectLabel:sharedCopy[status.legacy], checkedAt:status.checkedAt,readUntil:end,
    ...(source.state==="not-enrolled"?{}:{changed:{generation:source.generation,at:source.updatedAt}})};
}
