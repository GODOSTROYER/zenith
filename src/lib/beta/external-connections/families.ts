/** Shared vocabulary, not a capability registry. No addresses, drivers, credentials or callbacks. */
export const EXTERNAL_CONNECTION_FAMILIES = [
  'postgres', 'supabase-auth', 'redis', 'object-store', 'mysql', 'mongodb',
  'queue', 'email', 'http-api', 'local-volume', 'other',
] as const;
export type ExternalConnectionFamily = typeof EXTERNAL_CONNECTION_FAMILIES[number];

const familyDescriptions = {
  postgres: 'PostgreSQL', 'supabase-auth': 'Supabase Auth', redis: 'Redis or Valkey',
  'object-store': 'Object storage', mysql: 'MySQL', mongodb: 'MongoDB', queue: 'Message queue',
  email: 'Email', 'http-api': 'External HTTP API', 'local-volume': 'Local volume', other: 'Other dependency',
} as const satisfies Record<ExternalConnectionFamily, string>;

export const EXTERNAL_CONNECTION_PROFILES = [
  'postgres-direct', 'postgres-session-pooler', 'postgres-transaction-pooler', 'supabase-auth',
  'redis-valkey', 'mysql', 'mongodb-atlas', 's3', 'queue', 'external-oauth-http', 'smtp', 'local-volume', 'other',
] as const;
export type ExternalConnectionProfile = typeof EXTERNAL_CONNECTION_PROFILES[number];

const profileFamilies = {
  'postgres-direct': 'postgres', 'postgres-session-pooler': 'postgres',
  'postgres-transaction-pooler': 'postgres', 'supabase-auth': 'supabase-auth',
  'redis-valkey': 'redis', mysql: 'mysql', 'mongodb-atlas': 'mongodb', s3: 'object-store',
  queue: 'queue', 'external-oauth-http': 'http-api', smtp: 'email', 'local-volume': 'local-volume', other: 'other',
} as const satisfies Record<ExternalConnectionProfile, ExternalConnectionFamily>;

export function isExternalConnectionFamily(value: unknown): value is ExternalConnectionFamily {
  return typeof value === 'string' && Object.hasOwn(familyDescriptions, value);
}
export function isExternalConnectionProfile(value: unknown): value is ExternalConnectionProfile {
  return typeof value === 'string' && Object.hasOwn(profileFamilies, value);
}
export function getExternalFamily(family: unknown) {
  return isExternalConnectionFamily(family)
    ? {family, label: familyDescriptions[family], planningOnly: true as const}
    : null;
}
export function getExternalProfile(profile: unknown) {
  return isExternalConnectionProfile(profile)
    ? {profile, family: profileFamilies[profile], planningOnly: true as const}
    : null;
}
