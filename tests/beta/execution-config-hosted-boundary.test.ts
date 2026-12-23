/** The execution resolver receives an already witnessed current or historical source.
 * An old valid source/target record is not an environment-private secret grant.
 * Fixtures are metadata only; no provider, key access, database writes or network. */
import {describe, expect, it, vi} from 'vitest';
import type {Sql} from '@/lib/controlplane/types';
import {digest} from '@/lib/controlplane/digest';
import type {ExecutionRequirements} from '@/lib/sources/github/execution-requirements';
import {readReviewedGithubSource} from '@/lib/sources/github/release-source-witness';
import {readHistoricSource} from '@/lib/beta/execution-config/historic-source';
import {resolveConfigurationParts,type ExecutionConfigScope} from '@/lib/beta/execution-config/private';

vi.mock('@/lib/sources/github/release-source-witness',()=>({readReviewedGithubSource:vi.fn()}));
vi.mock('@/lib/beta/execution-config/historic-source',()=>({readHistoricSource:vi.fn()}));

const source={type:'git',repo:'https://github.com/fixture/web',ref:'c'.repeat(40),dockerfile:'Dockerfile',contextDigest:'d'.repeat(64)};
const requirements:ExecutionRequirements={format:'zenith.github.runtime-requirements.v1',state:'complete',port:3000,healthPath:'/health',variables:[{name:'API_TOKEN',classification:'secret'}],dependencies:[]};
const expected={requirementsDigest:digest(requirements),configDigest:'a'.repeat(64),secretSetDigest:'b'.repeat(64),runtimeDigest:'c'.repeat(64)};
const prior={operationId:'previous',revisionId:'revision-a'};
const refs=['vault:project/web/API_TOKEN','vault:API_TOKEN','vault:generated/db/API_TOKEN','envslot:v1/project/web/API_TOKEN','vault-env:v1/project/env-b/web/API_TOKEN'];
describe.each(['customer-owned','zenith-managed'] as const)('private runtime boundary: %s',mode=>{
 it.each(['deploy','rollback'] as const)('%s cannot consume a shared source, absent declaration, raw physical locator, or unqualified envslot',async intent=>{
  const query=vi.fn(async()=>[]),tx={query} as unknown as Sql;
  vi.mocked(readReviewedGithubSource).mockResolvedValue({ok:true,witness:{requirements}} as Awaited<ReturnType<typeof readReviewedGithubSource>>);
  vi.mocked(readHistoricSource).mockResolvedValue({witness:{requirements},expected} as NonNullable<Awaited<ReturnType<typeof readHistoricSource>>>);
  for(const env of [[{key:'API_TOKEN',value:'do-not-echo'}],[],...refs.map(secretRef=>[{key:'API_TOKEN',secretRef}])]){
   const scope:ExecutionConfigScope={workspaceId:'test-workspace',projectId:'project',environmentId:'env-a',serviceId:'web',sourceDigest:'d'.repeat(64),
    region:'us-east-1',accountId:'123456789012',commitSha:source.ref,mode,manifest:{version:1,services:[{id:'web',name:'web',kind:'web',source,port:3000,healthPath:'/health',env}],resources:[],routes:[],bindings:[]}};
   expect(await resolveConfigurationParts(tx,scope,intent==='rollback'?prior:undefined)).toEqual({ok:false,code:'secret_binding_unavailable'});
  }
  expect(query).not.toHaveBeenCalled(); // Not even the v1 project-shared inventory lookup.
 });
});
