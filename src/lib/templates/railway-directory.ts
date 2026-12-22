/** A read-only directory. An editorial classification is not a connection grant,
 * a project blueprint, a license, or evidence that a workload can run on Zenith. */
export type RailwayTemplate = Readonly<{
  rank: number; name: string; sourceUrl: string; category: string; externalConnection: boolean; notes?: string; publishedProjects?: number;
}>;
export type DirectoryMethod = Readonly<{
  snapshotDate: string; sourceUrl: string; rankingMethod: string; uniquePublicTemplates?:number; rankingBasis: 'verified-usage'|'marketplace-order'|'curated';
}>;
export type RailwayDirectory = Readonly<{ entries: readonly RailwayTemplate[]; method: DirectoryMethod }>;
export type ConnectionFilter = 'all'|'external'|'reference';
export type DirectoryOrder = 'external'|'rank';
export const DIRECTORY_PAGE_SIZE = 15;
const object = (x: unknown): x is Record<string,unknown> => !!x && typeof x==='object' && !Array.isArray(x);
const bounded = (s: unknown, max: number): s is string => typeof s==='string' && s.trim().length>0 && s.length<=max && !/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/u.test(s);
const official = (input: unknown, entry: boolean): input is string => {
  if(typeof input!=='string' || input.length>700) return false;
  try {
    const u=new URL(input);
    return u.protocol==='https:' && !u.port && !u.username && !u.password && !u.search && !u.hash &&
      ['railway.com','www.railway.com'].includes(u.hostname) &&
      (entry ? /^\/(?:deploy|template|templates)\/[-A-Za-z0-9_.%]+\/?$/u.test(u.pathname) && !/%(?:2f|5c|2e|00)/i.test(u.pathname)
        : /^\/(?:deploy|templates?|marketplace)(?:\/[-A-Za-z0-9_]+)*\/?$/u.test(u.pathname));
  } catch { return false; }
};
/** Refuse an incomplete/ambiguous import rather than quietly renumbering fake entries. */
export function railwayDirectorySnapshot(raw:unknown, metadata:unknown):RailwayDirectory|null {
  if(!object(metadata) || !bounded(metadata.snapshotDate,40) || !/^\d{4}-\d{2}-\d{2}$/.test(metadata.snapshotDate)
    || !Number.isFinite(Date.parse(metadata.snapshotDate+'T00:00:00Z')) || new Date(metadata.snapshotDate+'T00:00:00Z').toISOString().slice(0,10)!==metadata.snapshotDate
    || !bounded(metadata.rankingMethod,3000) || !official(metadata.sourceUrl,false)
    || (metadata.rankingBasis!=='verified-usage' && metadata.rankingBasis!=='marketplace-order' && metadata.rankingBasis!=='curated')
    || !Array.isArray(raw) || raw.length!==100) return null;
  const usage=new Map<number,{code:string;projects:number}>();
  if(metadata.rankingBasis==='verified-usage'){
    if(metadata.counter!=='projects' || !Array.isArray(metadata.usageEvidence) || metadata.usageEvidence.length!==100) return null;
    for(const u of metadata.usageEvidence){
      if(!object(u) || typeof u.rank!=='number' || !Number.isInteger(u.rank) || u.rank<1 || u.rank>100 || usage.has(u.rank) || !bounded(u.code,450) || typeof u.projects!=='number' || !Number.isSafeInteger(u.projects) || u.projects<0)return null;
      usage.set(u.rank,{code:u.code,projects:u.projects});
    }
  }
  const ranks=new Set<number>(), urls=new Set<string>(), entries:RailwayTemplate[]=[];
  for(const row of raw){
    if(!object(row) || typeof row.rank!=='number' || !Number.isInteger(row.rank) || row.rank<1 || row.rank>100
      || ranks.has(row.rank) || !bounded(row.name,200) || !bounded(row.category,120) || !official(row.sourceUrl,true)
      || urls.has(row.sourceUrl) || typeof row.externalConnection!=='boolean' || row.notes!==undefined && !bounded(row.notes,900)) return null;
    const statistic=usage.get(row.rank);
    if(statistic && (new URL(row.sourceUrl).pathname.split('/').filter(Boolean).at(-1)!==statistic.code || row.rank>1&&(usage.get(row.rank-1)?.projects??-1)<statistic.projects))return null;
    ranks.add(row.rank); urls.add(row.sourceUrl);
    entries.push({rank:row.rank,name:row.name.trim(),category:row.category.trim(),sourceUrl:row.sourceUrl,
      externalConnection:row.externalConnection,...(statistic?{publishedProjects:statistic.projects}:{}),...(typeof row.notes==='string'?{notes:row.notes.trim()}:{})});
  }
  return {method:{snapshotDate:metadata.snapshotDate,rankingBasis:metadata.rankingBasis,rankingMethod:metadata.rankingMethod,sourceUrl:metadata.sourceUrl,...(Number.isSafeInteger(metadata.uniquePublicTemplates)&&Number(metadata.uniquePublicTemplates)>=100?{uniquePublicTemplates:Number(metadata.uniquePublicTemplates)}:{})},
    entries:entries.sort((a,b)=>a.rank-b.rank)};
}
const searchText=(value:string)=>value.normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase();
export function matchRailwayEntries(entries:readonly RailwayTemplate[], query:string, category:string, status:ConnectionFilter, sort:DirectoryOrder):RailwayTemplate[]{
  const words=searchText(query.trim()).split(/\s+/u).filter(Boolean);
  return entries.filter(row=>(!category || row.category===category) && (status==='all' || row.externalConnection===(status==='external')) &&
    words.every(word=>searchText(row.name+' '+row.category).includes(word)))
    .sort((a,b)=>(sort==='external'?Number(b.externalConnection)-Number(a.externalConnection):0)||a.rank-b.rank);
}
