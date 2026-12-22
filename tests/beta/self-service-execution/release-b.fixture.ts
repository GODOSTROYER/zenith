/** Move only the test GitHub branch. The real authorized source-refresh GET/POST
 * re-inspects and stages the new commit. The single mirror is the documented
 * file product store → disposable native PostgreSQL seam, not fabricated source
 * proof, a version, a serving pointer, or any execution permission. */
import {expect} from 'vitest';
import {variableEffect} from '@/lib/view/draft-variable-plan';
import {toRow} from '@/lib/db/postgres-store';
import type {PlatformDbHandle} from '@/lib/controlplane/db';
import {readReviewedGithubSource} from '@/lib/sources/github/release-source-witness';
import {NextRequest,origin,project,request,sha,state,switchFixtureRepo,type Lane,v1View} from '../self-service-release/private-source-entry.fixture';
import {mustOwnLocal,scope} from './joined-setup.fixture';
import {portfolioArchiveFiles} from './portfolio.fixture';
export async function stagePortfolioVersion(db:PlatformDbHandle,l:Lane,release:'B'|'C'='B'){
 const previous=release==='B'?sha:'8'.repeat(40), edition=release==='B'?'beta':'gamma';
 mustOwnLocal(db);state.id=l.actor;
 const before=structuredClone(project(l).workingManifest);
 const s=v1View(before).services[0];if(s.source.type!=='git'||s.source.ref!==previous)throw Error('The editable source must be the immediately preceding staged version');
 const original=(await db.query<{active:string|null;serving:string|null}>('select deployed_revision_id serving, active_deployment_id active from public.environments where id=$1 and workspace_id=$2',[l.e,l.w]))[0];
 expect(original.serving).toBeTruthy();expect(original.active).toBeNull();
 const bytes=switchFixtureRepo(await portfolioArchiveFiles(release),release);
 // After beforeEach so the actual source inspector retains the fixture's external leaf.
 const {GET,POST}=await import('@/app/api/platform/v1/github/build-draft/route');
 const url='/api/platform/v1/github/build-draft',q={projectId:l.p,serviceId:s.id},ctx={params:Promise.resolve({})};
 const peek=await GET(new NextRequest(origin+url+'?'+new URLSearchParams(q),{headers:{'x-zenith-workspace':l.w}}),ctx);
 const review=await peek.json();expect(review,JSON.stringify(review)).toMatchObject({kind:'review',before:{ref:previous},pinned:{ref:bytes.commitSha}});expect(peek.status).toBe(200);
 expect(project(l).workingManifest).toEqual(before);
 const post=await POST(request(l,url,{...q,draftDigest:review.draftDigest,reviewDigest:review.reviewDigest}),ctx);
 const saved=await post.json();expect(saved,JSON.stringify(saved)).toMatchObject({status:'staged'});expect(post.status).toBe(200);
 // A second explicit user review changes a nonsecret ordinary variable.
 await import('@/lib/actions/defs/system/env-vars');
 const actionId='system.setEnvVar',input={serviceId:s.id,key:'PORTFOLIO_EDITION',value:edition},actionRoute=(await import('@/app/api/actions/[actionId]/route')).POST;
 const change=(mode:'plan'|'execute',expectedVariableEffect?:string)=>actionRoute(request(l,'/api/actions/'+actionId,{mode,scope:{projectId:l.p,environmentId:l.e},presentation:'variable-review',input,expectedVariableEffect}),{params:Promise.resolve({actionId})});
 const planned=await (await change('plan')).json();expect(planned.plan?.variableReview).toMatchObject({serviceId:s.id,key:'PORTFOLIO_EDITION',operation:'set-literal'});
 const effect=variableEffect(planned.plan,actionId,input);expect(effect).toBeTruthy();
 expect(await (await change('execute',effect??undefined)).json()).toMatchObject({result:{ok:true}});
 const current=project(l), service=v1View(current.workingManifest).services.find(x=>x.id===s.id);
 if(!service||service.source.type!=='git'||service.source.ref!==bytes.commitSha)throw Error('Real reviewed source did not stage requested version');
 const ca=service.source;
 const reviewed=await db.tx(tx=>readReviewedGithubSource(tx,{...scope(l),serviceId:service.id,source:ca}));
 if(!reviewed.ok)throw Error('Release B source authorization unavailable: '+reviewed.reason);
 const row=toRow('projects',current,l.w);
 const updated=await db.query("update public.projects set data=jsonb_set(data,'{workingManifest}',($3::text::jsonb)->'workingManifest'),version=version+1,updated_at=clock_timestamp() where id=$1 and workspace_id=$2 and data->'workingManifest'=$4::text::jsonb returning id",[l.p,l.w,JSON.stringify(row.data),JSON.stringify(before)]);
 expect(updated).toEqual([{id:l.p}]);
 expect(await db.query('select deployed_revision_id serving,active_deployment_id active from public.environments where id=$1 and workspace_id=$2',[l.e,l.w])).toEqual([original]);
 return {...bytes,source:reviewed.witness};
}
