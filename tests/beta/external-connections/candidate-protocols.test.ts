import {describe, expect, it} from 'vitest';
import {
  assessExternalProtocolCandidate as assess,
  describeExternalProtocolCandidate as lookup,
} from '@/lib/beta/external-connections/candidate-protocols';
import {selectedIntegrations} from '@/lib/sources/github/selected-integrations';
import type {RepoSnapshot} from '@/lib/analysis/types';

const common = {
  format: 'zenith.external-attachment-design.v1', intent: 'attach-existing',
  routing: 'one-enrolled-private-ipv4', transport: 'tls-verify-hostname-and-chain',
  credential: 'pinned-runtime-secret-reference', discovery: 'none',
};
const redis = {...common, profile: 'redis-valkey', protocol: 'valkey-single-primary-tls.v1',
  topology: 'standalone-primary', port: 6379, identity: 'named-nondefault-acl-user', dataScope: 'cache-read-only-key-prefix'};
const mysql = {...common, profile: 'mysql', protocol: 'mysql-direct-tls.v1',
  topology: 'direct-mysql-instance', port: 3306, identity: 'named-nonowner-database-user', dataScope: 'one-schema-read-only'};
const boundary = {planningOnly: true, releaseStatus: 'not-supported-for-release', effect: 'none'};
const held = {...boundary, result: 'outside-design'};
describe('external candidate designs are never release/credential/network authority', () => {
  it.each([redis, mysql])('exact $profile design can only return the immutable planning descriptor', row => {
    const result = assess({...row});
    expect(result).toEqual({...boundary, result: 'documented-design', design: row});
    expect(lookup(row.profile)).toEqual(result);
    expect(Object.isFrozen(result)).toBe(true);
    if (result.result === 'documented-design') expect(Object.isFrozen(result.design)).toBe(true);
  });
  it.each(['redis', 'postgres-direct', 'supabase-auth', 'mysql-admin', '__proto__', '', undefined])(
    'does not consume neighbor/unknown catalog ID %s', id => expect(lookup(id)).toEqual(held),
  );
  it.each([
    {...redis, port: 6380}, {...redis, port: 3306}, {...redis, topology: 'cluster'},
    {...redis, topology: 'sentinel'}, {...redis, discovery: 'follow-redirects'},
    {...redis, dataScope: 'durable-queue'}, {...redis, dataScope: 'cache-write'}, {...redis, identity: 'default'},
    {...mysql, port: '3306'}, {...mysql, port: 33060}, {...mysql, topology: 'replica-set'},
    {...mysql, dataScope: 'migrations'}, {...mysql, identity: 'owner'}, {...mysql, protocol: redis.protocol},
    {...mysql, format: 'zenith.external-attachment-design.v0'}, {...mysql, intent: 'provision-new'},
    {...mysql, routing: 'internet'}, {...redis, transport: 'tls-without-name-check'},
    {...mysql, credential: 'ambient'}, {...mysql, localInfile: true}, {...mysql, sql: 'private fixture text'},
    {...redis, password: 'DO_NOT_COPY_THIS_SYNTHETIC_VALUE'}, {...redis, hostname: 'private.invalid'},
  ])('any version, boundary or extra field outside the design is held, not downgraded', row => {
    expect(assess(row)).toEqual(held);
  });
  it('rejects missing, inherited, non-enumerable and accessor input without dereferencing a secret', () => {
    const missing: Partial<typeof redis> = {...redis}; delete missing.transport;
    const inherited: unknown = Object.create(redis);
    const noSecretRead = {...mysql};
    let reads = 0;
    Object.defineProperty(noSecretRead, 'credential', {get: () => {reads++; return mysql.credential;}});
    for (const x of [null, [], missing, inherited, noSecretRead, Object.defineProperty({...mysql}, 'topology', {enumerable: false}), {...mysql, [Symbol('private')]: 'value'}]) {
      expect(assess(x)).toEqual(held);
    }
    expect(reads).toBe(0);
  });
  it.each(['mysql2', 'ioredis', 'redis'])('real source classifier still holds %s; describing a protocol does not enable it', name => {
    const snap: RepoSnapshot = {files:[{path:'package.json',content:JSON.stringify({dependencies:{[name]:'1'}})}],truncated:false,source:{kind:'fixture'}};
    expect(selectedIntegrations(snap, '')).toMatchObject({unsupported:true});
  });
});
