import type {RailwayTemplate} from '@/lib/templates/railway-directory';

export const GUIDES_HREF='/samples/railway/connections';
/** Reviewed against the canonical listings themselves, NOT their titles, notes,
 * use counts or categories. These are links to documentation, never bindings.
 * An HA template says nothing about its reader endpoint or chosen pooler.
 * A MongoDB container isn't Atlas, MinIO isn't Amazon S3, and the Supabase
 * stack isn't supported as a whole. Unmapped listings see the index only. */
const reviewed=new Map<string,readonly [string,string]>([
  ['https://railway.com/deploy/postgres',['postgres','Compare PostgreSQL connection modes']],
  ['https://railway.com/deploy/postgres-ha',['postgres','Compare PostgreSQL connection modes']],
  ['https://railway.com/deploy/redis',['redis','Read the Redis connection guide']],
  ['https://railway.com/deploy/bitnami-redis',['redis','Read the Redis connection guide']],
  ['https://railway.com/deploy/mysql',['mysql','Read the MySQL connection guide']],
  ['https://railway.com/deploy/supabase',['supabase-auth','Read the Supabase Auth guide (Auth only)']],
]);
export function railwayGuideLink(row:Pick<RailwayTemplate,'externalConnection'|'sourceUrl'>){
  if(!row.externalConnection)return null;
  const exact=reviewed.get(row.sourceUrl);
  return exact?{href:GUIDES_HREF+'#'+exact[0],label:exact[1]}:{href:GUIDES_HREF,label:'Browse external connection guides'};
}
