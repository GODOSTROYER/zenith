/**
 * Future attach-to-existing protocol descriptions, not execution input.
 * Comparing a non-sensitive design shape here proves no fact about an endpoint,
 * identity, database, network or permission. Pure: no credentials, URLs or I/O.
 */
import type {ExternalConnectionProfile} from '@/lib/beta/external-connections/families';

type CandidateId = Extract<ExternalConnectionProfile, 'redis-valkey' | 'mysql'>;
const common = {
  format: 'zenith.external-attachment-design.v1',
  intent: 'attach-existing',
  routing: 'one-enrolled-private-ipv4',
  transport: 'tls-verify-hostname-and-chain',
  credential: 'pinned-runtime-secret-reference',
  discovery: 'none',
} as const;

const designs = Object.freeze({
  'redis-valkey': Object.freeze({
    ...common,
    profile: 'redis-valkey',
    protocol: 'valkey-single-primary-tls.v1',
    topology: 'standalone-primary',
    port: 6379,
    identity: 'named-nondefault-acl-user',
    dataScope: 'cache-read-only-key-prefix',
  } as const),
  mysql: Object.freeze({
    ...common,
    profile: 'mysql',
    protocol: 'mysql-direct-tls.v1',
    topology: 'direct-mysql-instance',
    port: 3306,
    identity: 'named-nonowner-database-user',
    dataScope: 'one-schema-read-only',
  } as const),
} satisfies Record<CandidateId, Readonly<Record<string, string | number>>>);

export type ExternalProtocolCandidateDesign = (typeof designs)[CandidateId];
type PlanningBoundary = {
  readonly planningOnly: true;
  readonly releaseStatus: 'not-supported-for-release';
  readonly effect: 'none';
};
const boundary: PlanningBoundary = Object.freeze({
  planningOnly: true,
  releaseStatus: 'not-supported-for-release',
  effect: 'none',
});
export type ExternalProtocolCandidateAssessment = PlanningBoundary & (
  | {readonly result: 'documented-design'; readonly design: ExternalProtocolCandidateDesign}
  | {readonly result: 'outside-design'}
);
const held = Object.freeze({...boundary, result: 'outside-design'} as const);

function descriptor(id: unknown): ExternalProtocolCandidateDesign | null {
  return id === 'redis-valkey' || id === 'mysql' ? designs[id] : null;
}
function documented(design: ExternalProtocolCandidateDesign): ExternalProtocolCandidateAssessment {
  return Object.freeze({...boundary, result: 'documented-design', design} as const);
}

/** Resolves only two existing catalog identifiers. The result is never an executable profile. */
export function describeExternalProtocolCandidate(id: unknown): ExternalProtocolCandidateAssessment {
  const design = descriptor(id);
  return design ? documented(design) : held;
}

/**
 * An exact, versioned comparison over data-only JSON fields (including the
 * engine-specific topology, port and role shape). Inputs cannot introduce an
 * arbitrary destination, principal, driver option, command, or secret.
 * All fields in either result come from constants here, never from input.
 */
export function assessExternalProtocolCandidate(input: unknown): ExternalProtocolCandidateAssessment {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) return held;
  try {
    const proto = Object.getPrototypeOf(input);
    if (proto !== Object.prototype && proto !== null) return held;
    const profile = Object.getOwnPropertyDescriptor(input, 'profile');
    if (!profile || !('value' in profile)) return held;
    const design = descriptor(profile.value);
    if (!design) return held;
    const expected = Object.entries(design);
    if (Reflect.ownKeys(input).length !== expected.length) return held;
    for (const [key, exact] of expected) {
      const prop = Object.getOwnPropertyDescriptor(input, key);
      if (!prop || !prop.enumerable || !('value' in prop) || prop.value !== exact) return held;
    }
    return documented(design);
  } catch {
    return held;
  }
}
